const crypto = require("crypto");
const db = require("../../config/database");

const TABLES = {
  memories: "avr_agent_memories",
  analytics: "avr_agent_feedback_analytics"
};

const EVALUATION_PROMPT = `You distill durable user preferences from edits to AI-generated content.
Compare the ORIGINAL and FINAL versions and return JSON only:
{"preferences":[{"key":"introduction.short","summary":"User prefers shorter introductions."}],"meaningful":true}

Learn only reusable preferences evidenced by the edit: tone, brevity/detail, CTA, greeting/sign-off,
terminology/product wording, formality, grammar, paragraph or sentence style. Ignore one-off factual
corrections unless they express a reusable product-description rule. Ignore whitespace, formatting,
capitalization and punctuation-only edits. Do not quote either version, retain names, addresses,
confidential facts, or describe the specific email. The key must be a stable, lowercase category plus
direction/intent so semantically equivalent observations reuse it (for example cta.meeting or
tone.less_promotional). Return at most 6 concise preferences. If there is
no meaningful stylistic or semantic edit, return {"preferences":[],"meaningful":false}.`;

function htmlToText(value = "") {
  return String(value)
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>|<\/div>|<\/li>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#39;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

function draftText(draft = {}) {
  const body = draft.body && typeof draft.body === "object" && draft.body.content != null
    ? draft.body.content
    : (draft.body != null ? draft.body : (draft.bodyPreview || ""));
  return `Subject: ${draft.subject || ""}\n\n${htmlToText(body)}`.trim();
}

function insignificantFingerprint(value) {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

function hasMeaningfulChanges(original, finalVersion) {
  return insignificantFingerprint(draftText(original)) !==
    insignificantFingerprint(draftText(finalVersion));
}

function cleanPreference(value) {
  return String(value || "")
    .replace(/^[-*\d.)\s]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 512);
}

function preferenceHash(summary, stableKey = "") {
  // Normalization intentionally collapses cosmetic variants of the same LLM summary.
  const normalized = (stableKey || summary).toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return crypto.createHash("sha256").update(normalized).digest("hex");
}

function scopeKey({ agent, contactId, companyId }) {
  return `agent:${agent || "global"}|contact:${contactId || "*"}|company:${companyId || "*"}`;
}

async function evaluateDraftChanges({ original, finalVersion, contentType = "email" }) {
  if (!hasMeaningfulChanges(original, finalVersion)) {
    return { acceptedWithoutChanges: true, preferences: [] };
  }

  // Lazy import keeps the pure comparison helpers independently reusable/testable.
  const callClaude = require("../claude/enrichment").callClaude;
  const evaluation = await callClaude(EVALUATION_PROMPT, {
    contentType,
    original: draftText(original),
    final: draftText(finalVersion)
  }, { max_tokens: 500 });

  const seen = new Set();
  const preferences = (Array.isArray(evaluation && evaluation.preferences) ? evaluation.preferences : [])
    .map((item) => ({
      key: cleanPreference(typeof item === "object" ? item.key : ""),
      summary: cleanPreference(typeof item === "object" ? item.summary : item)
    }))
    .filter((item) => item.summary && !seen.has(item.key || item.summary) && seen.add(item.key || item.summary))
    .slice(0, 6);

  return {
    acceptedWithoutChanges: preferences.length === 0 && evaluation && evaluation.meaningful === false,
    preferences
  };
}

async function recordFeedback({ agent, contactId = null, companyId = null, contentType = "email", evaluation }) {
  const key = scopeKey({ agent, contactId, companyId });
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const accepted = evaluation.acceptedWithoutChanges;
    await conn.execute(
      `INSERT INTO ${TABLES.analytics}
       (agent, contact_id, company_id, content_type, scope_key, accepted_without_changes, edited_drafts)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         accepted_without_changes = accepted_without_changes + VALUES(accepted_without_changes),
         edited_drafts = edited_drafts + VALUES(edited_drafts), updated_at = NOW()`,
      [agent || "global", contactId, companyId, contentType, key, accepted ? 1 : 0, accepted ? 0 : 1]
    );

    for (const preference of evaluation.preferences || []) {
      const summary = cleanPreference((preference && preference.summary) || preference);
      if (!summary) continue;
      const stableKey = cleanPreference((preference && preference.key) || "");
      await conn.execute(
        `INSERT INTO ${TABLES.memories}
         (type, content_type, agent, contact_id, company_id, scope_key, summary, preference_hash)
         VALUES ('writing_preference', ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
           times_observed = times_observed + 1,
           confidence = LEAST(0.9900, confidence + (1 - confidence) * 0.20),
           last_observed_at = NOW(), updated_at = NOW()`,
        [contentType, agent || "global", contactId, companyId, key, summary, preferenceHash(summary, stableKey)]
      );
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function loadApplicableMemories({ 
    agent, 
    contactId = null, 
    companyId = null, 
    contentType = "email", 
    limit = 12 
}) {

    const sql = `
        SELECT 
            summary, 
            confidence, 
            times_observed,
            CASE
                WHEN contact_id = ? THEN 1
                WHEN contact_id IS NULL AND company_id = ? THEN 2
                ELSE 3
            END AS priority
        FROM ${TABLES.memories}
        WHERE active = 1 
            AND content_type = ? 
            AND agent = ?
            AND (
                contact_id = ? 
                OR (contact_id IS NULL AND company_id = ?)
                OR (contact_id IS NULL AND company_id IS NULL)
            )
        ORDER BY 
            priority ASC, 
            confidence DESC, 
            times_observed DESC, 
            last_observed_at DESC
        LIMIT 6`;

 const params = [
    contactId !== null ? String(contactId) : null,
    companyId !== null ? String(companyId) : null,
    contentType,
    agent ?? "global",
    contactId !== null ? String(contactId) : null,
    companyId !== null ? String(companyId) : null
];
console.log(params);
    // Replace ? with actual values for debugging
   const debugParams = [...params];

const debugQuery = sql.replace(/\?/g, () => {
    const value = debugParams.shift();

    if (value === null) return "NULL";
    if (typeof value === "number") return value;
    return `'${String(value).replace(/'/g, "''")}'`;
});

// console.log("========== FINAL MYSQL QUERY ==========");
// console.log(debugQuery);
// console.log("=======================================");

// console.log("SQL placeholders:", (sql.match(/\?/g) || []).length);
// console.log("Params length:", params.length); // Original array unchanged
    const [rows] = await db.execute(sql, params);

    console.log("Result rows:", rows);

    const summaries = new Set();

    return rows.filter((row) => {
        const key = preferenceHash(row.summary);

        if (summaries.has(key)) return false;

        summaries.add(key);
        return true;
    });
}

function buildMemoryPrompt(memories = []) {
  if (!memories.length) return "";
  return `\nPrevious writing preferences learned from the user:\n${memories
    .map((item) => `- ${item.summary}`)
    .join("\n")}\n\nApply these preferences naturally without mentioning them.\n`;
}

module.exports = {
  evaluateDraftChanges,
  recordFeedback,
  loadApplicableMemories,
  buildMemoryPrompt,
  hasMeaningfulChanges,
  draftText,
  preferenceHash,
  scopeKey
};
