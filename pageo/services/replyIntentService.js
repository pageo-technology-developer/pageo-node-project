/**
 * Reply intent classification for PAGEO Reply Review.
 * Separate from conversation memory (MEMORY_PROMPT) and draft-generation prompts.
 *
 * Supports multi-label classification so combined asks (e.g. technical + pricing)
 * are not collapsed into a single forced intent.
 */

const db = require("../../config/database");
const {
  htmlToText,
  stripQuotedHistoryAndSignature,
  formatCurrentMessage
} = require("./conversationMemoryService");

const { REPLY_INTENTS, normalizeIntent, normalizeIntents } = require("./replyIntents");

const REPLY_ACTIONS = {
  SCHEDULE_FOLLOW_UP: "schedule_follow_up",
  REVIEW_ALTERNATE_CONTACT: "review_alternate_contact",
  CREATE_AGENT_REMINDER: "create_agent_reminder",
  MARK_NOT_INTERESTED: "mark_not_interested",
  CREATE_DRAFT: "create_draft"
};

/** Prefer actionable content intents when choosing a backward-compatible primary. */
const PRIMARY_INTENT_PRIORITY = [
  REPLY_INTENTS.NOT_INTERESTED,
  REPLY_INTENTS.PRICING_REQUEST,
  REPLY_INTENTS.PRODUCT_TECHNICAL_QUERY,
  REPLY_INTENTS.MEETING_REQUEST,
  REPLY_INTENTS.ALTERNATE_CONTACT,
  REPLY_INTENTS.FOLLOW_UP,
  REPLY_INTENTS.MANUAL_REVIEW
];

const INTENT_PROMPT = `You classify the customer's latest email reply for PAGEO sales follow-up.
Use MULTI-LABEL classification: a reply may contain more than one intent at once.
Return JSON only with exactly these fields:
{
  "intents":["follow_up|alternate_contact|meeting_request|not_interested|product_technical_query|pricing_request|manual_review"],
  "intent":"follow_up|alternate_contact|meeting_request|not_interested|product_technical_query|pricing_request|manual_review",
  "confidence":0.0,
  "intent_scores":{"product_technical_query":0.0,"pricing_request":0.0},
  "follow_up_datetime":null,
  "follow_up_datetime_reliable":false,
  "follow_up_datetime_raw":"",
  "alternate_contact":{"name":"","email":"","job_title":"","company":"","notes":""},
  "alternate_contacts":[{"name":"","email":"","job_title":"","company":"","notes":""}],
  "meeting":{"proposed_datetime":null,"proposed_datetime_raw":"","notes":""},
  "reply_context":"",
  "reasoning":""
}

Rules:
- intents MUST list EVERY applicable label. Do NOT force a single classification when the customer asks for multiple things.
- Example: product specifications + price quote → intents must include both "product_technical_query" and "pricing_request".
- intent is the single primary label for backward compatibility (highest-priority / highest-confidence among intents).
- follow_up: customer asks to be contacted later / gives a future availability date.
- Only set follow_up_datetime_reliable=true when a concrete future date (or clear month/week) can be resolved to an ISO datetime.
- If they say "next month" without a day, prefer the first business day of next month and set reliable=true only if that interpretation is unambiguous.
- If no reliable future datetime can be determined, set follow_up_datetime_reliable=false and follow_up_datetime=null.
- alternate_contact: reply names a different person/email to contact instead.
- When MORE THAN ONE alternate person is named, put ALL of them in alternate_contacts in mention order.
  - alternate_contact must be the FIRST person (primary handoff).
  - Every other named person/email must also appear in alternate_contacts (do not stop at 1 or 2).
  - Never leave alternate_contacts empty when multiple emails/names are clearly present in the reply.
  - Do not invent emails; only extract emails explicitly written in the reply.
- meeting_request: customer wants a call/meeting (proposed time optional).
- not_interested: clear rejection / stop contacting / no longer relevant.
- product_technical_query: product, datasheet, capability, or technical question.
- pricing_request: asks for price, quote, quotation, commercial terms, or cost.
- manual_review: unclear or low-confidence ONLY when no other label fits. Do not use manual_review merely because multiple intents apply.
- Never invent emails, names, dates, product specs, or pricing.
- reply_context: 1-2 short sentences of the relevant customer ask(s).
- confidence is overall 0 to 1. intent_scores may include per-label scores for each entry in intents.`;

function cleanString(value, max = 2000) {
  if (typeof value !== "string") return "";
  return value.replace(/\s+/g, " ").trim().slice(0, max);
}

function parseIsoOrNull(value) {
  if (!value || typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const date = new Date(trimmed);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function normalizeAlternateContact(raw = {}) {
  const email = cleanString(raw.email || raw.Email || "", 320).toLowerCase();
  const looksLikeEmail = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email);
  return {
    name: cleanString(raw.name || raw.full_name || "", 255),
    email: looksLikeEmail ? email : "",
    job_title: cleanString(raw.job_title || raw.jobtitle || "", 255),
    company: cleanString(raw.company || "", 255),
    notes: cleanString(raw.notes || "", 1000)
  };
}

function alternateContactKey(contact = {}) {
  if (contact.email) return `email:${contact.email}`;
  if (contact.name) return `name:${contact.name.toLowerCase()}`;
  return "";
}

/**
 * Multi-alternate support: first contact is HubSpot primary; later contacts kept for CC.
 */
function normalizeAlternateContacts(result = {}) {
  const fromArray = Array.isArray(result.alternate_contacts)
    ? result.alternate_contacts.map((item) => normalizeAlternateContact(item || {}))
    : [];
  const fromSingle = result.alternate_contact
    ? [normalizeAlternateContact(result.alternate_contact)]
    : [];
  const fromCcSingle = result.cc_alternate_contact
    ? [normalizeAlternateContact(result.cc_alternate_contact)]
    : [];
  const fromCcArray = Array.isArray(result.cc_alternate_contacts)
    ? result.cc_alternate_contacts.map((item) => normalizeAlternateContact(item || {}))
    : [];

  const merged = [];
  const seen = new Set();

  const add = (contact) => {
    if (!contact || (!contact.email && !contact.name)) return;
    const key = alternateContactKey(contact);
    if (!key || seen.has(key)) return;
    seen.add(key);
    merged.push(contact);
  };

  // Prefer explicit multi-list order, then singles / CC lists.
  if (fromArray.some((c) => c.email || c.name)) {
    fromArray.forEach(add);
    fromSingle.forEach(add);
  } else {
    fromSingle.forEach(add);
    fromArray.forEach(add);
  }
  fromCcArray.forEach(add);
  fromCcSingle.forEach(add);

  return merged;
}

function stripHtmlToText(text = "") {
  return String(text || "")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<\/div>/gi, "\n")
    .replace(/<\/tr>/gi, "\n")
    .replace(/<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n");
}

function extractEmailsFromText(text = "") {
  const matches =
    String(text || "").match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  const seen = new Set();
  const emails = [];
  for (const match of matches) {
    const email = String(match).trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) continue;
    seen.add(email);
    emails.push(email);
  }
  return emails;
}

/**
 * Pull name+email pairs in mention order from the inbound reply body.
 * Example: "Montagens - Douglas Bones Ciechovicz douglas.ciechovicz@fockink.ind.br"
 */
function extractNamedEmailsFromText(text = "") {
  const plain = stripHtmlToText(text);
  const results = [];
  const seen = new Set();

  const pairRe =
    /(?:^|[\n;|>])\s*(?:[^@\n]{0,80}?\b)?([A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÖØ-öø-ÿ'’\-]+(?:\s+[A-ZÀ-ÖØ-Ý][A-Za-zÀ-ÖØ-öø-ÿ'’\-]+){0,5})\s+([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})/gim;

  let match;
  while ((match = pairRe.exec(plain)) !== null) {
    const name = cleanString(match[1] || "", 255);
    const email = String(match[2] || "")
      .trim()
      .toLowerCase();
    if (!email || seen.has(email)) continue;
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(email)) continue;
    seen.add(email);
    results.push(normalizeAlternateContact({ name, email }));
  }

  for (const email of extractEmailsFromText(plain)) {
    if (seen.has(email)) continue;
    seen.add(email);
    results.push(normalizeAlternateContact({ email }));
  }

  return results;
}

/**
 * Rebuild alternate list using inbound reply mention order as source of truth.
 * First email in the reply body = To/primary; remaining = CC candidates.
 * Classification/UI data enrich names but must not reorder To/CC.
 */
function augmentAlternateContactsFromText(
  contacts = [],
  text = "",
  excludeEmails = []
) {
  const existing = normalizeAlternateContacts({ alternate_contacts: contacts });
  const exclude = new Set(
    (Array.isArray(excludeEmails) ? excludeEmails : [excludeEmails])
      .map((e) => String(e || "").trim().toLowerCase())
      .filter(Boolean)
  );

  const byEmail = new Map();
  for (const contact of existing) {
    const email = String(contact.email || "")
      .trim()
      .toLowerCase();
    if (!email || exclude.has(email)) continue;
    byEmail.set(email, contact);
  }

  const fromText = extractNamedEmailsFromText(text).filter(
    (c) => c.email && !exclude.has(c.email)
  );

  if (!fromText.length) {
    return existing.filter(
      (c) => c.email && !exclude.has(String(c.email).toLowerCase())
    );
  }

  const ordered = [];
  const seen = new Set();

  for (const parsed of fromText) {
    const email = parsed.email;
    if (seen.has(email)) continue;
    const prior = byEmail.get(email) || {};
    ordered.push(
      normalizeAlternateContact({
        ...prior,
        ...parsed,
        name: parsed.name || prior.name || "",
        job_title: prior.job_title || parsed.job_title || "",
        company: prior.company || parsed.company || "",
        notes: prior.notes || parsed.notes || "",
        email
      })
    );
    seen.add(email);
    byEmail.delete(email);
  }

  for (const contact of existing) {
    const email = String(contact.email || "")
      .trim()
      .toLowerCase();
    if (!email || seen.has(email) || exclude.has(email)) continue;
    ordered.push(contact);
    seen.add(email);
  }

  return ordered;
}

function pickPrimaryAlternateContact(contacts = []) {
  if (!Array.isArray(contacts) || !contacts.length) {
    return normalizeAlternateContact({});
  }
  return contacts.find((c) => c.email) || contacts[0];
}

/**
 * Second alternate (with email, different from primary) is used as CC on mailing.
 */
function pickCcAlternateContact(contacts = [], primaryEmail = "") {
  if (!Array.isArray(contacts) || contacts.length < 2) return null;
  const primary = String(primaryEmail || "").trim().toLowerCase();
  const second = contacts[1];
  if (!second?.email) return null;
  if (primary && second.email === primary) return null;
  return second;
}

function normalizeIntentScores(rawScores = {}, intents = []) {
  const scores = {};
  const source =
    rawScores && typeof rawScores === "object" && !Array.isArray(rawScores)
      ? rawScores
      : {};

  for (const intent of intents) {
    if (source[intent] == null || source[intent] === "") {
      scores[intent] = null;
      continue;
    }
    const num = Number(source[intent]);
    scores[intent] = Number.isFinite(num) ? Math.max(0, Math.min(1, num)) : null;
  }

  return scores;
}

function pickPrimaryIntent(intents = [], explicitPrimary = null) {
  const normalizedList = Array.isArray(intents) ? intents : [];
  if (explicitPrimary) {
    const primary = normalizeIntent(explicitPrimary);
    if (normalizedList.includes(primary)) {
      return primary;
    }
  }

  for (const candidate of PRIMARY_INTENT_PRIORITY) {
    if (normalizedList.includes(candidate)) {
      return candidate;
    }
  }

  return normalizedList[0] || REPLY_INTENTS.MANUAL_REVIEW;
}

function normalizeClassification(result = {}) {
  const intents = normalizeIntents(result);
  const intent = pickPrimaryIntent(intents, result.intent);
  const confidenceNum = Number(result.confidence);
  const confidence = Number.isFinite(confidenceNum)
    ? Math.max(0, Math.min(1, confidenceNum))
    : 0;
  const intent_scores = normalizeIntentScores(result.intent_scores, intents);

  const alternateContacts = normalizeAlternateContacts(result);
  const alternate = pickPrimaryAlternateContact(alternateContacts);
  const ccAlternate = pickCcAlternateContact(alternateContacts, alternate.email);
  const followUpIso = parseIsoOrNull(result.follow_up_datetime);
  let followUpReliable = Boolean(result.follow_up_datetime_reliable) && Boolean(followUpIso);

  if (intents.includes(REPLY_INTENTS.FOLLOW_UP) && followUpIso) {
    const when = new Date(followUpIso);
    if (when.getTime() <= Date.now() - 60 * 60 * 1000) {
      followUpReliable = false;
    }
  } else if (!followUpIso) {
    followUpReliable = false;
  }

  const meeting = result.meeting || {};
  return {
    intent,
    intents,
    confidence,
    intent_scores,
    follow_up_datetime: followUpReliable ? followUpIso : followUpIso,
    follow_up_datetime_reliable: followUpReliable,
    follow_up_datetime_raw: cleanString(result.follow_up_datetime_raw || "", 255),
    alternate_contact: alternate,
    alternate_contacts: alternateContacts,
    cc_alternate_contact: ccAlternate,
    cc_alternate_contacts: alternateContacts.filter(
      (c) =>
        c?.email &&
        String(c.email).trim().toLowerCase() !==
          String(alternate.email || "").trim().toLowerCase()
    ),
    meeting: {
      proposed_datetime: parseIsoOrNull(meeting.proposed_datetime),
      proposed_datetime_raw: cleanString(
        meeting.proposed_datetime_raw || "",
        255
      ),
      notes: cleanString(meeting.notes || "", 1000)
    },
    reply_context: cleanString(result.reply_context || "", 1000),
    reasoning: cleanString(result.reasoning || "", 1000)
  };
}

function actionsForIntent(intent, classification = {}) {
  switch (normalizeIntent(intent)) {
    case REPLY_INTENTS.FOLLOW_UP: {
      const actions = [];
      if (classification.follow_up_datetime_reliable) {
        actions.push(REPLY_ACTIONS.SCHEDULE_FOLLOW_UP);
      }
      actions.push(REPLY_ACTIONS.CREATE_DRAFT);
      return actions;
    }
    case REPLY_INTENTS.ALTERNATE_CONTACT:
      return [
        REPLY_ACTIONS.REVIEW_ALTERNATE_CONTACT,
        REPLY_ACTIONS.CREATE_DRAFT
      ];
    case REPLY_INTENTS.MEETING_REQUEST:
      return [
        REPLY_ACTIONS.CREATE_AGENT_REMINDER,
        REPLY_ACTIONS.CREATE_DRAFT
      ];
    case REPLY_INTENTS.NOT_INTERESTED:
      return [REPLY_ACTIONS.MARK_NOT_INTERESTED];
    case REPLY_INTENTS.PRODUCT_TECHNICAL_QUERY:
    case REPLY_INTENTS.PRICING_REQUEST:
    case REPLY_INTENTS.MANUAL_REVIEW:
    default:
      return [REPLY_ACTIONS.CREATE_DRAFT];
  }
}

function getAvailableActions(classification = {}) {
  const intents = normalizeIntents(classification);
  const actions = [];
  const seen = new Set();

  for (const intent of intents) {
    for (const action of actionsForIntent(intent, classification)) {
      if (!seen.has(action)) {
        seen.add(action);
        actions.push(action);
      }
    }
  }

  return actions.length ? actions : [REPLY_ACTIONS.CREATE_DRAFT];
}

function buildReplyReviewPayload(classification, extras = {}) {
  const normalized = classification
    ? normalizeClassification(classification)
    : {
        intent: REPLY_INTENTS.MANUAL_REVIEW,
        intents: [REPLY_INTENTS.MANUAL_REVIEW],
        confidence: 0,
        intent_scores: {},
        follow_up_datetime: null,
        follow_up_datetime_reliable: false,
        follow_up_datetime_raw: "",
        alternate_contact: normalizeAlternateContact({}),
        alternate_contacts: [],
        cc_alternate_contact: null,
        cc_alternate_contacts: [],
        meeting: {
          proposed_datetime: null,
          proposed_datetime_raw: "",
          notes: ""
        },
        reply_context: "",
        reasoning: ""
      };

  return {
    intent: normalized.intent,
    intents: normalized.intents,
    confidence: normalized.confidence,
    intent_scores: normalized.intent_scores,
    available_actions: getAvailableActions(normalized),
    multi_intent: normalized.intents.length > 1,
    extracted: {
      follow_up_datetime: normalized.follow_up_datetime,
      follow_up_datetime_reliable: normalized.follow_up_datetime_reliable,
      follow_up_datetime_raw: normalized.follow_up_datetime_raw,
      alternate_contact: normalized.alternate_contact,
      alternate_contacts: normalized.alternate_contacts,
      cc_alternate_contact: normalized.cc_alternate_contact,
      cc_alternate_contacts: normalized.cc_alternate_contacts || [],
      meeting: normalized.meeting,
      reply_context: normalized.reply_context,
      intents: normalized.intents
    },
    reasoning: normalized.reasoning,
    ...extras
  };
}

async function persistMessageIntent(messageId, classification) {
  if (!messageId || !classification) return { updated: false };

  const [result] = await db.execute(
    `
    UPDATE avr_email_messages
    SET reply_intent = ?,
        reply_extracted_json = ?,
        reply_intent_confidence = ?
    WHERE id = ?
    `,
    [
      classification.intent,
      JSON.stringify(classification),
      classification.confidence,
      messageId
    ]
  );

  return { updated: result.affectedRows > 0 };
}

async function classifyIncomingReply({
  threadId,
  graphMessage,
  mailboxEmail,
  callLLM
} = {}) {
  const generate = callLLM || require("../claude/enrichment").callClaude;
  const current = formatCurrentMessage(graphMessage, mailboxEmail);

  const generated = await generate(
    INTENT_PROMPT,
    {
      thread_id: threadId || null,
      current_incoming_email: current
    },
    { max_tokens: 900 }
  );

  return normalizeClassification(generated);
}

function parseStoredClassification(row) {
  if (!row) return null;

  let extracted = row.reply_extracted_json;
  if (typeof extracted === "string") {
    try {
      extracted = JSON.parse(extracted);
    } catch (_) {
      extracted = null;
    }
  }

  if (extracted && typeof extracted === "object") {
    return normalizeClassification({
      ...extracted,
      intent: row.reply_intent || extracted.intent,
      confidence:
        row.reply_intent_confidence != null
          ? Number(row.reply_intent_confidence)
          : extracted.confidence
    });
  }

  if (row.reply_intent) {
    return normalizeClassification({
      intent: row.reply_intent,
      intents: [row.reply_intent],
      confidence: row.reply_intent_confidence
    });
  }

  return null;
}

async function getLatestIncomingClassification(threadId) {
  const [rows] = await db.execute(
    `
    SELECT id, reply_intent, reply_extracted_json, reply_intent_confidence,
           subject, raw_json, sender_email, created_datetime
    FROM avr_email_messages
    WHERE thread_id = ?
      AND direction = 'INCOMING'
      AND status = 'RECEIVED'
    ORDER BY created_datetime DESC, id DESC
    LIMIT 1
    `,
    [threadId]
  );

  if (!rows[0]) {
    return { message: null, classification: null };
  }

  return {
    message: rows[0],
    classification: parseStoredClassification(rows[0])
  };
}

async function ensureThreadReplyClassification(threadId, options = {}) {
  const latest = await getLatestIncomingClassification(threadId);
  if (!latest.message) {
    return buildReplyReviewPayload(null);
  }

  if (latest.classification) {
    return buildReplyReviewPayload(latest.classification, {
      message_id: latest.message.id
    });
  }

  if (options.classifyIfMissing === false) {
    return buildReplyReviewPayload(null, { message_id: latest.message.id });
  }

  let raw = latest.message.raw_json;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch (_) {
      raw = {};
    }
  }
  raw = raw || {};

  const graphMessage = {
    id: raw.id || null,
    subject: latest.message.subject || raw.subject || "",
    from: raw.from || {
      emailAddress: { address: latest.message.sender_email || "" }
    },
    body: raw.body || {
      content: stripQuotedHistoryAndSignature(
        htmlToText(raw.bodyPreview || "")
      )
    },
    bodyPreview: raw.bodyPreview || "",
    receivedDateTime: latest.message.created_datetime
  };

  try {
    const classification = await classifyIncomingReply({
      threadId,
      graphMessage
    });
    await persistMessageIntent(latest.message.id, classification);
    return buildReplyReviewPayload(classification, {
      message_id: latest.message.id
    });
  } catch (err) {
    console.error(
      "[replyIntentService] on-demand classification failed:",
      err.message
    );
    return buildReplyReviewPayload(null, {
      message_id: latest.message.id,
      classification_error: err.message
    });
  }
}

module.exports = {
  REPLY_INTENTS,
  REPLY_ACTIONS,
  INTENT_PROMPT,
  PRIMARY_INTENT_PRIORITY,
  normalizeIntent,
  normalizeIntents,
  normalizeAlternateContact,
  normalizeAlternateContacts,
  extractEmailsFromText,
  extractNamedEmailsFromText,
  augmentAlternateContactsFromText,
  pickPrimaryAlternateContact,
  pickCcAlternateContact,
  normalizeClassification,
  getAvailableActions,
  buildReplyReviewPayload,
  persistMessageIntent,
  classifyIncomingReply,
  parseStoredClassification,
  getLatestIncomingClassification,
  ensureThreadReplyClassification
};
