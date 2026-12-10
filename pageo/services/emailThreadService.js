const db = require("../../config/database");
const {
  sanitizeMessageForStorage,
  extractEmailAddress,
  resolveSentMessageAfterSend
} = require("./graphService");
const conversationMemoryService = require("./conversationMemoryService");

const TABLES = {
  threads: "avr_email_threads",
  messages: "avr_email_messages",
  memory: "avr_thread_memory"
};

/**
 * Thread lifecycle statuses.
 * ALTERNATE_CONTACT_RESOLVED = original thread handed off after alternate-contact
 * creation; must not appear in Received Emails / pendingReplies.
 */
const THREAD_STATUS = {
  DRAFT: "DRAFT",
  WAITING_REPLY: "WAITING_REPLY",
  REPLIED: "REPLIED",
  ALTERNATE_CONTACT_RESOLVED: "ALTERNATE_CONTACT_RESOLVED",
  NOT_INTERESTED:"NOT_INTERESTED",
  FOLLOW_UP_SCHEDULED:"FOLLOW_UP_SCHEDULED"
};

/**
 * Metadata for resolved / terminal thread statuses so APIs and future filters
 * can identify them consistently.
 */
const THREAD_RESOLUTION = {
  [THREAD_STATUS.ALTERNATE_CONTACT_RESOLVED]: {
    code: THREAD_STATUS.ALTERNATE_CONTACT_RESOLVED,
    family: "resolved_handoff",
    reason: "alternate_contact_created",
    exclude_from_pending_replies: true,
    blocks_reply_actions: [
      "review_alternate_contact",
      "create_draft",
      "schedule_follow_up",
      "create_agent_reminder"
    ],
    label: "Alternate contact created — original thread closed for reply review"
  },
  [THREAD_STATUS.NOT_INTERESTED]: {
    code: THREAD_STATUS.NOT_INTERESTED,
    family: "resolved",
    reason: "contact_not_interested",
    exclude_from_pending_replies: true,
    blocks_reply_actions: [
      "review_alternate_contact",
      "create_draft",
      "schedule_follow_up",
      "create_agent_reminder"
    ],
    label: "Contact not interested — thread closed and further follow-up blocked"
  }
};

const PENDING_REPLY_EXCLUDED_STATUSES = Object.values(THREAD_RESOLUTION)
  .filter((meta) => meta.exclude_from_pending_replies)
  .map((meta) => meta.code);

function getThreadResolution(status) {
  return THREAD_RESOLUTION[status] || null;
}

function isExcludedFromPendingReplies(status) {
  return PENDING_REPLY_EXCLUDED_STATUSES.includes(status);
}

async function withTransaction(fn) {
  const conn = await db.getConnection();

  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function findThreadByConversationId(conn, conversationId) {
  const [rows] = await conn.execute(
    `
    SELECT *
    FROM ${TABLES.threads}
    WHERE provider = 'GRAPH'
      AND provider_thread_id = ?
    LIMIT 1
    `,
    [conversationId]
  );

  return rows[0] || null;
}

function normalizeReplySubject(subject = "") {
  return String(subject || "")
    .replace(/^\s*((re|fw|fwd|automatic reply)\s*:\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function mailboxMatches(value, mailboxEmail) {
  if (!value || !mailboxEmail) {
    return false;
  }

  const mailbox = String(mailboxEmail).trim().toLowerCase();
  return String(value).toLowerCase().includes(mailbox);
}

async function messageExists(conn, {
  threadId,
  internetMessageId,
  direction = null,
  senderEmail = null,
  subject = null,
  createdDateTime = null
}) {
  if (!internetMessageId && (!threadId || !direction || !createdDateTime)) {
    return false;
  }

  let sql = `
    SELECT id
    FROM ${TABLES.messages}
    WHERE 1 = 0
  `;
  const params = [];

  if (internetMessageId) {
    sql += `
       OR (internet_message_id IS NOT NULL AND internet_message_id = ?)
    `;
    params.push(internetMessageId);
  }

  if (threadId && direction && createdDateTime) {
    sql += `
       OR (
         thread_id = ?
         AND direction = ?
         AND created_datetime = ?
         AND COALESCE(sender_email, '') = COALESCE(?, '')
         AND COALESCE(subject, '') = COALESCE(?, '')
       )
    `;
    params.push(
      threadId,
      direction,
      createdDateTime,
      senderEmail || null,
      subject || null
    );
  }

  sql += " LIMIT 1";

  const [rows] = await conn.execute(sql, params);

  return rows.length > 0;
}

async function findThreadForIncomingGraphMessage({
  graphMessage,
  mailboxEmail
}) {
  if (!graphMessage) {
    return null;
  }

  if (graphMessage.conversationId) {
    const conn = await db.getConnection();
    try {
      const exact = await findThreadByConversationId(
        conn,
        graphMessage.conversationId
      );
      if (exact) {
        return exact;
      }
    } finally {
      conn.release();
    }
  }

  const senderEmail = extractEmailAddress(graphMessage.from)?.toLowerCase();
  const normalizedSubject = normalizeReplySubject(graphMessage.subject);

  if (!senderEmail || !normalizedSubject) {
    return null;
  }

  const [rows] = await db.execute(
    `
    SELECT t.*
    FROM ${TABLES.threads} t
    WHERE t.provider = 'GRAPH'
      AND t.status <> 'ALTERNATE_CONTACT_RESOLVED'
      AND (
        LOWER(t.contact_email) = ?
        OR EXISTS (
          SELECT 1
          FROM ${TABLES.messages} m
          WHERE m.thread_id = t.id
            AND m.direction = 'OUTGOING'
            AND m.status = 'SENT'
            AND JSON_CONTAINS(m.raw_json, JSON_QUOTE(?), '$.sentCcEmails')
        )
      )
    ORDER BY t.last_activity DESC, t.updated_at DESC, t.id DESC
    LIMIT 20
    `,
    [senderEmail, senderEmail]
  );

  return rows.find((thread) => {
    if (mailboxEmail && !mailboxMatches(thread.assigned_agent, mailboxEmail)) {
      return false;
    }

    const threadSubject = normalizeReplySubject(thread.subject);
    if (!threadSubject) {
      return false;
    }

    return (
      normalizedSubject === threadSubject ||
      normalizedSubject.includes(threadSubject) ||
      threadSubject.includes(normalizedSubject)
    );
  }) || null;
}

/**
 * Resolve avr_email_threads.company_name when only hubspot_company_id is known.
 * Contact.properties.company is often empty even when associatedcompanyid is set.
 */
async function resolveThreadCompanyName({
  companyName = null,
  hubspotCompanyId = null
} = {}) {
  const trimmed =
    companyName != null && String(companyName).trim()
      ? String(companyName).trim()
      : null;
  if (trimmed) return trimmed;
  if (!hubspotCompanyId) return null;

  try {
    const { getCompanyNameById } = require("../hubspot/writer");
    return await getCompanyNameById(hubspotCompanyId);
  } catch (err) {
    console.warn(
      `[emailThreadService] Failed to resolve company name for ${hubspotCompanyId}:`,
      err.message
    );
    return null;
  }
}

async function updateThreadCompanyName(connOrId, threadIdOrName, maybeName) {
  // Supports (conn, threadId, companyName) or (threadId, companyName)
  let conn = null;
  let threadId;
  let companyName;
  let release = false;

  if (typeof connOrId === "object" && connOrId?.execute) {
    conn = connOrId;
    threadId = threadIdOrName;
    companyName = maybeName;
  } else {
    threadId = connOrId;
    companyName = threadIdOrName;
    conn = await db.getConnection();
    release = true;
  }

  try {
    if (!threadId || !companyName) return;
    await conn.execute(
      `
      UPDATE ${TABLES.threads}
      SET company_name = ?, updated_at = NOW()
      WHERE id = ?
        AND (company_name IS NULL OR TRIM(company_name) = '')
      `,
      [companyName, threadId]
    );
  } finally {
    if (release) conn.release();
  }
}

async function createInitialThread({
  draft,
  sender,
  recipient,
  hubspotContactId = null,
  hubspotCompanyId = null,
  assignedAgent = null,
  language = "en",
  companyName = null,
  hubspotEngagementId = null,
  englishSubject = null,
  englishBody = null
}) {
  if (!draft?.conversationId) {
    throw new Error("Graph draft is missing conversationId");
  }

  const resolvedCompanyName = await resolveThreadCompanyName({
    companyName,
    hubspotCompanyId
  });

  return withTransaction(async (conn) => {
    let thread = await findThreadByConversationId(conn, draft.conversationId);
    let threadId;
    let isNewThread = false;

    if (thread) {
      threadId = thread.id;
      const existingName =
        thread.company_name != null && String(thread.company_name).trim()
          ? String(thread.company_name).trim()
          : null;
      if (!existingName) {
        const nameToSet =
          resolvedCompanyName ||
          (await resolveThreadCompanyName({
            hubspotCompanyId: hubspotCompanyId || thread.hubspot_company_id
          }));
        if (nameToSet) {
          await updateThreadCompanyName(conn, threadId, nameToSet);
        }
      }
    } else {

       console.log('NEW THREAD');
      // Prefer full insert; fall back if optional columns are missing on WP.
      let result;
      try {
        
        [result] = await conn.execute(
          `
          INSERT INTO ${TABLES.threads}
          (
            provider,
            provider_thread_id,
            hubspot_contact_id,
            hubspot_company_id,
            contact_email,
            assigned_agent,
            language,
            subject,
            status,
            company_name,
            last_activity,
            created_at,
            updated_at
          )
          VALUES
          (
            'GRAPH',
            ?, ?, ?, ?, ?, ?, ?,
            'DRAFT',
            ?,
            NOW(),
            NOW(),
            NOW()
          )
          `,
          [
            draft.conversationId,
            hubspotContactId,
            hubspotCompanyId,
            recipient,
            assignedAgent || sender,
            language,
            draft.subject || null,
            resolvedCompanyName
          ]
        );
      } catch (err) {
        if (!/Unknown column/i.test(err.message)) {
          throw err;
        }

        [result] = await conn.execute(
          `
          INSERT INTO ${TABLES.threads}
          (
            provider,
            provider_thread_id,
            hubspot_contact_id,
            hubspot_company_id,
            contact_email,
            assigned_agent,
            language,
            subject,
            status,
            last_activity,
            created_at,
            updated_at
          )
          VALUES
          (
            'GRAPH',
            ?, ?, ?, ?, ?, ?, ?,
            'DRAFT',
            NOW(),
            NOW(),
            NOW()
          )
          `,
          [
            draft.conversationId,
            hubspotContactId,
            hubspotCompanyId,
            recipient,
            assignedAgent || sender,
            language,
            draft.subject || null
          ]
        );
      }

      threadId = result.insertId;
      isNewThread = true;
    }

    const alreadyExists = await messageExists(conn, {
      threadId,
      internetMessageId: draft.internetMessageId,
      direction: "OUTGOING",
      senderEmail: sender,
      subject: draft.subject || null,
      createdDateTime: draft.createdDateTime || new Date().toISOString()
    });

    let messageId = null;

  if (!alreadyExists) {

  const sanitizedDraft = sanitizeMessageForStorage(draft);
  let messageResult;

  const logInsert = (query, params, attempt) => {
    console.log(`\n========== MESSAGE INSERT: ${attempt} ==========`);

    console.log("SQL Query:", query);
    console.log("Parameters:", params);
    console.log("Graph Message ID:", draft.id);
    console.log("Internet Message ID:", draft.internetMessageId || null);
    console.log(
      "Body HTML Length:",
      (draft.body?.content || draft.bodyPreview || "").length
    );
    console.log("===============================================\n");
  };

  try {
    const query = `
      INSERT INTO ${TABLES.messages}
      (
        thread_id,
        graph_message_id,
        internet_message_id,
        direction,
        status,
        sender_email,
        recipient_email,
        subject,
        original_ai_subject,
        original_ai_body,
        created_datetime,
        web_link,
        draft_web_link,
        hubspot_engagement_id,
        english_subject,
        english_body,
        raw_json
      )
      VALUES
      (?, ?, ?, 'OUTGOING', 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `;

    const params = [
      threadId,
      draft.id,
      draft.internetMessageId || null,
      sender,
      recipient,
      draft.subject || null,
      draft.subject || null,
      draft.body?.content || draft.bodyPreview || null,
      draft.createdDateTime || new Date().toISOString(),
      draft.webLink || null,
      draft.webLink || null,
      hubspotEngagementId,
      englishSubject,
      englishBody,
      JSON.stringify(sanitizedDraft)
    ];

    logInsert(query, params, "FULL INSERT");

    [messageResult] = await conn.execute(query, params);

  } catch (err) {
    console.error("MESSAGE INSERT ERROR:", {
      code: err.code,
      errno: err.errno,
      sqlState: err.sqlState,
      sqlMessage: err.sqlMessage,
      message: err.message,
      sql: err.sql
    });

    if (!/Unknown column/i.test(err.message)) {
      throw err;
    }

    try {
      const query = `
        INSERT INTO ${TABLES.messages}
        (
          thread_id,
          graph_message_id,
          internet_message_id,
          direction,
          status,
          sender_email,
          recipient_email,
          subject,
          original_ai_subject,
          original_ai_body,
          created_datetime,
          web_link,
          hubspot_engagement_id,
          english_subject,
          english_body,
          raw_json
        )
        VALUES
        (?, ?, ?, 'OUTGOING', 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;

      const params = [
        threadId,
        draft.id,
        draft.internetMessageId || null,
        sender,
        recipient,
        draft.subject || null,
        draft.subject || null,
        draft.body?.content || draft.bodyPreview || null,
        draft.createdDateTime || new Date().toISOString(),
        draft.webLink || null,
        hubspotEngagementId,
        englishSubject,
        englishBody,
        JSON.stringify(sanitizedDraft)
      ];

      logInsert(query, params, "FALLBACK INSERT 1");

      [messageResult] = await conn.execute(query, params);

    } catch (innerErr) {
      console.error("FALLBACK INSERT 1 ERROR:", {
        code: innerErr.code,
        errno: innerErr.errno,
        sqlState: innerErr.sqlState,
        sqlMessage: innerErr.sqlMessage,
        message: innerErr.message,
        sql: innerErr.sql
      });

      if (!/Unknown column/i.test(innerErr.message)) {
        throw innerErr;
      }

      const query = `
        INSERT INTO ${TABLES.messages}
        (
          thread_id,
          graph_message_id,
          internet_message_id,
          direction,
          status,
          sender_email,
          recipient_email,
          subject,
          original_ai_subject,
          original_ai_body,
          created_datetime,
          web_link,
          raw_json
        )
        VALUES
        (?, ?, ?, 'OUTGOING', 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?)
      `;

      const params = [
        threadId,
        draft.id,
        draft.internetMessageId || null,
        sender,
        recipient,
        draft.subject || null,
        draft.subject || null,
        draft.body?.content || draft.bodyPreview || null,
        draft.createdDateTime || new Date().toISOString(),
        draft.webLink || null,
        JSON.stringify(sanitizedDraft)
      ];

      logInsert(query, params, "FALLBACK INSERT 2");

      try {
        [messageResult] = await conn.execute(query, params);
      } catch (finalErr) {
        console.error("FALLBACK INSERT 2 ERROR:", {
          code: finalErr.code,
          errno: finalErr.errno,
          sqlState: finalErr.sqlState,
          sqlMessage: finalErr.sqlMessage,
          message: finalErr.message,
          sql: finalErr.sql
        });

        throw finalErr;
      }
    }
  }

  messageId = messageResult.insertId;

  console.log("MESSAGE INSERT SUCCESS:", {
    messageId,
    threadId,
    graphMessageId: draft.id
  });
}

    if (isNewThread) {
      try {
        await conn.execute(
          `
          INSERT INTO ${TABLES.memory}
          (
            thread_id,
            version,
            summary,
            open_questions,
            next_action,
            updated_by,
            created_at,
            updated_at
          )
          VALUES
          (?, 1, 'PAGEO prepared an initial outreach email for Outlook review.', '', 'Review and send the Outlook draft', 'AI', NOW(), NOW())
          `,
          [threadId]
        );
      } catch (err) {
        if (!/Unknown column/i.test(err.message)) {
          throw err;
        }

        await conn.execute(
          `
          INSERT INTO ${TABLES.memory}
          (
            thread_id,
            version,
            summary,
            open_questions,
            next_action,
            updated_by,
            created_at
          )
          VALUES
          (?, 1, 'PAGEO prepared an initial outreach email for Outlook review.', '', 'Review and send the Outlook draft', 'AI', NOW())
          `,
          [threadId]
        );
      }
    }

    return {
      threadId,
      messageId,
      webLink: draft.webLink || null,
      reusedThread: !isNewThread
    };
  });
}
async function insertIncomingMessage({
  threadId,
  graphMessage,  
  mailboxEmail
}) {
  try {
    const insertion = await withTransaction(async (conn) => {
      const senderEmail = extractEmailAddress(graphMessage.from);
      const createdDateTime =
        graphMessage.receivedDateTime ||
        graphMessage.sentDateTime ||
        graphMessage.createdDateTime;
      const exists = await messageExists(conn, {
        threadId,
        internetMessageId: graphMessage.internetMessageId,
        direction: "INCOMING",
        senderEmail,
        subject: graphMessage.subject || null,
        createdDateTime
      });

      if (exists) { 
        return { inserted: false };
      }

      const recipientEmail =
        extractEmailAddress(graphMessage.toRecipients?.[0]) || mailboxEmail;

      const sanitized = sanitizeMessageForStorage(graphMessage);
      const [result] = await conn.execute(
        `
        INSERT INTO ${TABLES.messages}
        (
          thread_id,
          graph_message_id,
          internet_message_id,
          direction,
          status,
          sender_email,
          recipient_email,
          subject,
          created_datetime,
          web_link,
          raw_json
        )
        VALUES
        (?, ?, ?, 'INCOMING', 'RECEIVED', ?, ?, ?, ?, ?, ?)
        `,
        [
          threadId,
          graphMessage.id,
          graphMessage.internetMessageId || null,
          senderEmail,
          recipientEmail,
          graphMessage.subject || null,
          createdDateTime,
          graphMessage.webLink || null,
          JSON.stringify(sanitized)
        ]
      );

      await conn.execute(
        `
        UPDATE ${TABLES.threads}
        SET status = CASE WHEN status = 'ALTERNATE_CONTACT_RESOLVED' THEN status ELSE 'REPLIED' END,
            last_activity = NOW(),
            updated_at = NOW()
        WHERE id = ?
        `,
        [threadId]
      );

      return {
        inserted: true,
        messageId: result.insertId
      };
    });

    if (insertion.inserted) {
      try {
        insertion.memory = await conversationMemoryService.updateForIncoming({
          threadId,
          graphMessage,
          mailboxEmail
        });
      } catch (memoryError) {
        // The received message remains durable if the external model is unavailable.
        insertion.memoryError = memoryError.message;
        console.error("Failed to update conversation memory:", memoryError.message);
      }

      // Additive reply-intent classification for Reply Review action buttons.
      // Failures must never block inbound message persistence.
      try {
        const replyIntentService = require("./replyIntentService");
        const classification = await replyIntentService.classifyIncomingReply({
          threadId,
          graphMessage,
          mailboxEmail
        });
        await replyIntentService.persistMessageIntent(
          insertion.messageId,
          classification
        );
        insertion.replyIntent = classification;
      } catch (intentError) {
        insertion.replyIntentError = intentError.message;
        console.error(
          "Failed to classify reply intent:",
          intentError.message
        );
      }
    }
    return insertion;

  } catch (error) {
    console.error("Failed to insert incoming message:", {
      threadId,
      graphMessageId: graphMessage?.id,
      internetMessageId: graphMessage?.internetMessageId,
      error: error.message,
      stack: error.stack
    });

    throw error;
  }
} 
async function upsertThreadMemory(conn, { 
  threadId,
  summary,
  nextAction,
  openQuestions = null,
  updatedBy = "AI"
}) {
  const [existing] = await conn.execute(
    `
    SELECT id, version
    FROM ${TABLES.memory}
    WHERE thread_id = ?
    ORDER BY version DESC
    LIMIT 1
    `,
    [threadId]
  );

  if (existing.length === 0) {
    await conn.execute(
      `
      INSERT INTO ${TABLES.memory}
      (
        thread_id,
        version,
        summary,
        open_questions,
        next_action,
        updated_by,
        created_at,
        updated_at
      )
      VALUES
      (?, 1, ?, ?, ?, ?, NOW(), NOW())
      `,
      [
        threadId,
        summary || "",
        openQuestions || "",
        nextAction || "",
        updatedBy
      ]
    );
    return;
  }

  const nextVersion = existing[0].version + 1;

  await conn.execute(
    `
    INSERT INTO ${TABLES.memory}
    (
      thread_id,
      version,
      summary,
      open_questions,
      next_action,
      updated_by,
      created_at,
      updated_at
    )
    VALUES
    (?, ?, ?, ?, ?, ?, NOW(), NOW())
    `,
    [
      threadId,
      nextVersion,
      summary ?? "",
      openQuestions ?? "",
      nextAction ?? "", 
      updatedBy
    ]
  );
}

async function getThreadById(threadId) {
  const [rows] = await db.execute(
    `
    SELECT *
    FROM ${TABLES.threads}
    WHERE id = ?
    LIMIT 1
    `,
    [threadId]
  );

  const thread = rows[0] || null;
  if (!thread) return null;

  const hasName =
    thread.company_name != null && String(thread.company_name).trim();
  if (!hasName && thread.hubspot_company_id) {
    const resolved = await resolveThreadCompanyName({
      hubspotCompanyId: thread.hubspot_company_id
    });
    if (resolved) {
      await updateThreadCompanyName(thread.id, resolved);
      thread.company_name = resolved;
    }
  }

  return thread;
}

/**
 * Heal rows where hubspot_company_id is set but company_name is empty.
 * Dedupes HubSpot fetches by company id.
 */
async function backfillMissingCompanyNames(threadRows = []) {
  const missing = (threadRows || []).filter(
    (row) =>
      row?.hubspot_company_id &&
      !(row.company_name != null && String(row.company_name).trim())
  );
  if (!missing.length) return threadRows;

  const nameByCompanyId = new Map();
  for (const row of missing) {
    const companyId = String(row.hubspot_company_id);
    if (nameByCompanyId.has(companyId)) continue;
    nameByCompanyId.set(
      companyId,
      await resolveThreadCompanyName({ hubspotCompanyId: companyId })
    );
  }

  for (const row of missing) {
    const name = nameByCompanyId.get(String(row.hubspot_company_id));
    if (!name) continue;
    await updateThreadCompanyName(row.id || row.thread_id, name);
    row.company_name = name;
  }

  return threadRows;
}

async function getThreadMessages(threadId) {
  try {
    const [rows] = await db.execute(
      `
      SELECT
        id,
        thread_id,
        graph_message_id,
        internet_message_id,
        direction,
        status,
        sender_email,
        recipient_email,
        assigned_agent,
        language,
        subject,
        created_datetime,
        web_link,
        draft_web_link,
        sent_web_link,
        created_at
      FROM ${TABLES.messages}
      WHERE thread_id = ?
      ORDER BY created_datetime ASC, id ASC
      `,
      [threadId]
    );

    return rows;
  } catch (err) {
    if (!/Unknown column/i.test(err.message)) {
      throw err;
    }

    try {
      const [rows] = await db.execute(
        `
        SELECT
          id,
          thread_id,
          graph_message_id,
          internet_message_id,
          direction,
          status,
          sender_email,
          recipient_email,
          subject,
          created_datetime,
          web_link,
          draft_web_link,
          sent_web_link,
          created_at
        FROM ${TABLES.messages}
        WHERE thread_id = ?
        ORDER BY created_datetime ASC, id ASC
        `,
        [threadId]
      );
      return rows;
    } catch (err2) {
      if (!/Unknown column/i.test(err2.message)) {
        throw err2;
      }

      const [rows] = await db.execute(
        `
        SELECT
          id,
          thread_id,
          graph_message_id,
          internet_message_id,
          direction,
          status,
          sender_email,
          recipient_email,
          subject,
          created_datetime,
          web_link,
          created_at
        FROM ${TABLES.messages}
        WHERE thread_id = ?
        ORDER BY created_datetime ASC, id ASC
        `,
        [threadId]
      );

      return rows;
    }
  }
}

function sortMessagesNewestFirst(messages = []) {
  return [...messages].sort((a, b) => {
    const aTime = new Date(a.created_datetime || a.created_at || 0).getTime();
    const bTime = new Date(b.created_datetime || b.created_at || 0).getTime();
    return bTime - aTime;
  });
}

async function getReplyParentMessage(threadId) {
  const messages = await getThreadMessages(threadId);
  const sorted = sortMessagesNewestFirst(messages);

  const incoming = sorted.find(
    message =>
      message.direction === "INCOMING" &&
      message.status === "RECEIVED"
  );
  if (incoming) {
    return incoming;
  }

  const outgoing = sorted.find(
    message =>
      message.direction === "OUTGOING" &&
      message.status === "SENT"
  );
  if (outgoing) {
    return outgoing;
  }

  return sorted.find(
    message =>
      message.status !== "DRAFT" &&
      message.status !== "SUPERSEDED"
  ) || null;
}
async function getSentMessageWebLink(sender, optionsOrInternetMessageId = null, maybeRetries) {
  let options = {};

  if (typeof optionsOrInternetMessageId === "string") {
    options = {
      internetMessageId: optionsOrInternetMessageId,
      retries: typeof maybeRetries === "number" ? maybeRetries : 6
    };
  } else if (optionsOrInternetMessageId && typeof optionsOrInternetMessageId === "object") {
    options = optionsOrInternetMessageId;
  }

  return resolveSentMessageAfterSend({
    sender,
    draftMessageId: options.draftMessageId || null,
    conversationId: options.conversationId || null,
    internetMessageId: options.internetMessageId || null,
    subject: options.subject || null,
    retries: options.retries || 6,
    delayMs: options.delayMs || 1500
  });
}

async function persistSentMessageDetails({
  threadId,
  draftGraphMessageId,
  sentGraphMessageId = null,
  internetMessageId = null,
  sentWebLink = null,
  ccEmails = [],
  subject = null
}) {
  if (!threadId) {
    return { updated: false };
  }

  return withTransaction(async (conn) => {

    const [rows] = await conn.execute(
      `SELECT id, graph_message_id
       FROM ${TABLES.messages}
       WHERE thread_id = ?
         AND graph_message_id = ?
         AND status = 'DRAFT'
       LIMIT 1
       FOR UPDATE`,
      [threadId, draftGraphMessageId]
    );

    const draftRow = rows[0];

    if (!draftRow) {
      throw new Error(
        `No DRAFT message found for email thread ${threadId}`
      );
    }

    let result;

    try {
      [result] = await conn.execute(
        `UPDATE ${TABLES.messages}
         SET status = 'SENT',
             graph_message_id = COALESCE(?, graph_message_id),
             raw_json = JSON_SET(COALESCE(raw_json, JSON_OBJECT()), '$.sentCcEmails', JSON_EXTRACT(?, '$')),
             internet_message_id = COALESCE(?, internet_message_id),
             subject = COALESCE(?, subject),
             sent_web_link = COALESCE(?, sent_web_link),
             web_link = COALESCE(?, web_link)
         WHERE id = ?
           AND thread_id = ?
           AND status = 'DRAFT'`,
        [
          sentGraphMessageId || null,
          JSON.stringify(ccEmails),
          internetMessageId || null,
          subject || null,
          sentWebLink || null,
          sentWebLink || null,
          draftRow.id,
          threadId
        ]
      );
    } catch (err) {
      if (!/Unknown column/i.test(err.message)) {
        throw err;
      }

      [result] = await conn.execute(
        `UPDATE ${TABLES.messages}
         SET status = 'SENT',
             graph_message_id = COALESCE(?, graph_message_id),
             raw_json = JSON_SET(COALESCE(raw_json, JSON_OBJECT()), '$.sentCcEmails', JSON_EXTRACT(?, '$')),
             internet_message_id = COALESCE(?, internet_message_id),
             subject = COALESCE(?, subject),
             web_link = COALESCE(?, web_link)
         WHERE id = ?
           AND thread_id = ?
           AND status = 'DRAFT'`,
        [
          sentGraphMessageId || null,
          JSON.stringify(ccEmails),
          internetMessageId || null,
          subject || null,
          sentWebLink || null,
          draftRow.id,
          threadId
        ]
      );
    }

    return {
      updated: result.affectedRows > 0,
      messageId: draftRow.id
    };
  });
}

async function getMessageById(messageId) {
  try {
    const [rows] = await db.execute(
      `
      SELECT
        id,
        thread_id,
        graph_message_id,
        internet_message_id,
        direction,
        status,
        sender_email,
        recipient_email,
        subject,
        web_link,
        hubspot_engagement_id,
        draft_web_link,
        created_datetime
      FROM ${TABLES.messages}
      WHERE id = ?
      LIMIT 1
      `,
      [messageId]
    );

    return rows[0] || null;
  } catch (err) {
    if (!/Unknown column/i.test(err.message)) {
      throw err;
    }

    const [rows] = await db.execute(
      `
      SELECT
        id,
        thread_id,
        graph_message_id,
        internet_message_id,
        direction,
        status,
        sender_email,
        recipient_email,
        subject,
        web_link,
        created_datetime
      FROM ${TABLES.messages}
      WHERE id = ?
      LIMIT 1
      `,
      [messageId]
    );

    return rows[0] || null;
  }
}

async function supersedeDraftMessage(messageId) {
  const [result] = await db.execute(
    `
    UPDATE ${TABLES.messages}
    SET status = 'SUPERSEDED'
    WHERE id = ?
      AND status = 'DRAFT'
    `,
    [messageId]
  );

  return { updated: result.affectedRows > 0 };
}

async function markMessageRequiresCorrection(messageId) {
  const [result] = await db.execute(
    `
    UPDATE ${TABLES.messages}
    SET status = 'REQUIRES_CORRECTION'
    WHERE id = ?
      AND direction = 'OUTGOING'
      AND status = 'SENT'
    `,
    [messageId]
  );

  return { updated: result.affectedRows > 0 };
}

async function replaceThreadDraft({
  threadId,
  draft,
  sender,
  recipient,
  assignedAgent = null,
  language = "en",
  hubspotEngagementId = null,
  englishSubject = null,
  englishBody = null
}) {
  if (!draft?.id) {
    throw new Error("Graph draft is missing message id");
  }

  return withTransaction(async (conn) => {
    const thread = await getThreadById(threadId);
    if (!thread) {
      throw new Error(`Thread ${threadId} not found`);
    }

    await conn.execute(
      `
      UPDATE ${TABLES.messages}
      SET status = 'SUPERSEDED'
      WHERE thread_id = ?
        AND status = 'DRAFT'
        AND direction = 'OUTGOING'
      `,
      [threadId]
    );

    const alreadyExists = await messageExists(conn, {
      threadId,
      internetMessageId: draft.internetMessageId,
      direction: "OUTGOING",
      senderEmail: sender,
      subject: draft.subject || null,
      createdDateTime: draft.createdDateTime || new Date().toISOString()
    });

    let messageId = null;

    if (!alreadyExists) {
      const sanitizedDraft = sanitizeMessageForStorage(draft);

      try {
        const [messageResult] = await conn.execute(
          `
          INSERT INTO ${TABLES.messages}
          (
            thread_id,
            graph_message_id,
            internet_message_id,
            direction,
            status,
            sender_email,
            recipient_email,
            subject,
            original_ai_subject,
            original_ai_body,
            created_datetime,
            web_link,
            draft_web_link,
            hubspot_engagement_id,
            english_subject,
            english_body,
            raw_json
          )
          VALUES
          (?, ?, ?, 'OUTGOING', 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            threadId,
            draft.id,
            draft.internetMessageId || null,
            sender,
            recipient,
            draft.subject || null,
            draft.subject || null,
            draft.body?.content || draft.bodyPreview || null,
            draft.createdDateTime || new Date().toISOString(),
            draft.webLink || null,
            draft.webLink || null,
            hubspotEngagementId,
            englishSubject,
            englishBody,
            JSON.stringify(sanitizedDraft)
          ]
        );

        messageId = messageResult.insertId;
      } catch (err) {
        if (!/Unknown column/i.test(err.message)) {
          throw err;
        }

        const [messageResult] = await conn.execute(
          `
          INSERT INTO ${TABLES.messages}
          (
            thread_id,
            graph_message_id,
            internet_message_id,
            direction,
            status,
            sender_email,
            recipient_email,
            subject,
            original_ai_subject,
            original_ai_body,
            created_datetime,
            web_link,
            hubspot_engagement_id,
            english_subject,
            english_body,
            raw_json
          )
          VALUES
          (?, ?, ?, 'OUTGOING', 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            threadId,
            draft.id,
            draft.internetMessageId || null,
            sender,
            recipient,
            draft.subject || null,
            draft.subject || null,
            draft.body?.content || draft.bodyPreview || null,
            draft.createdDateTime || new Date().toISOString(),
            draft.webLink || null,
            hubspotEngagementId,
            englishSubject,
            englishBody,
            JSON.stringify(sanitizedDraft)
          ]
        );

        messageId = messageResult.insertId;
      }
    }

    await conn.execute(
      `
      UPDATE ${TABLES.threads}
      SET
        provider_thread_id = COALESCE(?, provider_thread_id),
        assigned_agent = COALESCE(?, assigned_agent),
        language = COALESCE(?, language),
        subject = COALESCE(?, subject),
        status = 'DRAFT',
        last_activity = NOW(),
        updated_at = NOW()
      WHERE id = ?
      `,
      [
        draft.conversationId || null,
        assignedAgent || sender,
        language,
        draft.subject || thread.subject,
        threadId
      ]
    );

    return {
      threadId,
      messageId,
      webLink: draft.webLink || null
    };
  });
}

async function getLatestDraftMessageForThread(threadId) {
  try {
    const [rows] = await db.execute(
      `
      SELECT
        id,
        thread_id,
        graph_message_id,
        internet_message_id,
        direction,
        status,
        subject,
        original_ai_subject,
        original_ai_body,
        hubspot_engagement_id,
        english_subject,
        english_body,
        created_datetime
      FROM ${TABLES.messages}
      WHERE thread_id = ?
        AND direction = 'OUTGOING'
        AND status = 'DRAFT'
      ORDER BY created_datetime DESC, id DESC
      LIMIT 1
      `,
      [threadId]
    );

    return rows[0] || null;
  } catch (err) {
    if (!/Unknown column/i.test(err.message)) {
      throw err;
    }

  }
}

async function updateMessageHubSpotEngagement({
  graphMessageId,
  hubspotEngagementId,
  englishSubject = undefined,
  englishBody = undefined
}) {
  if (!graphMessageId || !hubspotEngagementId) {
    return { updated: false };
  }

  try {
    if (englishSubject !== undefined || englishBody !== undefined) {
      const [result] = await db.execute(
        `
        UPDATE ${TABLES.messages}
        SET
          hubspot_engagement_id = ?,
          english_subject = COALESCE(?, english_subject),
          english_body = COALESCE(?, english_body)
        WHERE graph_message_id = ?
        `,
        [ 
          hubspotEngagementId,
          englishSubject ?? null,
          englishBody ?? null,
          graphMessageId
        ]
      );
      return { updated: result.affectedRows > 0 };
    }

    const [result] = await db.execute(
      `
      UPDATE ${TABLES.messages}
      SET hubspot_engagement_id = ?
      WHERE graph_message_id = ?
      `,
      [hubspotEngagementId, graphMessageId]
    );
    return { updated: result.affectedRows > 0 };
  } catch (err) {
    if (!/Unknown column/i.test(err.message)) {
      throw err;
    }
    console.warn(
      "[emailThreadService] hubspot_engagement_id column missing; run migration 003"
    );
    return { updated: false };
  }
}
async function updateDraftContent({
  graphMessageId,
  subject,
  body
}) {
  const [result] = await db.execute(
    `
    UPDATE ${TABLES.messages}
    SET
        subject = ?,
        original_ai_body = ?,
        updated_at = NOW()
    WHERE graph_message_id = ? 
    `,
    [
      subject,
      body,
      graphMessageId
    ]
  );

 

  if (result.affectedRows === 0) {
    console.warn(`No message found with graph_message_id: ${graphMessageId}`);
  }

  return result;
}

async function updateMessageWebLink({
  graphMessageId,
  webLink
}) {
  const [result] = await db.execute(
    `
      UPDATE ${TABLES.messages}
      SET
        web_link = ?,
        updated_at = NOW()
      WHERE graph_message_id = ?
    `,
    [
      webLink,
      graphMessageId
    ]
  );

  if (result.affectedRows === 0) {
    console.warn(
      `No message found with graph_message_id: ${graphMessageId}`
    );
  }

  return result;
}

async function getOriginalDraftSnapshot(threadId, graphMessageId) {
  let rows;
  try {
    [rows] = await db.execute(
      `SELECT original_ai_subject, original_ai_body
       FROM ${TABLES.messages}
       WHERE thread_id = ? AND graph_message_id = ? AND direction = 'OUTGOING'
       LIMIT 1`,
      [threadId, graphMessageId]
    );
  } catch (error) {
    if (/Unknown column/i.test(error.message)) return null;
    throw error;
  }
  if (!rows[0] || rows[0].original_ai_body == null) return null;
  return {
    subject: rows[0].original_ai_subject || "",
    body: { contentType: "HTML", content: rows[0].original_ai_body }
  };
}

async function getLatestThreadMemory(threadId) {
  const [rows] = await db.execute(
    `
    SELECT *
    FROM ${TABLES.memory}
    WHERE thread_id = ?
    ORDER BY version DESC
    LIMIT 1
    `,
    [threadId]
  );

  return rows[0] || null;
}

async function getDraftHierarchy({ status = null } = {}) {
  let sql = `
    SELECT
      t.id AS thread_id,
      t.subject,
      t.status,
      t.language,
      t.last_activity,
      t.assigned_agent,
      t.contact_email,
      t.hubspot_contact_id,
      t.hubspot_company_id,
      t.company_name,
      t.provider_thread_id,
      (
        SELECT COUNT(*)
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
          AND m.status = 'DRAFT'
      ) AS draft_count,
      ( 
        SELECT MAX(m.created_datetime)
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
      ) AS latest_message_date,
      (
        SELECT m.web_link
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
          AND m.status = 'DRAFT'
        ORDER BY m.created_datetime DESC, m.id DESC
        LIMIT 1
      ) AS web_link,
        (
        SELECT m.id
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
          AND m.status = 'DRAFT'
        ORDER BY m.created_datetime DESC, m.id DESC
        LIMIT 1
      ) AS message_id
    FROM ${TABLES.threads} t
  `;

  const params = [];

  if (status) {
    sql += `
      WHERE t.status = ?
         OR EXISTS (
           SELECT 1
           FROM ${TABLES.messages} m
           WHERE m.thread_id = t.id
             AND m.status = ?
         )
    `;
    params.push(status, status);
  } else {
    sql += `
      WHERE EXISTS (
        SELECT 1
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
          AND m.status = 'DRAFT'
      )
    `;
  }

  sql += " ORDER BY t.last_activity DESC, t.updated_at DESC";
//console.log(sql+"SQL .. Wting");
  const [rows] = await db.execute(sql, params);
  await backfillMissingCompanyNames(rows);
  try {
    const quotationService = require("./quotationService");
    await quotationService.annotateDraftRows(rows);
  } catch (err) {
    console.warn("[emailThreadService] quotation annotation skipped:", err.message);
  }
  return buildDraftHierarchy(rows);   
}

async function getThreadHierarchy({
  mode = "drafts", // drafts | pendingReplies | all
  status = null
} = {}) {
  let sql = `
    SELECT
      t.id AS thread_id,
      t.subject,
      t.status,
      t.language,
      t.last_activity,
      t.assigned_agent,
      t.contact_email,
      t.hubspot_contact_id,
      t.hubspot_company_id,
      
      t.company_name,
      t.provider_thread_id,

      (
        SELECT COUNT(*)
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
          AND m.status = 'Draft'
      ) AS draft_count,

      (
        SELECT MAX(m.created_datetime)
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
      ) AS latest_message_date,

      (
        SELECT m.direction
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
        ORDER BY m.created_datetime DESC, m.id DESC
        LIMIT 1
      ) AS last_direction,

      (
        SELECT m.original_ai_body
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
        ORDER BY m.created_datetime DESC, m.id DESC
        LIMIT 1
      ) AS last_preview,

      (
        SELECT m.status
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
        ORDER BY m.created_datetime DESC, m.id DESC
        LIMIT 1
      ) AS last_message_status,

      (
        SELECT m.sender_email
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
        ORDER BY m.created_datetime DESC, m.id DESC
        LIMIT 1
      ) AS last_message_from,
       
      (
      SELECT m.web_link
      FROM avr_email_messages m
      WHERE m.thread_id = t.id
        AND m.status = 'Draft'
        AND m.direction = 'OUTGOING'
      ORDER BY m.created_datetime DESC, m.id DESC
      LIMIT 1
  ) AS draft_web_link,
   (
      SELECT m.id
      FROM avr_email_messages m
      WHERE m.thread_id = t.id
        AND m.status = 'Draft'
        AND m.direction = 'OUTGOING'
      ORDER BY m.created_datetime DESC, m.id DESC
      LIMIT 1
  ) AS message_id,
(
    SELECT MAX(created_datetime)
    FROM avr_email_messages
    WHERE thread_id = t.id
      AND direction = 'INCOMING'
) AS last_incoming_date,

(
    SELECT MAX(created_datetime)
    FROM avr_email_messages
    WHERE thread_id = t.id
      AND direction = 'OUTGOING'
      AND status IN ('Draft','Sent')
) AS last_outgoing_date,
      (
  SELECT COALESCE(m.sent_web_link, m.web_link)
  FROM ${TABLES.messages} m
  WHERE m.thread_id = t.id
    AND m.direction = 'OUTGOING'
    AND m.status = 'SENT'
    AND COALESCE(m.sent_web_link, m.web_link) IS NOT NULL
  ORDER BY m.created_datetime DESC, m.id DESC
  LIMIT 1
) AS sent_web_link,
      (
  SELECT m.web_link
  FROM ${TABLES.messages} m
  WHERE m.thread_id = t.id
    AND m.direction = 'INCOMING'
    AND m.status = 'RECEIVED'
    AND m.web_link IS NOT NULL
  ORDER BY m.created_datetime DESC, m.id DESC
  LIMIT 1
) AS reply_web_link,
      (
  SELECT m.reply_intent
  FROM ${TABLES.messages} m
  WHERE m.thread_id = t.id
    AND m.direction = 'INCOMING'
    AND m.status = 'RECEIVED'
  ORDER BY m.created_datetime DESC, m.id DESC
  LIMIT 1
) AS reply_intent,
      (
  SELECT m.reply_intent_confidence
  FROM ${TABLES.messages} m
  WHERE m.thread_id = t.id
    AND m.direction = 'INCOMING'
    AND m.status = 'RECEIVED'
  ORDER BY m.created_datetime DESC, m.id DESC
  LIMIT 1
) AS reply_intent_confidence,
      (
  SELECT COALESCE(
    -- Open reply: recipient inbound link until we have actually SENT a response after it
    (
      SELECT i.web_link
      FROM ${TABLES.messages} i
      WHERE i.thread_id = t.id
        AND i.direction = 'INCOMING'
        AND i.status = 'RECEIVED'
        AND i.web_link IS NOT NULL
        AND i.created_datetime = (
          SELECT MAX(i2.created_datetime)
          FROM ${TABLES.messages} i2
          WHERE i2.thread_id = t.id
            AND i2.direction = 'INCOMING'
        )
        AND (
          (
            SELECT MAX(o.created_datetime)
            FROM ${TABLES.messages} o
            WHERE o.thread_id = t.id
              AND o.direction = 'OUTGOING'
              AND o.status = 'SENT'
          ) IS NULL
          OR
          (
            SELECT MAX(o.created_datetime)
            FROM ${TABLES.messages} o
            WHERE o.thread_id = t.id
              AND o.direction = 'OUTGOING'
              AND o.status = 'SENT'
          ) < i.created_datetime
        )
      ORDER BY i.created_datetime DESC, i.id DESC
      LIMIT 1
    ),
    -- Otherwise prefer last sent outbound link
    (
      SELECT COALESCE(s.sent_web_link, s.web_link)
      FROM ${TABLES.messages} s
      WHERE s.thread_id = t.id
        AND s.direction = 'OUTGOING'
        AND s.status = 'SENT'
        AND COALESCE(s.sent_web_link, s.web_link) IS NOT NULL
      ORDER BY s.created_datetime DESC, s.id DESC
      LIMIT 1
    ),
    -- Draft only while waiting on review and no newer unreplied inbound
    (
      SELECT d.web_link
      FROM ${TABLES.messages} d
      WHERE d.thread_id = t.id
        AND d.status = 'DRAFT'
        AND d.direction = 'OUTGOING'
        AND d.web_link IS NOT NULL
      ORDER BY d.created_datetime DESC, d.id DESC
      LIMIT 1
    )
  )
) AS web_link
    FROM ${TABLES.threads} t
  `;

  const where = [];
  const params = [];

  if (mode === "drafts") {
    where.push(`
      EXISTS (
        SELECT 1
        FROM ${TABLES.messages} m
        WHERE m.thread_id = t.id
          AND m.status = 'DRAFT'
      )
    `);
  }

  if (mode === "pendingReplies") {
  where.push(`
    EXISTS (
      SELECT 1
      FROM ${TABLES.messages} i
      WHERE i.thread_id = t.id
        AND i.direction = 'INCOMING'
        AND i.created_datetime = (
          SELECT MAX(created_datetime)
          FROM ${TABLES.messages}
          WHERE thread_id = t.id
            AND direction = 'INCOMING'
        )
        AND (
          (
            SELECT MAX(o.created_datetime)
            FROM ${TABLES.messages} o
            WHERE o.thread_id = t.id
              AND o.direction = 'OUTGOING'
              AND o.status IN ('DRAFT', 'SENT')
          ) IS NULL
          OR
          (
            SELECT MAX(o.created_datetime)
            FROM ${TABLES.messages} o
            WHERE o.thread_id = t.id
              AND o.direction = 'OUTGOING'
              AND o.status IN ('DRAFT', 'SENT')
          ) < i.created_datetime
        )
    )
  `);

  // Resolved handoffs (e.g. alternate-contact) must not appear in Received Emails.
  if (PENDING_REPLY_EXCLUDED_STATUSES.length) {
    where.push(
      `t.status NOT IN (${PENDING_REPLY_EXCLUDED_STATUSES.map(() => "?").join(", ")})`
    );
    params.push(...PENDING_REPLY_EXCLUDED_STATUSES);
  }
}

  if (status) {
    where.push("t.status = ?");
    params.push(status);
  }

  if (where.length) {
    sql += "\nWHERE " + where.join("\nAND ");
  }

  sql += `
    ORDER BY
      t.last_activity DESC,
      t.updated_at DESC
  `;

  const [rows] = await db.execute(sql, params);
  await backfillMissingCompanyNames(rows);

  return buildDraftHierarchy(rows);
}

function buildDraftHierarchy(rows) {
  const agents = new Map();

  for (const row of rows) {

    
    const agentKey = row.assigned_agent || "Unassigned";
    if (!agents.has(agentKey)) {
      agents.set(agentKey, {
        agent: agentKey,
        companies: new Map()
      });
    }

    const agentNode = agents.get(agentKey);
    const companyKey =
      row.company_name ||
      (row.hubspot_company_id ? `company:${row.hubspot_company_id}` : "Unknown Company");

    if (!agentNode.companies.has(companyKey)) {
      agentNode.companies.set(companyKey, {
        company: row.company_name || companyKey.replace(/^company:/, "Company ") || "Unknown Company",
        contacts: new Map()
      });
    }

    const companyNode = agentNode.companies.get(companyKey);
    const contactKey = row.contact_email || "unknown@contact";

    if (!companyNode.contacts.has(contactKey)) {
      companyNode.contacts.set(contactKey, {
        contact: contactKey,
        threads: []
      });
    }

    companyNode.contacts.get(contactKey).threads.push({
      thread_id: row.thread_id,
      subject: row.subject,
      status: row.status,
      resolution: getThreadResolution(row.status),
      language: row.language,
      last_activity: row.last_activity,
      web_link: row.web_link,
      sent_web_link: row.sent_web_link || null,
      reply_web_link: row.reply_web_link || null,
      draft_count: Number(row.draft_count || 0),
      latest_message_from: row.last_message_from,
      latest_message_date: row.latest_message_date, 
      message_id:row.message_id,
      draft_web_link: row.draft_web_link,
      last_incoming_date: row.last_incoming_date, 
      last_outgoing_date: row.last_outgoing_date,
      provider_thread_id: row.provider_thread_id,
      // Additive Reply Review fields (null until migration + classification).
      quotation_requirement: row.quotation_requirement || null,
      quotation_id: row.quotation_id || null,
      quotation_reference: row.quotation_reference || null,
      quotation_status: row.quotation_status || null,
      reply_intent: row.reply_intent || null,
      reply_intent_confidence:
        row.reply_intent_confidence != null
          ? Number(row.reply_intent_confidence)
          : null
    });
  }

  return {
    agents: Array.from(agents.values()).map((agent) => ({
      agent: agent.agent,
      companies: Array.from(agent.companies.values()).map((company) => ({
        company: company.company,
        contacts: Array.from(company.contacts.values())
      }))
    }))
  };
}

async function getThread(threadId) {

  const [[thread]] = await db.execute(
      `
      SELECT
          id,
          company_name,
          contact_email,
          assigned_agent,
          language,
          status,
          last_activity,
          provider_thread_id,
          hubspot_contact_id,
          hubspot_company_id
      FROM ${TABLES.threads}
      WHERE id = ?
      LIMIT 1
      `,
      [threadId]
  );

  if (!thread) {
      return null;
  }

  await backfillMissingCompanyNames([thread]);

  let messages;
  try {
    [messages] = await db.execute(
      `
      SELECT
          graph_message_id,
          internet_message_id,
          direction,
          status,
          sender_email,
          recipient_email,
          assigned_agent,
          language,
          subject,
          original_ai_subject,
          original_ai_body,
          created_datetime,
          web_link,
          raw_json
      FROM ${TABLES.messages}
      WHERE thread_id = ?
      ORDER BY created_datetime ASC, id ASC
      `,
      [threadId]
    );
  } catch (err) {
    if (!/Unknown column/i.test(err.message)) throw err;
    [messages] = await db.execute(
      `
      SELECT
          graph_message_id,
          internet_message_id,
          direction,
          status,
          sender_email,
          recipient_email,
          subject,
          original_ai_subject,
          original_ai_body,
          created_datetime,
          web_link,
          raw_json
      FROM ${TABLES.messages}
      WHERE thread_id = ?
      ORDER BY created_datetime ASC, id ASC
      `,
      [threadId]
    );
  }

  return {
      id: thread.id,
      company_name: thread.company_name,
      contact_email: thread.contact_email,
      assigned_agent: thread.assigned_agent,
      language: thread.language,
      status: thread.status,
      last_activity: thread.last_activity,
      provider_thread_id: thread.provider_thread_id,
      hubspot_contact_id: thread.hubspot_contact_id,
      hubspot_company_id: thread.hubspot_company_id,
      messages: messages.map(normalizeMessage)
  };
}

function normalizeMessage(message) {

  let raw = {};

  try {
      raw = typeof message.raw_json === "string"
          ? JSON.parse(message.raw_json)
          : (message.raw_json || {});
  } catch (e) {}

  return {

      graph_message_id: message.graph_message_id,

      internet_message_id: message.internet_message_id,

      direction: message.direction,

      status: message.status,

      sender_email: message.sender_email,

      recipient_email: message.recipient_email,

      assigned_agent: message.assigned_agent || null,

      language: message.language || null,

      subject:
          message.subject ||
          raw.subject ||
          "",

      created_datetime: message.created_datetime,

      web_link: message.web_link,

      original_ai_body: message.original_ai_body,

      body:
          message.original_ai_body ||
          raw?.body?.content ||
          "",

      raw_json: raw
  };
}

async function addDraftToExistingThread({
  threadId,
  draft,
  sender,
  recipient,
  hubspotEngagementId = null,
  englishSubject = null,
  englishBody = null
}) {
  if (!draft?.id) {
    throw new Error("Graph draft is missing message id");
  }

  return withTransaction(async (conn) => {

    const thread = await getThreadById(threadId);

    if (!thread) {
      throw new Error(`Thread ${threadId} not found`);
    }

    const alreadyExists = await messageExists(conn, {
      threadId,
      internetMessageId: draft.internetMessageId,
      direction: "OUTGOING",
      senderEmail: sender,
      subject: draft.subject || null,
      createdDateTime: draft.createdDateTime || new Date().toISOString()
    });

    let messageId = null;

    if (!alreadyExists) {

      const sanitizedDraft = sanitizeMessageForStorage(draft);

      try {
        const [messageResult] = await conn.execute(
          `
          INSERT INTO ${TABLES.messages}
          (
            thread_id,
            graph_message_id,
            internet_message_id,
            direction,
            status,
            sender_email,
            recipient_email,
            subject,
            original_ai_subject,
            original_ai_body,
            created_datetime,
            web_link,
            draft_web_link,
            hubspot_engagement_id,
            english_subject,
            english_body,
            raw_json
          )
          VALUES
          (?, ?, ?, 'OUTGOING', 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            threadId,
            draft.id,
            draft.internetMessageId || null,
            sender,
            recipient,
            draft.subject || null,
            draft.subject || null,
            draft.body?.content || draft.bodyPreview || null,
            draft.createdDateTime || new Date().toISOString(),
            draft.webLink || null,
            draft.webLink || null,
            hubspotEngagementId,
            englishSubject,
            englishBody,
            JSON.stringify(sanitizedDraft)
          ]
        );

        messageId = messageResult.insertId;
      } catch (err) {
        if (!/Unknown column/i.test(err.message)) {
          throw err;
        }

        const [messageResult] = await conn.execute(
          `
          INSERT INTO ${TABLES.messages}
          (
            thread_id,
            graph_message_id,
            internet_message_id,
            direction,
            status,
            sender_email,
            recipient_email,
            subject,
            original_ai_subject,
            original_ai_body,
            created_datetime,
            web_link,
            hubspot_engagement_id,
            english_subject,
            english_body,
            raw_json
          )
          VALUES
          (?, ?, ?, 'OUTGOING', 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `,
          [
            threadId,
            draft.id,
            draft.internetMessageId || null,
            sender,
            recipient,
            draft.subject || null,
            draft.subject || null,
            draft.body?.content || draft.bodyPreview || null,
            draft.createdDateTime || new Date().toISOString(),
            draft.webLink || null,
            hubspotEngagementId,
            englishSubject,
            englishBody,
            JSON.stringify(sanitizedDraft)
          ]
        );

        messageId = messageResult.insertId;
      }
    }

    //
    // Update thread
    //
    await conn.execute(
      `
      UPDATE ${TABLES.threads}
      SET
        subject = ?,
        status = 'DRAFT',
        last_activity = NOW(),
        updated_at = NOW()
      WHERE id = ?
      `,
      [
        draft.subject || thread.subject,
        threadId
      ]
    );

    //
    // Create next memory version
    //
    const [[memory]] = await conn.execute(
      `
      SELECT IFNULL(MAX(version),0) AS version
      FROM ${TABLES.memory}
      WHERE thread_id = ?
      `,
      [threadId]
    );

    await conn.execute(
      `
      INSERT INTO ${TABLES.memory}
      (
        thread_id,
        version,
        summary,
        open_questions,
        next_action,
        updated_by,
        created_at,
        updated_at
      )
      VALUES
      (
        ?,
        ?,
        'AI prepared a reply draft for Outlook review.',
        '',
        'Review and send the Outlook draft',
        'AI',
        NOW(),
        NOW()
      )
      `,
      [
        threadId,
        memory.version + 1
      ]
    );

    return {
      threadId,
      messageId,
      webLink: draft.webLink || null
    };
  });
}


async function getAlternateContactThreadLinks(threadId) {
  const [rows] = await db.execute(
    `
    SELECT DISTINCT related.id AS thread_id,
           related.contact_email,
           related.subject,
           related.status,
           CASE WHEN action.pageo_thread_id = ? THEN 'source'
                ELSE 'alternate_contact' END AS relationship
    FROM avr_reply_actions action
    JOIN ${TABLES.threads} related
      ON related.id = CASE WHEN action.pageo_thread_id = ?
                           THEN action.source_thread_id
                           ELSE action.pageo_thread_id END
    WHERE action.action_type = 'review_alternate_contact'
      AND (action.source_thread_id = ? OR action.pageo_thread_id = ?)
      AND action.source_thread_id <> action.pageo_thread_id
    ORDER BY related.id
    `,
    [threadId, threadId, threadId, threadId]
  );

  return rows;
}

async function getAlternateContactHierarchy(thread) {
  function summarize(row) {
    return {
      thread_id: row.id,
      contact_email: row.contact_email,
      subject: row.subject,
      status: row.status
    };
  }

  const threads = new Map([[String(thread.id), summarize(thread)]]);
  const handoffs = new Map();
  let pending = [thread.id];

  while (pending.length) {
    const placeholders = pending.map(() => "?").join(", ");
    const [rows] = await db.execute(
      `
      SELECT action.id AS action_id,
             action.message_id AS source_message_id,
             action.pageo_message_id AS alternate_message_id,
             action.created_at,
             source.id AS source_thread_id,
             source.contact_email AS source_email,
             source.subject AS source_subject,
             source.status AS source_status,
             destination.id AS alternate_thread_id,
             destination.contact_email AS alternate_email,
             destination.subject AS alternate_subject,
             destination.status AS alternate_status
      FROM avr_reply_actions action
      JOIN ${TABLES.threads} source ON source.id = action.source_thread_id
      JOIN ${TABLES.threads} destination ON destination.id = action.pageo_thread_id
      WHERE action.action_type = 'review_alternate_contact'
        AND source.id <> destination.id
        AND (source.id IN (${placeholders}) OR destination.id IN (${placeholders}))
      ORDER BY action.id
      `,
      [...pending, ...pending]
    );

    pending = [];
    for (const row of rows) {
      handoffs.set(String(row.action_id), {
        action_id: row.action_id,
        source_thread_id: row.source_thread_id,
        alternate_thread_id: row.alternate_thread_id,
        source_message_id: row.source_message_id,
        alternate_message_id: row.alternate_message_id,
        created_at: row.created_at
      });

      for (const side of ["source", "alternate"]) {
        const id = row[`${side}_thread_id`];
        if (threads.has(String(id))) continue;
        threads.set(String(id), {
          thread_id: id,
          contact_email: row[`${side}_email`],
          subject: row[`${side}_subject`],
          status: row[`${side}_status`]
        });
        pending.push(id);
      }
    }
  }

  const orderedHandoffs = [...handoffs.values()].sort((a, b) =>
    a.action_id < b.action_id ? -1 : a.action_id > b.action_id ? 1 : 0
  );
  const destinations = new Set(orderedHandoffs.map(row => String(row.alternate_thread_id)));

  return {
    selected_thread_id: thread.id,
    root_thread_ids: [...threads.values()]
      .filter(row => !destinations.has(String(row.thread_id)))
      .map(row => row.thread_id),
    threads: [...threads.values()],
    handoffs: orderedHandoffs
  };
}

async function getThreadDetails(threadId, { includeHierarchy = false } = {}) {
  const thread = await getThreadById(threadId);

  if (!thread) {
    return null;
  }

  const [messages, memory, relatedThreads, threadHierarchy] = await Promise.all([
    getThreadMessages(threadId),
    getLatestThreadMemory(threadId),
    getAlternateContactThreadLinks(threadId),
    includeHierarchy ? getAlternateContactHierarchy(thread) : null
  ]);

  const latestDraft = [...messages]
    .reverse()
    .find((message) => message.status === "DRAFT");

  const latestSent = [...messages]
    .reverse()
    .find(
      (message) =>
        message.direction === "OUTGOING" && message.status === "SENT"
    );

  const latestIncoming = [...messages]
    .reverse()
    .find(
      (message) =>
        message.direction === "INCOMING" && message.status === "RECEIVED"
    );

  const sentWebLink =
    latestSent?.sent_web_link ||
    (latestSent?.status === "SENT" ? latestSent?.web_link : null) ||
    null;
  const draftWebLink =
    latestDraft?.draft_web_link || latestDraft?.web_link || null;
  const replyWebLink = latestIncoming?.web_link || null;

  const latestSentDate = latestSent
    ? new Date(latestSent.created_datetime || 0).getTime()
    : 0;
  const latestIncomingDate = latestIncoming
    ? new Date(latestIncoming.created_datetime || 0).getTime()
    : 0;
  // Prefer recipient reply until we have SENT after it (drafts do not count).
  const hasOpenReply =
    Boolean(replyWebLink) &&
    (!latestSent || latestIncomingDate > latestSentDate);

  return {
    thread: {
      thread_id: thread.id,
      provider: thread.provider,
      provider_thread_id: thread.provider_thread_id,
      hubspot_contact_id: thread.hubspot_contact_id,
      hubspot_company_id: thread.hubspot_company_id,
      hubspot_engagement_id: thread.hubspot_engagement_id || null,
      contact_email: thread.contact_email,
      assigned_agent: thread.assigned_agent,
      language: thread.language,
      subject: thread.subject,
      status: thread.status,
      resolution: getThreadResolution(thread.status),
      last_activity: thread.last_activity,
      created_at: thread.created_at,
      updated_at: thread.updated_at,
      // Open reply → recipient inbound link; else sent; else draft.
      web_link: hasOpenReply
        ? replyWebLink
        : sentWebLink || draftWebLink || null,
      reply_web_link: replyWebLink,
      sent_web_link: sentWebLink,
      draft_web_link: draftWebLink
    },
    messages,
    related_threads: relatedThreads,
    ...(includeHierarchy && { thread_hierarchy: threadHierarchy }),
    memory: memory
      ? {
          summary: memory.summary,
          open_questions: memory.open_questions,
          next_action: memory.next_action,
          updated_by: memory.updated_by,
          version: memory.version,
          updated_at: memory.updated_at
        }
      : null,
    // Additive Reply Review payload for Mario UI action buttons.
    reply_review: await (async () => {
      try {
        const replyIntentService = require("./replyIntentService");
        const review = await replyIntentService.ensureThreadReplyClassification(
          threadId,
          { classifyIfMissing: true }
        );
        const resolution = getThreadResolution(thread.status);
        if (resolution?.blocks_reply_actions?.length) {
          const blocked = new Set(resolution.blocks_reply_actions);
          return {
            ...review,
            available_actions: (review.available_actions || []).filter(
              (action) => !blocked.has(action)
            ),
            thread_resolution: resolution,
            resolved: true
          };
        }
        return {
          ...review,
          thread_resolution: null,
          resolved: false
        };
      } catch (err) {
        console.error(
          "[emailThreadService] reply_review enrichment failed:",
          err.message
        );
        return {
          intent: "manual_review",
          intents: ["manual_review"],
          confidence: 0,
          multi_intent: false,
          available_actions: ["create_draft"],
          extracted: null,
          classification_error: err.message
        };
      }
    })(),
    quotation: await (async () => {
      try {
        const quotationService = require("./quotationService");
        return await quotationService.getDraftQuotationState(threadId);
      } catch (err) {
        console.warn("[emailThreadService] quotation state skipped:", err.message);
        return null;
      }
    })()
  };
}

async function markThreadSent({
  threadId,
  draftGraphMessageId,
  sentGraphMessageId,
  hubspotEngagementId = null,
  sentWebLink =null,
}) {


  return withTransaction(async (conn) => {
    try {
      const finalSentGraphMessageId =
        sentGraphMessageId || draftGraphMessageId || null;

      // Mark the draft record as SENT and replace its Graph ID.
      // Also match rows already flipped to SENT by persistSentMessageDetails
      // (graph id may already be the Sent Items id).
      const [msgResult] = await conn.execute(
        `
        UPDATE ${TABLES.messages}
        SET status = 'SENT',
            graph_message_id = COALESCE(?, graph_message_id),
            sent_web_link = COALESCE(?, sent_web_link)
        WHERE thread_id = ?
          AND status IN ('DRAFT', 'SENT')
          AND (
            graph_message_id = ?
            OR graph_message_id = ?
          )
        `,
        [
          finalSentGraphMessageId,
          sentWebLink,
          threadId,
          draftGraphMessageId || null,
          finalSentGraphMessageId
        ]
      );

      console.log("Message marked SENT:", msgResult.affectedRows);

      // After the sent row is no longer DRAFT, supersede any leftover drafts.
      // Only do this when we successfully marked a message SENT so we never
      // accidentally supersede the draft we meant to send.
      if (msgResult.affectedRows > 0) {
        await conn.execute(
          `
          UPDATE ${TABLES.messages}
          SET status = 'SUPERSEDED'
          WHERE thread_id = ?
            AND status = 'DRAFT'
          `,
          [threadId]
        );
      }

      // Update thread
      await conn.execute(
        `
        UPDATE ${TABLES.threads}
        SET status = 'WAITING_REPLY',
            hubspot_engagement_id = COALESCE(?, hubspot_engagement_id),
            last_activity = NOW(),
            updated_at = NOW()
        WHERE id = ?
        `,
        [hubspotEngagementId, threadId]
      );

      return {
        success: true,
        messageUpdated: msgResult.affectedRows > 0
      };

    } catch (err) {
      console.error("markThreadSent failed:", err);
      throw err;
    }
  });
}

async function listTrackedConversationIds() {
  const [rows] = await db.execute(
    `
    SELECT id, provider_thread_id, assigned_agent, contact_email
    FROM ${TABLES.threads}
    WHERE provider = 'GRAPH'
      AND provider_thread_id IS NOT NULL
    `
  );

  return rows;
}

async function setThreadHubSpotEngagement(threadId, hubspotEngagementId) {
  if (!threadId || !hubspotEngagementId) {
    return { updated: false };
  }

  const [result] = await db.execute(
    `
    UPDATE ${TABLES.threads}
    SET hubspot_engagement_id = ?,
        updated_at = NOW()
    WHERE id = ?
    `,
    [hubspotEngagementId, threadId]
  );

  return { updated: result.affectedRows > 0 };
}

let messageAssignmentColumnsReady = false;

async function ensureMessageAssignmentColumns(conn = db) {
  if (messageAssignmentColumnsReady) return true;
  try {
    await conn.execute(
      `
      ALTER TABLE ${TABLES.messages}
        ADD COLUMN assigned_agent VARCHAR(320) NULL,
        ADD COLUMN language VARCHAR(64) NULL
      `
    );
  } catch (err) {
    if (!/Duplicate column/i.test(err.message || "")) {
      // Columns may already exist via migration, or ADD may partially succeed.
      if (!/check that .+ exists/i.test(err.message || "")) {
        console.warn(
          "[emailThreadService] ensureMessageAssignmentColumns:",
          err.message
        );
      }
    }
  }
  messageAssignmentColumnsReady = true;
  return true;
}

/**
 * Update thread assigned_agent / language.
 * Snapshots the previous values onto existing messages that lack them,
 * so historical messages keep the old agent/language under the same thread.
 */
async function updateThreadAssignment(
  threadId,
  { agent = undefined, language = undefined } = {}
) {
  if (!threadId) {
    throw new Error("threadId is required");
  }

  const nextAgent =
    agent !== undefined && agent !== null ? String(agent).trim() : undefined;
  const nextLanguage =
    language !== undefined && language !== null
      ? String(language).trim()
      : undefined;

  if (nextAgent === undefined && nextLanguage === undefined) {
    throw new Error("Provide agent and/or language");
  }

  const thread = await getThreadById(threadId);
  if (!thread) {
    throw Object.assign(new Error("Thread not found"), { status: 404 });
  }

  await ensureMessageAssignmentColumns();

  const previous = {
    assigned_agent: thread.assigned_agent || null,
    language: thread.language || null
  };

  // Preserve previous assignment on older messages that never stored it.
  if (previous.assigned_agent) {
    await db.execute(
      `
      UPDATE ${TABLES.messages}
      SET assigned_agent = ?
      WHERE thread_id = ?
        AND (assigned_agent IS NULL OR TRIM(assigned_agent) = '')
      `,
      [previous.assigned_agent, threadId]
    );
  }
  if (previous.language) {
    await db.execute(
      `
      UPDATE ${TABLES.messages}
      SET language = ?
      WHERE thread_id = ?
        AND (language IS NULL OR TRIM(language) = '')
      `,
      [previous.language, threadId]
    );
  }

  const sets = [];
  const params = [];
  if (nextAgent !== undefined) {
    sets.push("assigned_agent = ?");
    params.push(nextAgent || null);
  }
  if (nextLanguage !== undefined) {
    sets.push("language = ?");
    params.push(nextLanguage || null);
  }
  sets.push("updated_at = NOW()");
  params.push(threadId);

  await db.execute(
    `
    UPDATE ${TABLES.threads}
    SET ${sets.join(", ")}
    WHERE id = ?
    `,
    params
  );

  const updated = await getThreadById(threadId);
  return {
    thread_id: threadId,
    previous,
    current: {
      assigned_agent: updated?.assigned_agent || null,
      language: updated?.language || null
    },
    hubspot_contact_id: updated?.hubspot_contact_id || null,
    messages_preserved: true
  };
}

async function updateThreadStatus(threadId, status, { nextAction = null } = {}) {
  if (!threadId || !status) {
    throw new Error("threadId and status are required");
  }

  const [result] = await db.execute(
    `
    UPDATE ${TABLES.threads}
    SET status = ?,
        last_activity = NOW(),
        updated_at = NOW()
    WHERE id = ?
    `,
    [status, threadId]
  );

  if (nextAction) {
    try {
      await db.execute(
        `
        UPDATE ${TABLES.memory}
        SET next_action = ?,
            updated_by = 'AI',
            updated_at = NOW()
        WHERE id = (
          SELECT id FROM (
            SELECT id
            FROM ${TABLES.memory}
            WHERE thread_id = ?
            ORDER BY version DESC, id DESC
            LIMIT 1
          ) latest_memory
        )
        `,
        [nextAction, threadId]
      );
    } catch (err) {
      console.warn(
        "[emailThreadService] Could not update thread memory next_action:",
        err.message
      );
    }
  }

  return {
    updated: result.affectedRows > 0,
    thread_id: threadId,
    status,
    resolution: getThreadResolution(status)
  };
}

module.exports = {
  THREAD_STATUS,
  THREAD_RESOLUTION,
  PENDING_REPLY_EXCLUDED_STATUSES,
  getThreadResolution,
  isExcludedFromPendingReplies,
  createInitialThread,
  resolveThreadCompanyName,
  backfillMissingCompanyNames,
  insertIncomingMessage,
  getThreadById,
  getMessageById,
  supersedeDraftMessage,
  markMessageRequiresCorrection,
  replaceThreadDraft,
  getThreadMessages,
  getReplyParentMessage,
  getSentMessageWebLink,
  getLatestDraftMessageForThread,
  updateDraftContent,
  updateMessageWebLink,
  updateMessageHubSpotEngagement,
  setThreadHubSpotEngagement,
  updateThreadStatus,
  updateThreadAssignment,
  persistSentMessageDetails,
  getOriginalDraftSnapshot,
  getLatestThreadMemory,
  getDraftHierarchy,
  getThreadHierarchy,
  addDraftToExistingThread,
  getThreadDetails,
  markThreadSent,
  listTrackedConversationIds,
  findThreadForIncomingGraphMessage,
  findThreadByConversationId: async (conversationId) => {
    const conn = await db.getConnection();
    try {
      return findThreadByConversationId(conn, conversationId);
    } finally {
      conn.release();
    }
  }
};
