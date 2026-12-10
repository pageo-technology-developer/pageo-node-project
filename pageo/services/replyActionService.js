/**
 * Confirmed reply-action workflows for PAGEO Reply Review.
 * Reuses existing draft generation, Graph send, HubSpot engagement, Apollo enrichment,
 * Alternate contacts inherit agent, language, and company from the main contact.
 */

const db = require("../../config/database");
const emailThreadService = require("./emailThreadService");
const {
  REPLY_INTENTS,
  REPLY_ACTIONS,
  ensureThreadReplyClassification,
  getLatestIncomingClassification,
  normalizeAlternateContacts,
  augmentAlternateContactsFromText,
  pickPrimaryAlternateContact,
  pickCcAlternateContact,
  normalizeAlternateContact
} = require("./replyIntentService");
const { sendQuoteViaGraph } = require("./send-quote-pdf");
const { sendThreadDraft } = require("./emailSendService");
const { createAgentReminderEvent, extractEmailAddress } = require("./graphService");
const {
  writeToHubSpot,
  findContactByEmail,
  markContactNotInterested,
  markContactLeftCompany
} = require("../hubspot/writer");
const { processLeadPipeline } = require("../claude/enrichment");

const ACTION_STATUS = {
  SCHEDULED: "scheduled",
  CONFIRMED: "confirmed",
  COMPLETED: "completed",
  CANCELLED: "cancelled",
  FAILED: "failed",
  MANUAL_REVIEW: "manual_review"
};

const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

function requireConfirmation(body = {}) {
  if (body.confirmed !== true && body.confirm !== true) {
    const err = new Error("Explicit confirmation required (confirmed: true)");
    err.status = 400;
    throw err;
  }
}

/**
 * Alternate contacts inherit agent, language, and company from the main/source contact.
 */
async function loadMainContactInheritance(sourceThread = {}) {
  const axios = require("axios");
  const headers = {
    Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}`
  };

  let props = {};
  let companyId = sourceThread.hubspot_company_id || null;
  const mainContactId = sourceThread.hubspot_contact_id || null;

  if (mainContactId) {
    try {
      const contact = await axios.get(
        `https://api.hubapi.com/crm/v3/objects/contacts/${mainContactId}`,
        {
          params: {
            properties:
              "email_agente_assegnato_contatti,hs_language,country,company,associatedcompanyid"
          },
          headers,
          timeout: 30000
        }
      );
      props = contact.data?.properties || {};
      companyId = props.associatedcompanyid || companyId;
    } catch (err) {
      console.warn(
        "[replyActionService] Could not load main contact for inheritance:",
        err.message
      );
    }

    if (!companyId) {
      try {
        const assoc = await axios.get(
          `https://api.hubapi.com/crm/v3/objects/contacts/${mainContactId}/associations/companies`,
          { headers, timeout: 30000 }
        );
        companyId = assoc.data?.results?.[0]?.id || companyId;
      } catch (err) {
        console.warn(
          "[replyActionService] Could not load main contact company association:",
          err.message
        );
      }
    }
  }

  return {
    agent:
      cleanText(props.email_agente_assegnato_contatti) ||
      cleanText(sourceThread.assigned_agent) ||
      null,
    language:
      cleanText(props.hs_language) ||
      cleanText(sourceThread.language) ||
      null,
    companyId: companyId ? String(companyId) : null,
    companyName:
      cleanText(props.company) ||
      cleanText(sourceThread.company_name) ||
      "",
    country: cleanText(props.country) || ""
  };
}

async function associateContactToCompany(contactId, companyId) {
  if (!contactId || !companyId) {
    return false;
  }

  const axios = require("axios");
  const headers = {
    Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}`,
    "Content-Type": "application/json"
  };

  // HubSpot-defined contact → company association.
  await axios.put(
    `https://api.hubapi.com/crm/v4/objects/contacts/${contactId}/associations/companies/${companyId}`,
    [
      {
        associationCategory: "HUBSPOT_DEFINED",
        associationTypeId: 1
      }
    ],
    { headers, timeout: 30000 }
  );

  return true;
}

function cleanText(value) {
  return typeof value === "string" ? value.trim() : value ? String(value).trim() : "";
}

function extractMailboxEmail(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const match = value.trim().match(EMAIL_REGEX);
    return (match?.[0] || null)?.toLowerCase() || null;
  }
  return extractEmailAddress(value)?.toLowerCase() || null;
}

function parseJsonColumn(value) {
  if (value == null) return null;
  if (typeof value === "object") return value;
  try {
    return JSON.parse(value);
  } catch (_) {
    return null;
  }
}

async function insertReplyAction(row) {
  const [result] = await db.execute(
    `
    INSERT INTO avr_reply_actions
    (
      thread_id, message_id, action_type, status, scheduled_at, confirmed_at,
      completed_at, hubspot_contact_id, hubspot_company_id, outlook_reminder_id,
      outlook_graph_message_id, pageo_thread_id, pageo_message_id,
      hubspot_engagement_id, hubspot_sync_status, source_thread_id,
      extracted_json, error_message
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
    [
      row.thread_id,
      row.message_id || null,
      row.action_type,
      row.status || ACTION_STATUS.MANUAL_REVIEW,
      row.scheduled_at || null,
      row.confirmed_at || null,
      row.completed_at || null,
      row.hubspot_contact_id || null,
      row.hubspot_company_id || null,
      row.outlook_reminder_id || null,
      row.outlook_graph_message_id || null,
      row.pageo_thread_id || null,
      row.pageo_message_id || null,
      row.hubspot_engagement_id || null,
      row.hubspot_sync_status || null,
      row.source_thread_id || null,
      row.extracted_json ? JSON.stringify(row.extracted_json) : null,
      row.error_message || null
    ]
  );

  return result.insertId;
}

async function updateReplyAction(actionId, updates = {}) {
  const allowed = [
    "status",
    "scheduled_at",
    "confirmed_at",
    "completed_at",
    "hubspot_contact_id",
    "hubspot_company_id",
    "outlook_reminder_id",
    "outlook_graph_message_id",
    "pageo_thread_id",
    "pageo_message_id",
    "hubspot_engagement_id",
    "hubspot_sync_status",
    "extracted_json",
    "error_message"
  ];

  const sets = [];
  const params = [];
  for (const key of allowed) {
    if (updates[key] === undefined) continue;
    sets.push(`${key} = ?`);
    params.push(
      key === "extracted_json" && updates[key] && typeof updates[key] === "object"
        ? JSON.stringify(updates[key])
        : updates[key]
    );
  }

  if (!sets.length) return { updated: false };

  params.push(actionId);
  const [result] = await db.execute(
    `UPDATE avr_reply_actions SET ${sets.join(", ")}, updated_at = NOW() WHERE id = ?`,
    params
  );
  return { updated: result.affectedRows > 0 };
}

async function getReplyActionById(actionId) {
  const [rows] = await db.execute(
    `SELECT * FROM avr_reply_actions WHERE id = ? LIMIT 1`,
    [actionId]
  );
  if (!rows[0]) return null;
  return {
    ...rows[0],
    extracted_json: parseJsonColumn(rows[0].extracted_json)
  };
}

async function listThreadReplyActions(threadId) {
  const [rows] = await db.execute(
    `
    SELECT * FROM avr_reply_actions
    WHERE thread_id = ?
    ORDER BY id DESC
    LIMIT 50
    `,
    [threadId]
  );

  return rows.map((row) => ({
    ...row,
    extracted_json: parseJsonColumn(row.extracted_json)
  }));
}

async function cancelActiveFollowUpsForThread(threadId, reason = "cancelled") {
  await db.execute(
    `
    UPDATE avr_reply_actions
    SET status = ?,
        error_message = COALESCE(error_message, ?),
        updated_at = NOW()
    WHERE thread_id = ?
      AND action_type = ?
      AND status IN (?, ?)
    `,
    [
      ACTION_STATUS.CANCELLED,
      reason,
      threadId,
      REPLY_ACTIONS.SCHEDULE_FOLLOW_UP,
      ACTION_STATUS.SCHEDULED,
      ACTION_STATUS.CONFIRMED
    ]
  );
}

async function hasNotInterestedAction(threadId) {
  const [rows] = await db.execute(
    `
    SELECT id FROM avr_reply_actions
    WHERE thread_id = ?
      AND action_type = ?
      AND status = ?
    LIMIT 1
    `,
    [threadId, REPLY_ACTIONS.MARK_NOT_INTERESTED, ACTION_STATUS.COMPLETED]
  );
  return rows.length > 0;
}

async function getReplyReviewContext(threadId) {
  const thread = await emailThreadService.getThreadById(threadId);
  if (!thread) {
    const err = new Error("Thread not found");
    err.status = 404;
    throw err;
  }

  const resolution = emailThreadService.getThreadResolution(thread.status);
  const replyReview = await ensureThreadReplyClassification(threadId, {
    classifyIfMissing: true
  });
  const actions = await listThreadReplyActions(threadId);

  let availableActions = replyReview.available_actions || [];
  if (resolution?.blocks_reply_actions?.length) {
    const blocked = new Set(resolution.blocks_reply_actions);
    availableActions = availableActions.filter((action) => !blocked.has(action));
  }

  return {
    thread: {
      thread_id: thread.id,
      contact_email: thread.contact_email,
      company_name: thread.company_name,
      assigned_agent: thread.assigned_agent,
      language: thread.language,
      hubspot_contact_id: thread.hubspot_contact_id,
      hubspot_company_id: thread.hubspot_company_id,
      status: thread.status,
      resolution
    },
    reply_review: {
      ...replyReview,
      available_actions: availableActions,
      thread_resolution: resolution,
      resolved: Boolean(resolution)
    },
    actions
  };
}

async function scheduleFollowUp(threadId, body = {}) {
  requireConfirmation(body);
 
  

  const context = await getReplyReviewContext(threadId);
  const extracted = context.reply_review.extracted || {};
  const scheduledAtIso =
    body.scheduled_at ||
    extracted.follow_up_datetime ||
    null;

  if (!scheduledAtIso) {
    const err = new Error(
      "No reliable follow-up datetime available. Provide scheduled_at or wait for a reply with a clear date."
    );
    err.status = 400;
    throw err;
  }

  const scheduledAt = new Date(scheduledAtIso);
  if (Number.isNaN(scheduledAt.getTime())) {
    const err = new Error("Invalid scheduled_at datetime");
    err.status = 400;
    throw err;
  }

  if (scheduledAt.getTime() <= Date.now()) {
    const err = new Error("scheduled_at must be in the future");
    err.status = 400;
    throw err;
  }

  if (await hasNotInterestedAction(threadId)) {
    const err = new Error("Contact marked not interested; follow-ups are stopped");
    err.status = 400;
    throw err;
  }

  await cancelActiveFollowUpsForThread(threadId, "superseded_by_new_schedule");
  await emailThreadService.updateThreadStatus(
  threadId,
  emailThreadService.THREAD_STATUS.FOLLOW_UP_SCHEDULED,
  {
    nextAction: `Follow-up scheduled for ${scheduledAt.toISOString()}`
  }
);
  const actionId = await insertReplyAction({
    thread_id: threadId,
    message_id: context.reply_review.message_id || null,
    action_type: REPLY_ACTIONS.SCHEDULE_FOLLOW_UP,
    status: ACTION_STATUS.SCHEDULED,
    scheduled_at: scheduledAt.toISOString().slice(0, 19).replace("T", " "),
    confirmed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    hubspot_contact_id: context.thread.hubspot_contact_id,
    hubspot_company_id: context.thread.hubspot_company_id,
    pageo_thread_id: threadId,
    extracted_json: {
      ...extracted,
      contact_email: context.thread.contact_email,
      company_name: context.thread.company_name,
      assigned_agent: context.thread.assigned_agent,
      scheduled_at_override: body.scheduled_at || null
    }
  });

  return {
    success: true,
    action_id: actionId,
    status: ACTION_STATUS.SCHEDULED,
    scheduled_at: scheduledAt.toISOString(),
    thread: context.thread,
    extracted,
    note: "Email will be generated and sent only when the scheduled time arrives."
  };
}

async function createAgentReminder(threadId, body = {}) {
  requireConfirmation(body);

  const context = await getReplyReviewContext(threadId);
  const thread = context.thread;
  const mailbox = extractMailboxEmail(thread.assigned_agent);

  if (!mailbox) {
    const err = new Error("Thread has no assigned agent mailbox for Outlook reminder");
    err.status = 400;
    throw err;
  }

  const meeting = context.reply_review.extracted?.meeting || {};
  const start =
    body.reminder_at ||
    meeting.proposed_datetime ||
    new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  const subject =
    body.subject ||
    `Arrange meeting: ${thread.contact_email || "contact"} (${thread.company_name || "company"})`;

  const bodyHtml = `
    <p><strong>PAGEO agent reminder</strong></p>
    <p>Please manually arrange a meeting with this contact. Do not assume the proposed time is confirmed.</p>
    <ul>
      <li><strong>Contact:</strong> ${thread.contact_email || "—"}</li>
      <li><strong>Company:</strong> ${thread.company_name || "—"}</li>
      <li><strong>Assigned agent:</strong> ${thread.assigned_agent || "—"}</li>
      <li><strong>Proposed datetime:</strong> ${meeting.proposed_datetime || meeting.proposed_datetime_raw || "not provided"}</li>
      <li><strong>Reply context:</strong> ${context.reply_review.extracted?.reply_context || "—"}</li>
    </ul>
    <p>${meeting.notes || ""}</p>
  `;

  let outlookReminder;
  try {
    outlookReminder = await createAgentReminderEvent({
      sender: mailbox,
      subject,
      bodyHtml,
      startDateTime: start
    });
  } catch (err) {
    const actionId = await insertReplyAction({
      thread_id: threadId,
      message_id: context.reply_review.message_id || null,
      action_type: REPLY_ACTIONS.CREATE_AGENT_REMINDER,
      status: ACTION_STATUS.FAILED,
      confirmed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      hubspot_contact_id: thread.hubspot_contact_id,
      hubspot_company_id: thread.hubspot_company_id,
      extracted_json: context.reply_review.extracted,
      error_message: err.message
    });
    return {
      success: false,
      action_id: actionId,
      status: ACTION_STATUS.FAILED,
      error: err.message
    };
  }

  const actionId = await insertReplyAction({
    thread_id: threadId,
    message_id: context.reply_review.message_id || null,
    action_type: REPLY_ACTIONS.CREATE_AGENT_REMINDER,
    status: ACTION_STATUS.COMPLETED,
    confirmed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    completed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    hubspot_contact_id: thread.hubspot_contact_id,
    hubspot_company_id: thread.hubspot_company_id,
    outlook_reminder_id: outlookReminder.id,
    pageo_thread_id: threadId,
    extracted_json: {
      ...context.reply_review.extracted,
      reminder_web_link: outlookReminder.webLink || null,
      reminder_subject: outlookReminder.subject
    }
  });

  return {
    success: true,
    action_id: actionId,
    status: ACTION_STATUS.COMPLETED,
    reminder: outlookReminder,
    note: "Outlook reminder created for the assigned agent only. No meeting invitation was sent to the contact."
  };
}

async function markNotInterested(threadId, body = {}) {
  requireConfirmation(body);

  const context = await getReplyReviewContext(threadId);
  const thread = context.thread;

  await cancelActiveFollowUpsForThread(threadId, "contact_marked_not_interested");
  await emailThreadService.updateThreadStatus(
  threadId,
  emailThreadService.THREAD_STATUS.NOT_INTERESTED,
  "Contact marked as not interested — no further follow-up required"
);
  let hubspotResult = null;
  let hubspotSyncStatus = null;
  let errorMessage = null;

  if (thread.hubspot_contact_id) {
    try {
      hubspotResult = await markContactNotInterested(thread.hubspot_contact_id);
      hubspotSyncStatus = "synced";
    } catch (err) {
      hubspotSyncStatus = "failed";
      errorMessage = err.message;
    }
  }

  const actionId = await insertReplyAction({
    thread_id: threadId,
    message_id: context.reply_review.message_id || null,
    action_type: REPLY_ACTIONS.MARK_NOT_INTERESTED,
    status: ACTION_STATUS.COMPLETED,
    confirmed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    completed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    hubspot_contact_id: thread.hubspot_contact_id,
    hubspot_company_id: thread.hubspot_company_id,
    pageo_thread_id: threadId,
    hubspot_sync_status: hubspotSyncStatus,
    extracted_json: context.reply_review.extracted,
    error_message: errorMessage
  });

  return {
    success: true,
    action_id: actionId,
    status: ACTION_STATUS.COMPLETED,
    hubspot: hubspotResult,
    hubspot_sync_status: hubspotSyncStatus,
    note: "Automated follow-ups stopped. Conversation history preserved. No outreach email was sent."
  };
}

async function previewAlternateContact(threadId) {
  const context = await getReplyReviewContext(threadId);
  const extracted = context.reply_review.extracted || {};
  const alternateContactsRaw = normalizeAlternateContacts({
    alternate_contact: extracted.alternate_contact,
    alternate_contacts: extracted.alternate_contacts,
    cc_alternate_contact: extracted.cc_alternate_contact,
    cc_alternate_contacts: extracted.cc_alternate_contacts
  });
  let alternateContacts = alternateContactsRaw;
  try {
    const latest = await getLatestIncomingClassification(threadId);
    const latestIncoming = latest?.message || null;
    let replyText = "";
    if (latestIncoming) {
      let raw = latestIncoming.raw_json;
      if (typeof raw === "string") {
        try {
          raw = JSON.parse(raw);
        } catch (_) {
          raw = {};
        }
      }
      // Body first so To/CC follow mention order, not AI reply_context.
      replyText = [
        raw?.body?.content || "",
        raw?.bodyPreview || "",
        latestIncoming.subject || "",
        extracted.reply_context || ""
      ]
        .filter(Boolean)
        .join("\n");
    }
    alternateContacts = augmentAlternateContactsFromText(
      alternateContactsRaw,
      replyText,
      [
        context.thread.contact_email,
        ...(String(context.thread.assigned_agent || "").match(
          /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
        ) || [])
      ]
    );
  } catch (err) {
    console.warn(
      "[replyActionService] previewAlternateContact email augment failed:",
      err.message
    );
  }

  const withEmail = alternateContacts.filter((c) => c?.email);
  const alternate = pickPrimaryAlternateContact(withEmail);
  const ccAlternates = withEmail.filter(
    (c) =>
      String(c.email).trim().toLowerCase() !==
      String(alternate.email || "").trim().toLowerCase()
  );
  const ccAlternate = pickCcAlternateContact(withEmail, alternate.email);

  const originalEmail = String(context.thread.contact_email || "")
    .trim()
    .toLowerCase();
  const ccEmails = [];
  const seenCc = new Set(
    [String(alternate.email || "").trim().toLowerCase()].filter(Boolean)
  );
  if (originalEmail && !seenCc.has(originalEmail)) {
    ccEmails.push({
      email: context.thread.contact_email,
      name: "",
      role: "original_contact"
    });
    seenCc.add(originalEmail);
  }
  for (const person of ccAlternates) {
    const email = String(person.email || "")
      .trim()
      .toLowerCase();
    if (!email || seenCc.has(email)) continue;
    ccEmails.push({
      email: person.email,
      name: person.name || "",
      role: "alternate_contact"
    });
    seenCc.add(email);
  }

  const alreadyResolved =
    context.thread.status ===
    emailThreadService.THREAD_STATUS.ALTERNATE_CONTACT_RESOLVED;

  let existingHubSpot = null;
  if (alternate.email) {
    existingHubSpot = await findContactByEmail(alternate.email);
  }

  return {
    success: true,
    requires_confirmation: !alreadyResolved,
    already_resolved: alreadyResolved,
    thread: context.thread,
    // Prefer these for UI: To + all CC + everyone to create in HubSpot.
    to_contact: alternate,
    cc_contacts: ccAlternates,
    cc_emails: ccEmails,
    contacts_to_create: withEmail,
    // Legacy fields (singular CC only shows the 2nd person — use arrays above).
    alternate_contact: alternate,
    alternate_contacts: withEmail,
    cc_alternate_contact: ccAlternate,
    cc_alternate_contacts: ccAlternates,
    reply_context: extracted.reply_context || "",
    existing_hubspot_contact: existingHubSpot
      ? {
          id: existingHubSpot.id,
          email: existingHubSpot.properties?.email || alternate.email,
          firstname: existingHubSpot.properties?.firstname || null,
          lastname: existingHubSpot.properties?.lastname || null,
          jobtitle: existingHubSpot.properties?.jobtitle || null
        }
      : null,
    note: alreadyResolved
      ? "This thread is already ALTERNATE_CONTACT_RESOLVED and is excluded from Received Emails. Do not create the alternate contact again."
      : `Confirm to create ${withEmail.length} HubSpot contact(s). To: ${
          alternate.email || "—"
        }. CC: ${
          ccEmails.map((c) => c.email).join(", ") || "none"
        }. Email will not be sent until a later confirmation.`
  };
}

function splitName(fullName = "") {
  const parts = String(fullName || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!parts.length) return { firstname: "", lastname: "" };
  if (parts.length === 1) return { firstname: parts[0], lastname: "" };
  return {
    firstname: parts[0],
    lastname: parts.slice(1).join(" ")
  };
}

async function confirmAlternateContact(threadId, body = {}) {
  requireConfirmation(body);

  const context = await getReplyReviewContext(threadId);
  const sourceThread = context.thread;

  if (
    sourceThread.status ===
    emailThreadService.THREAD_STATUS.ALTERNATE_CONTACT_RESOLVED
  ) {
    return {
      success: true,
      already_resolved: true,
      stage: "already_resolved",
      source_thread: {
        thread_id: sourceThread.thread_id,
        status: sourceThread.status,
        resolution: sourceThread.resolution
      },
      note: "Original thread is already ALTERNATE_CONTACT_RESOLVED and excluded from Received Emails. No duplicate HubSpot create was performed."
    };
  }

  const extracted = context.reply_review.extracted || {};

  const classifiedContacts = normalizeAlternateContacts({
    alternate_contact: extracted.alternate_contact,
    alternate_contacts: extracted.alternate_contacts,
    cc_alternate_contact: extracted.cc_alternate_contact,
    cc_alternate_contacts: extracted.cc_alternate_contacts
  });

  // Merge body + classified for enrichment only. Reply-body mention order decides To/CC.
  const bodyContacts = [];
  if (body.alternate_contact) bodyContacts.push(body.alternate_contact);
  if (Array.isArray(body.alternate_contacts)) {
    bodyContacts.push(...body.alternate_contacts);
  }
  if (body.cc_alternate_contact) bodyContacts.push(body.cc_alternate_contact);
  if (Array.isArray(body.cc_alternate_contacts)) {
    bodyContacts.push(...body.cc_alternate_contacts);
  }

  let alternateContacts = normalizeAlternateContacts({
    alternate_contact: body.alternate_contact || extracted.alternate_contact,
    alternate_contacts: [...bodyContacts, ...classifiedContacts]
  });

  let replyText = "";
  try {
    const latest = await getLatestIncomingClassification(threadId);
    const latestIncoming = latest?.message || null;
    if (latestIncoming) {
      let raw = latestIncoming.raw_json;
      if (typeof raw === "string") {
        try {
          raw = JSON.parse(raw);
        } catch (_) {
          raw = {};
        }
      }
      // Body first so first mentioned alternate becomes To.
      replyText = [
        raw?.body?.content || "",
        raw?.bodyPreview || "",
        latestIncoming.subject || "",
        extracted.reply_context || ""
      ]
        .filter(Boolean)
        .join("\n");
    }
  } catch (err) {
    console.warn(
      "[replyActionService] Could not load reply text for alternate emails:",
      err.message
    );
  }

  alternateContacts = augmentAlternateContactsFromText(
    alternateContacts,
    replyText,
    [
      sourceThread.contact_email,
      ...(String(sourceThread.assigned_agent || "").match(
        /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi
      ) || [])
    ]
  );

  const orderedContacts = alternateContacts.filter((c) => c?.email);
  const alternate = pickPrimaryAlternateContact(orderedContacts);
  const ccAlternates = orderedContacts.filter(
    (c) =>
      String(c.email).trim().toLowerCase() !==
      String(alternate.email || "").trim().toLowerCase()
  );
  const ccAlternate =
    (body.cc_alternate_contact
      ? normalizeAlternateContact(body.cc_alternate_contact)
      : null) ||
    pickCcAlternateContact(orderedContacts, alternate.email);

  if (!alternate.email) {
    const err = new Error("Alternate contact email is required");
    err.status = 400;
    throw err;
  }

  let contactId = null;
  let created = false;
  let enrichmentError = null;
  let generation = null;
  let generationError = null;
  const mainInheritance = await loadMainContactInheritance(sourceThread);
  let assignedAgent = mainInheritance.agent;
  let language = mainInheritance.language;
  let companyId = mainInheritance.companyId;
  const createdHubSpotContacts = [];

  async function ensureAlternateHubSpotContact(person) {
    const existing = await findContactByEmail(person.email);
    let personContactId = existing?.id || null;
    let personCreated = false;
    let personEnrichmentError = null;

    assignedAgent = mainInheritance.agent || assignedAgent;
    language = mainInheritance.language || language;
    companyId = mainInheritance.companyId || companyId;

    if (!personContactId) {
      const { firstname, lastname } = splitName(person.name);
      const rawData = {
        contact: {
          email: person.email,
          firstname,
          lastname,
          full_name: person.name || "",
          jobtitle: person.job_title || "",
          company:
            mainInheritance.companyName ||
            person.company ||
            sourceThread.company_name ||
            "",
          country:
            mainInheritance.country ||
            body.country ||
            existing?.properties?.country ||
            "",
          hs_language: language || "",
          email_agente_assegnato_contatti: assignedAgent || "",
          hs_object_source_detail_1: "email",
          source_contact_id: sourceThread.hubspot_contact_id,
          source_thread_id: sourceThread.thread_id
        },
        company: {
          name:
            mainInheritance.companyName ||
            person.company ||
            sourceThread.company_name ||
            "",
          country: mainInheritance.country || body.country || ""
        }
      };

      let enriched;
      try {
        enriched = await processLeadPipeline(rawData, null);
      } catch (err) {
        personEnrichmentError = err.message;
        enriched = {
          contact: {
            ...rawData.contact,
            enrichment_score: 0
          },
          company: rawData.company,
          scoring: { lead_score: 0, hs_lead_status: "OPEN" },
          classification: {},
          outreach: {}
        };
      }

      enriched.contact = enriched.contact || {};
      enriched.outreach = enriched.outreach || {};
      enriched.company = enriched.company || {};
      if (assignedAgent) {
        enriched.contact.email_agente_assegnato_contatti = assignedAgent;
        enriched.outreach.email_agente_assegnato_contatti = assignedAgent;
      }
      if (language) {
        enriched.contact.hs_language = language;
      }
      if (mainInheritance.companyName) {
        enriched.contact.company = mainInheritance.companyName;
        enriched.company.name = mainInheritance.companyName;
      }

      const forcePropertiesOnCreate = {};
      if (assignedAgent) {
        forcePropertiesOnCreate.email_agente_assegnato_contatti = assignedAgent;
      }
      if (language) {
        forcePropertiesOnCreate.hs_language = language;
      }
      if (mainInheritance.companyName) {
        forcePropertiesOnCreate.company = mainInheritance.companyName;
      }

      personContactId = await writeToHubSpot(enriched, "email", null, {
        forceAgentUpdate: true,
        forcePropertiesOnCreate
      });
      personCreated = true;
    }

    if (personContactId && companyId) {
      try {
        await associateContactToCompany(personContactId, companyId);
      } catch (assocErr) {
        console.warn(
          `[replyActionService] Failed to associate alternate ${personContactId} to company ${companyId}:`,
          assocErr.message
        );
      }
    }

    return {
      email: person.email,
      name: person.name || "",
      id: personContactId,
      created: personCreated,
      enrichment_error: personEnrichmentError
    };
  }

  try {
    // Create/keep HubSpot contacts for every suggested alternate.
    for (const person of orderedContacts) {
      try {
        const result = await ensureAlternateHubSpotContact(person);
        createdHubSpotContacts.push(result);
        if (
          String(person.email).trim().toLowerCase() ===
          String(alternate.email).trim().toLowerCase()
        ) {
          contactId = result.id;
          created = result.created;
          enrichmentError = result.enrichment_error;
        }
      } catch (err) {
        // Primary alternate must succeed; others are best-effort.
        if (
          String(person.email).trim().toLowerCase() ===
          String(alternate.email).trim().toLowerCase()
        ) {
          throw err;
        }
        console.warn(
          `[replyActionService] Failed to create HubSpot contact for ${person.email}:`,
          err.message
        );
        createdHubSpotContacts.push({
          email: person.email,
          name: person.name || "",
          id: null,
          created: false,
          error: err.message
        });
      }
    }
  } catch (err) {
    const actionId = await insertReplyAction({
      thread_id: threadId,
      message_id: context.reply_review.message_id || null,
      action_type: REPLY_ACTIONS.REVIEW_ALTERNATE_CONTACT,
      status: ACTION_STATUS.FAILED,
      confirmed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      source_thread_id: threadId,
      extracted_json: {
        alternate_contact: alternate,
        alternate_contacts: orderedContacts,
        created_hubspot_contacts: createdHubSpotContacts
      },
      error_message: err.message
    });

    return {
      success: false,
      action_id: actionId,
      status: ACTION_STATUS.FAILED,
      error: err.message,
      stage: "hubspot_contact",
      created_hubspot_contacts: createdHubSpotContacts
    };
  }

  // Mark the original referring contact as having left the company.
  let sourceContactUpdate = null;
  let sourceContactUpdateError = null;
  let sourceContactId = sourceThread.hubspot_contact_id || null;
  if (!sourceContactId && sourceThread.contact_email) {
    try {
      const sourceExisting = await findContactByEmail(sourceThread.contact_email);
      sourceContactId = sourceExisting?.id || null;
    } catch (err) {
      console.warn(
        "[replyActionService] Could not resolve original contact by email:",
        err.message
      );
    }
  }
  const alternateContactIds = new Set(
    createdHubSpotContacts
      .map((c) => (c.id != null ? String(c.id) : null))
      .filter(Boolean)
  );
  if (
    sourceContactId &&
    !alternateContactIds.has(String(sourceContactId))
  ) {
    try {
      sourceContactUpdate = await markContactLeftCompany(sourceContactId);
    } catch (err) {
      sourceContactUpdateError = err.message;
      console.warn(
        `[replyActionService] Failed to mark original contact ${sourceContactId} LEFT_COMPANY:`,
        err.message
      );
    }
  }

  // To = first alternate; CC = all other alternates + original contact.
  const ccEmails = [];
  const seenCc = new Set([
    String(alternate.email || "").trim().toLowerCase()
  ]);
  const originalEmail = String(sourceThread.contact_email || "")
    .trim()
    .toLowerCase();
  if (originalEmail && !seenCc.has(originalEmail)) {
    ccEmails.push({
      email: sourceThread.contact_email,
      name: ""
    });
    seenCc.add(originalEmail);
  }
  for (const person of ccAlternates) {
    const email = String(person.email || "").trim().toLowerCase();
    if (!email || seenCc.has(email)) continue;
    ccEmails.push({
      email: person.email,
      name: person.name || ""
    });
    seenCc.add(email);
  }

  // Stage 1 complete: contacts exist. Generate first-outreach draft (no send).
  try {
    generation = await sendQuoteViaGraph({
      email: alternate.email,
      sender: assignedAgent || sourceThread.assigned_agent,
      language: language || sourceThread.language || null,
      ccEmails
    });
  } catch (err) {
    generationError = err.message;
  }

  const actionStatus = generation
    ? ACTION_STATUS.CONFIRMED
    : ACTION_STATUS.FAILED;

  // Close original thread for Received Emails so alternate handoff is not re-run.
  let sourceThreadStatusUpdate = null;
  let sourceThreadStatusError = null;
  try {
    sourceThreadStatusUpdate = await emailThreadService.updateThreadStatus(
      threadId,
      emailThreadService.THREAD_STATUS.ALTERNATE_CONTACT_RESOLVED,
      {
        nextAction:
          "Alternate contact created — follow up on the new alternate-contact thread"
      }
    );

    
  } catch (err) {
    sourceThreadStatusError = err.message;
    console.warn(
      `[replyActionService] Failed to mark thread ${threadId} ALTERNATE_CONTACT_RESOLVED:`,
      err.message
    );
  }

  const actionId = await insertReplyAction({
    thread_id: generation?.threadId || threadId,
    message_id: context.reply_review.message_id || null,
    action_type: REPLY_ACTIONS.REVIEW_ALTERNATE_CONTACT,
    status: actionStatus,
    confirmed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
    completed_at: generation
      ? new Date().toISOString().slice(0, 19).replace("T", " ")
      : null,
    hubspot_contact_id: contactId,
    hubspot_company_id: companyId,
    outlook_graph_message_id: generation?.graphMessageId || null,
    pageo_thread_id: generation?.threadId || null,
    pageo_message_id: generation?.messageId || null,
    hubspot_engagement_id: generation?.hubspotEngagementId || null,
    hubspot_sync_status: contactId ? "synced" : "failed",
    source_thread_id: threadId,
    extracted_json: {
      alternate_contact: alternate,
      alternate_contacts: orderedContacts,
      cc_alternate_contact: ccAlternate,
      cc_alternate_contacts: ccAlternates,
      cc_emails: ccEmails,
      created_hubspot_contact: created,
      created_hubspot_contacts: createdHubSpotContacts,
      enrichment_error: enrichmentError,
      source_contact_email: sourceThread.contact_email,
      source_hubspot_contact_id: sourceContactId,
      source_contact_left_company: sourceContactUpdate?.properties || null,
      source_contact_update_error: sourceContactUpdateError,
      source_thread_status:
        sourceThreadStatusUpdate?.status ||
        emailThreadService.THREAD_STATUS.ALTERNATE_CONTACT_RESOLVED,
      source_thread_resolution: sourceThreadStatusUpdate?.resolution || null,
      source_thread_status_error: sourceThreadStatusError
    },
    error_message: generationError
  });

  return {
    success: Boolean(generation) || Boolean(contactId),
    action_id: actionId,
    status: actionStatus,
    stage: generation
      ? "draft_ready_for_review"
      : "contact_created_draft_failed",
    hubspot_contact: {
      id: contactId,
      email: alternate.email,
      created,
      company_id: companyId,
      assigned_agent: assignedAgent,
      language
    },
    created_hubspot_contacts: createdHubSpotContacts,
    alternate_contacts: orderedContacts,
    cc_alternate_contact: ccAlternate,
    cc_alternate_contacts: ccAlternates,
    cc_emails: ccEmails,
    source_contact: {
      id: sourceContactId,
      left_company: Boolean(sourceContactUpdate),
      properties: sourceContactUpdate?.properties || null,
      error: sourceContactUpdateError
    },
    source_thread: {
      thread_id: threadId,
      previous_status: sourceThread.status,
      status:
        sourceThreadStatusUpdate?.status ||
        emailThreadService.THREAD_STATUS.ALTERNATE_CONTACT_RESOLVED,
      resolution:
        sourceThreadStatusUpdate?.resolution ||
        emailThreadService.getThreadResolution(
          emailThreadService.THREAD_STATUS.ALTERNATE_CONTACT_RESOLVED
        ),
      excluded_from_pending_replies: true,
      updated: Boolean(sourceThreadStatusUpdate?.updated),
      error: sourceThreadStatusError
    },
    generation: generation || null,
    generation_error: generationError,
    enrichment_error: enrichmentError,
    confirmation_points: {
      contact_confirmed: true,
      email_send_requires_existing_send_endpoint: true,
      send_endpoint: generation?.threadId
        ? `POST /api/email/thread/${generation.threadId}/send`
        : null
    },
    note: generation
      ? `HubSpot contacts created/kept for all suggested alternates (${createdHubSpotContacts.length}). Draft To: ${alternate.email}; CC: ${
          ccEmails.map((c) => c.email).filter(Boolean).join(", ") || "none"
        }. Original thread set to ALTERNATE_CONTACT_RESOLVED (removed from Received Emails). Original contact marked LEFT_COMPANY. Review/edit then send via the existing send endpoint. Email was NOT sent automatically.`
      : "HubSpot contacts were created/kept and original thread marked ALTERNATE_CONTACT_RESOLVED, but email generation failed. No email was sent."
  };
}

/**
 * Process due scheduled follow-ups: generate + send via existing flows.
 * Never resends when Outlook already succeeded but HubSpot sync failed.
 */
async function processDueFollowUps({ limit = 10 } = {}) {
  const [rows] = await db.execute(
    `
    SELECT *
    FROM avr_reply_actions
    WHERE action_type = ?
      AND status = ?
      AND scheduled_at IS NOT NULL
      AND scheduled_at <= UTC_TIMESTAMP()
    ORDER BY scheduled_at ASC
    LIMIT ${Math.min(Math.max(Number(limit) || 10, 1), 50)}
    `,
    [REPLY_ACTIONS.SCHEDULE_FOLLOW_UP, ACTION_STATUS.SCHEDULED]
  );

  const results = [];

  for (const row of rows) {
    const action = {
      ...row,
      extracted_json: parseJsonColumn(row.extracted_json)
    };

    if (await hasNotInterestedAction(action.thread_id)) {
      await updateReplyAction(action.id, {
        status: ACTION_STATUS.CANCELLED,
        error_message: "cancelled_not_interested"
      });
      results.push({ action_id: action.id, status: ACTION_STATUS.CANCELLED });
      continue;
    }

    // Claim the row so concurrent workers do not double-send.
    const [claim] = await db.execute(
      `
      UPDATE avr_reply_actions
      SET status = ?, updated_at = NOW()
      WHERE id = ? AND status = ?
      `,
      [ACTION_STATUS.CONFIRMED, action.id, ACTION_STATUS.SCHEDULED]
    );

    if (!claim.affectedRows) {
      results.push({ action_id: action.id, status: "skipped_race" });
      continue;
    }

    const thread = await emailThreadService.getThreadById(action.thread_id);
    if (!thread) {
      await updateReplyAction(action.id, {
        status: ACTION_STATUS.FAILED,
        error_message: "thread_not_found"
      });
      results.push({ action_id: action.id, status: ACTION_STATUS.FAILED });
      continue;
    }

    let generation = null;
    try {
      const parentMessage = await emailThreadService.getReplyParentMessage(
        thread.id
      );
      generation = await sendQuoteViaGraph({
        email: thread.contact_email,
        sender: thread.assigned_agent,
        threadId: thread.id,
        messageId: parentMessage?.graph_message_id,
        internetMessageId: parentMessage?.internet_message_id,
        language: thread.language || null
      });
    } catch (err) {
      await updateReplyAction(action.id, {
        status: ACTION_STATUS.FAILED,
        error_message: `generation_failed: ${err.message}`
      });
      results.push({
        action_id: action.id,
        status: ACTION_STATUS.FAILED,
        stage: "generation",
        error: err.message
      });
      continue;
    }

    let sendResult = null;
    try {
      sendResult = await sendThreadDraft(thread.id, {
        expectedGraphMessageId: generation.graphMessageId || null
      });
    } catch (err) {
      await updateReplyAction(action.id, {
        status: ACTION_STATUS.FAILED,
        outlook_graph_message_id: generation.graphMessageId || null,
        pageo_thread_id: thread.id,
        pageo_message_id: generation.messageId || null,
        error_message: `send_failed: ${err.message}`
      });
      results.push({
        action_id: action.id,
        status: ACTION_STATUS.FAILED,
        stage: "send",
        error: err.message,
        note: "Draft preserved; will not auto-resend as a duplicate without operator review."
      });
      continue;
    }

    const hubspotEngagementId =
      sendResult?.hubspot_engagement_id ||
      sendResult?.hubspotEngagementId ||
      generation.hubspotEngagementId ||
      null;

    await updateReplyAction(action.id, {
      status: ACTION_STATUS.COMPLETED,
      completed_at: new Date().toISOString().slice(0, 19).replace("T", " "),
      outlook_graph_message_id:
        sendResult?.graph_message_id ||
        sendResult?.graphMessageId ||
        generation.graphMessageId ||
        null,
      pageo_thread_id: thread.id,
      pageo_message_id: generation.messageId || null,
      hubspot_engagement_id: hubspotEngagementId,
      hubspot_sync_status: hubspotEngagementId ? "synced" : "failed",
      error_message: hubspotEngagementId
        ? null
        : "outlook_sent_hubspot_recording_missing"
    });

    results.push({
      action_id: action.id,
      status: ACTION_STATUS.COMPLETED,
      graphMessageId: sendResult?.graphMessageId || null,
      hubspot_engagement_id: hubspotEngagementId
    });
  }

  return {
    processed: results.length,
    results
  };
}

module.exports = {
  ACTION_STATUS,
  getReplyReviewContext,
  listThreadReplyActions,
  scheduleFollowUp,
  createAgentReminder,
  markNotInterested,
  previewAlternateContact,
  confirmAlternateContact,
  processDueFollowUps,
  hasNotInterestedAction,
  cancelActiveFollowUpsForThread
};
