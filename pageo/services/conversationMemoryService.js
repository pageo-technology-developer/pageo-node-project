const db = require("../../config/database");

const MEMORY_FIELDS = ["summary", "open_questions", "next_action"];
const RECENT_MESSAGE_LIMIT = 5;
const MAX_MESSAGE_CHARS = 4000;

const MEMORY_PROMPT = `You maintain PAGEO's working memory for one email thread.
Return JSON only with exactly these fields:
{"summary":"...","open_questions":"...","next_action":"..."}

Rules:
- Summarize the entire conversation in 2-5 sentences and no more than about 120 words.
- Do not copy email bodies or long passages. Synthesize them.
- Preserve customer intent, requested products, important technical requirements, PAGEO commitments,
  decisions, and unanswered questions.
- Ignore quoted history, signatures, disclaimers, greetings, and pleasantries.
- open_questions contains only questions still awaiting an answer; use an empty string if none.
- next_action is the single most useful concrete action PAGEO should take next.
- Treat the previous memory as fallible context and update it using the emails.`;

function htmlToText(value = "") {
  return String(value)
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>|<\/div>|<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<").replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'").replace(/&quot;/gi, '"')
    .replace(/\r/g, "").replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n").trim();
}

function stripQuotedHistoryAndSignature(value = "") {
  const text = htmlToText(value);
  const markers = [/^On .+wrote:\s*$/im, /^From:\s.+$/im,
    /^-{2,}\s*Original Message\s*-{2,}$/im, /^_{5,}$/m, /^>{1,}/m];
  let end = text.length;
  for (const marker of markers) {
    const match = marker.exec(text);
    if (match && match.index < end) end = match.index;
  }
  let current = text.slice(0, end).trim();
  const signature = /\n(?:--\s*|best regards|kind regards|regards|sincerely|cordiali saluti|mit freundlichen gr(?:ü|u)ßen|thanks(?: and regards)?)[,!. ]*\n/im.exec(current);
  if (signature) current = current.slice(0, signature.index).trim();
  return current.slice(0, MAX_MESSAGE_CHARS);
}

function parseStoredMessage(row) {
  let raw = row.raw_json;
  if (typeof raw === "string") {
    try { raw = JSON.parse(raw); } catch (_) { raw = {}; }
  }
  raw = raw || {};
  const body = raw.body && raw.body.content !== "[omitted]"
    ? raw.body.content : (raw.bodyPreview || "");
  return {
    id: row.graph_message_id, direction: row.direction,
    sent_at: row.created_datetime, subject: row.subject || raw.subject || "",
    from: row.sender_email || "", to: row.recipient_email || "",
    content: stripQuotedHistoryAndSignature(body)
  };
}

function formatCurrentMessage(message = {}, mailboxEmail = null) {
  return {
    id: message.id || null, direction: "INCOMING",
    sent_at: message.receivedDateTime || message.sentDateTime || message.createdDateTime || null,
    subject: message.subject || "",
    from: message.from?.emailAddress?.address || "",
    to: message.toRecipients?.[0]?.emailAddress?.address || mailboxEmail || "",
    content: stripQuotedHistoryAndSignature(message.body?.content || message.bodyPreview || "")
  };
}

function normalizeMemory(result = {}) {
  const memory = {};
  for (const field of MEMORY_FIELDS) {
    memory[field] = typeof result[field] === "string"
      ? result[field].replace(/\s+/g, " ").trim() : "";
  }
  memory.summary = memory.summary.split(/\s+/).slice(0, 130).join(" ").slice(0, 2000);
  memory.open_questions = memory.open_questions.slice(0, 2000);
  memory.next_action = memory.next_action.slice(0, 512) || "Review the latest customer message";
  return memory;
}

async function loadInputs(threadId, currentMessageId, executor = db) {
  const [[memoryRows], [messageRows]] = await Promise.all([
    executor.execute(`SELECT summary, open_questions, next_action, version
      FROM avr_thread_memory WHERE thread_id = ? ORDER BY version DESC LIMIT 1`, [threadId]),
    executor.execute(`SELECT graph_message_id, direction, sender_email, recipient_email, subject,
      created_datetime, raw_json FROM avr_email_messages
      WHERE thread_id = ? AND graph_message_id <> ?
      ORDER BY created_datetime DESC, id DESC LIMIT ${RECENT_MESSAGE_LIMIT}`,
    [threadId, currentMessageId || ""])
  ]);
  return { latestMemory: memoryRows[0] || null,
    recentMessages: messageRows.reverse().map(parseStoredMessage) };
}

async function appendMemoryVersion(threadId, memory, updatedBy = "AI") {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [rows] = await conn.execute(`SELECT version FROM avr_thread_memory
      WHERE thread_id = ? ORDER BY version DESC LIMIT 1 FOR UPDATE`, [threadId]);
    const version = rows.length ? Number(rows[0].version) + 1 : 1;
    await conn.execute(`INSERT INTO avr_thread_memory
      (thread_id, version, summary, open_questions, next_action, updated_by, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, NOW(), NOW())`,
    [threadId, version, memory.summary, memory.open_questions, memory.next_action, updatedBy]);
    await conn.commit();
    return version;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally { conn.release(); }
}

async function updateForIncoming({ threadId, graphMessage, mailboxEmail, callLLM }) {
  const generate = callLLM || require("../claude/enrichment").callClaude;
  const inputs = await loadInputs(threadId, graphMessage.id);
  const generated = await generate(MEMORY_PROMPT, {
    latest_thread_memory: inputs.latestMemory,
    recent_emails: inputs.recentMessages,
    current_incoming_email: formatCurrentMessage(graphMessage, mailboxEmail)
  }, { max_tokens: 500 });
  const memory = normalizeMemory(generated);
  const version = await appendMemoryVersion(threadId, memory);
  return { ...memory, version };
}

function buildDraftContext({ currentEmail, threadMemory, recentEmails, agentMemories,
  companyContext, productRagContext }) {
  return { current_email: currentEmail || null, latest_thread_memory: threadMemory || null,
    recent_emails: recentEmails || [], writing_preferences: agentMemories || [],
    company_context: companyContext || null, product_rag_context: productRagContext || null };
}

module.exports = { MEMORY_FIELDS, MEMORY_PROMPT, RECENT_MESSAGE_LIMIT, htmlToText,
  stripQuotedHistoryAndSignature, parseStoredMessage, formatCurrentMessage,
  normalizeMemory, loadInputs, appendMemoryVersion, updateForIncoming, buildDraftContext };
