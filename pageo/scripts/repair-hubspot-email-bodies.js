const path = require("path");
const fs = require("fs");

try {
  require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
} catch (err) {
  const envPath = path.resolve(__dirname, "../../.env");
  if (fs.existsSync(envPath)) {
    const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
    for (const line of lines) {
      const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)\s*$/);
      if (!match || process.env[match[1]] !== undefined) {
        continue;
      }
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "").trim();
    }
  }
}

const axios = require("axios");
const minimist = require("minimist");
const { applyEmailFont, resolveLanguageCode } = require("../services/language.service");

const HS_BASE = "https://api.hubapi.com";
const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;
const HS_HEADERS = {
  Authorization: `Bearer ${HUBSPOT_TOKEN}`,
  "Content-Type": "application/json"
};

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const FILE_TYPES = new Set(["pdf", "ppt", "pptx"]);
const contactCache = new Map();

function loadDb() {
  try {
    return require("../../config/database");
  } catch (err) {
    if (!/Cannot find module/.test(err.message)) {
      throw err;
    }
  }

  const mysql = require("mysql2/promise");
  return mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT || 3306),
    database: process.env.DB_NAME,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    waitForConnections: true,
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 5)
  });
}

function isEnglishLanguage(language = "") {
  return resolveLanguageCode(language) === "en";
}

function buildHubSpotEmailHtml({
  bodyHtml,
  englishSubject = "",
  englishBody = "",
  language = "en"
}) {
  const recipientHtml = String(bodyHtml || "");
  const includeEnglish =
    !isEnglishLanguage(language) &&
    Boolean(String(englishBody || "").trim());

  if (!includeEnglish) {
    return applyEmailFont(recipientHtml, language);
  }

  return applyEmailFont(
    `
      <div>
        <h3>Original Email</h3>
        ${recipientHtml}
      </div>

      <hr style="margin:30px 0;">

      <div>
        <h3>English Translation (Internal Use Only)</h3>
        <p><strong>Subject:</strong> ${englishSubject || ""}</p>
        ${englishBody}
      </div>
    `,
    language
  );
}

function normalizeBodyHtml(value = "") {
  const html = String(value || "").trim();

  if (!html) return "";

  return /<\/?[a-z][\s\S]*>/i.test(html)
    ? html
    : `<p>${html}</p>`;
}

function extractEmailBody(html = "") {
  const value = normalizeBodyHtml(html);
  if (!value) return "";

  const bodyMatch = value.match(
    /<body\b[^>]*>([\s\S]*?)<\/body>/i
  );

  return (bodyMatch ? bodyMatch[1] : value)
    .replace(/<meta\b[^>]*>/gi, "")
    .replace(/<\/?html\b[^>]*>/gi, "")
    .replace(/<\/?head\b[^>]*>/gi, "")
    .trim();
}

function parseRawJson(rawJson) {
  if (!rawJson) {
    return null;
  }

  if (typeof rawJson === "object") {
    return rawJson;
  }

  try {
    return JSON.parse(rawJson);
  } catch (err) {
    return null;
  }
}

function bodyFromRawJson(rawJson) {
  const raw = parseRawJson(rawJson);
  return (raw && raw.body && raw.body.content) || (raw && raw.bodyPreview) || "";
}

function selectRecipientBody(row) {
  // Always prefer the AI-generated email body.
  const originalAiBody = extractEmailBody(row.original_ai_body);
//console.log(originalAiBody);
  if (originalAiBody) {
    return {
      body: originalAiBody,
      source: "original_ai_body"
    };
  }

  // Do not fall back to raw_json because it may contain
  // the original incoming email instead of the generated email.
  return {
    body: "",
    source: "missing"
  };
}

function buildHtmlForRow(row, matchedFiles = []) {
  const selectedBody = selectRecipientBody(row);

  if (!selectedBody.body) {
    return {
      html: "",
      reason: "missing_original_ai_body",
      bodySource: selectedBody.source,
      hasEnglish: false
    };
  }

  // Always use original_ai_body first for the recipient's original content.
  const bodyHtml = appendAttachmentLinksToBody(
    selectedBody.body,
    matchedFiles
  );
  //console.log('bodyHtml');
//console.log(bodyHtml);
  // Include the English version whenever it exists.
  const englishBody = normalizeBodyHtml(row.english_body);
  const englishSubject = String(row.english_subject || "").trim();

  let html = `
    <div>
      <h3>Original Email</h3>
      ${bodyHtml}
    </div>
  `;

  if (englishBody) {
    html += `
      <hr style="margin:30px 0;">

      <div>
        <h3>English Translation (Internal Use Only)</h3>
        ${
          englishSubject
            ? `<p><strong>Subject:</strong> ${escapeHtml(englishSubject)}</p>`
            : ""
        }
        ${englishBody}
      </div>
    `;
  }

  html = applyEmailFont(html, row.language || "en");

  return {
    html,
    reason: null,
    bodySource: selectedBody.source,
    hasEnglish: Boolean(englishBody)
  };
}

function hasAttachmentLinks(html = "") {
  const value = String(html || "");
  return /Attachments\s*:/i.test(value) || /<a\s+[^>]*href=/i.test(value);
}

function escapeHtml(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fileUrl(file) {
  return String(
    file.url ||
    file.defaultHostingUrl ||
    file.requestUrl ||
    file.absoluteUrl ||
    file.friendlyUrl ||
    file.publicUrl ||
    ""
  ).trim();
}

function buildAttachmentLinksHtml(matchedFiles = []) {
  const items = matchedFiles
    .map(item => {
      const file = item.file || {};
      const name = escapeHtml(fileName(file) || `File ${file.id || file.fileId || ""}`);
      const url = fileUrl(file);
      if (url) {
        return `<li><a href="${escapeHtml(url)}">${name}</a></li>`;
      }
      return `<li>${name}</li>`;
    })
    .filter(Boolean)
    .join("\n");

  if (!items) {
    return "";
  }

  return `
<p>Attachments:</p>

<ul>
${items}
</ul>
`;
}

function appendAttachmentLinksToBody(bodyHtml, matchedFiles = []) {
  const body = String(bodyHtml || "");
  if (!matchedFiles.length || hasAttachmentLinks(body)) {
    return body;
  }

  const linksHtml = buildAttachmentLinksHtml(matchedFiles);
  return linksHtml ? `${body}\n\n${linksHtml}` : body;
}

function splitWords(value = "") {
  return String(value || "")
    .toLowerCase()
    .replace(/@.*$/, "")
    .split(/[^a-z0-9]+/i)
    .map(part => part.trim())
    .filter(part => part.length >= 2);
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function emailLocalName(email = "") {
  const local = String(email || "").split("@")[0] || "";
  return splitWords(local).join(" ");
}

function contactNameInfo(row, argv) {
  const candidates = [
    { source: "cli", value: argv["contact-name"] },
    {
      source: "hubspot",
      value: [row.firstname, row.lastname].filter(Boolean).join(" ")
    },
    { source: "hubspot_full_name", value: row.contact_name },
    { source: "quotation", value: row.quotation_contact_name },
    { source: "email", value: emailLocalName(row.contact_email) }
  ];

  const found = candidates.find(candidate => String(candidate.value || "").trim());
  return {
    name: String((found && found.value) || "").trim(),
    source: (found && found.source) || "none"
  };
}

function buildContactName(row, argv) {
  return contactNameInfo(row, argv).name;
}

function buildFileSearchTerms(row, argv) {
  const contactName = buildContactName(row, argv);
  const companyName = String(
    row.company ||
    row.hubspot_company ||
    row.company_name ||
    row.customer_company ||
    ""
  ).trim();

  const emailLocal = emailLocalName(row.contact_email);
  const reference = String(row.reference_code || "").trim();
  const subject = String(row.subject || "").trim();

  // If a term exceeds 19 characters, keep the first 19 and append *
  const formatSearchTerm = term => {
    term = String(term || "").trim();
    return term.length > 18 ? `${term.substring(0, 18)}*` : term;
  };

  const phraseTerms = unique([
    companyName,
    companyName.replace(/\s+/g, "-"),
    companyName.replace(/\s+/g, "_"),
    contactName,
    contactName.replace(/\s+/g, "-"),
    contactName.replace(/\s+/g, "_"),
    emailLocal,
    emailLocal.replace(/\s+/g, "-"),
    emailLocal.replace(/\s+/g, "_"),
    reference
  ])
    .filter(term => term.length >= 3)
    .map(formatSearchTerm);

  const wordTerms = unique([
    ...splitWords(companyName),
    ...splitWords(contactName),
    ...splitWords(emailLocal),
    ...splitWords(reference),
    ...splitWords(subject)
  ])
    .filter(term => term.length >= 3)
    .map(formatSearchTerm);

  return unique([...phraseTerms, ...wordTerms])
    .slice(0, Number(argv["max-search-terms"] || 8));
}

function fileName(file) {
  return String(file.name || file.fileName || file.path || file.url || "").trim();
}

function fileCreatedAt(file) {
  return file.createdAt || file.created || file.created_at || file.updatedAt || "";
}

function fileExtension(file) {
  const explicit = String(file.extension || "").replace(/^\./, "").toLowerCase();
  if (explicit) {
    return explicit;
  }
  const match = fileName(file).match(/\.([a-z0-9]+)$/i);
  return match ? match[1].toLowerCase() : "";
}

function isAttachmentFile(file) {
  const extension = fileExtension(file);
  const type = String(file.type || "").toLowerCase();
  return FILE_TYPES.has(extension) || /pdf|presentation|powerpoint/.test(type);
}

function scoreFile(file, row, argv) {
  const name = fileName(file).toLowerCase();
  const contactName = buildContactName(row, argv);
  const contactWords = splitWords(contactName);
  const emailWords = splitWords(emailLocalName(row.contact_email));
  const companyWords = splitWords(row.company || row.hubspot_company || row.company_name || row.customer_company || "");
  const referenceWords = splitWords(row.reference_code || "");
  const subjectWords = splitWords(row.subject || "");
  let score = 0;

  if (contactName && name.includes(contactName.toLowerCase().replace(/\s+/g, "-"))) score += 10;
  if (contactName && name.includes(contactName.toLowerCase().replace(/\s+/g, "_"))) score += 10;
  if (contactName && name.includes(contactName.toLowerCase())) score += 10;
  if (row.reference_code && name.includes(String(row.reference_code).toLowerCase())) score += 10;

  for (const word of contactWords) if (name.includes(word)) score += 6;
  for (const word of emailWords) if (name.includes(word)) score += 3;
  for (const word of companyWords) if (name.includes(word)) score += 2;
  for (const word of referenceWords) if (name.includes(word)) score += 5;
  for (const word of subjectWords) if (name.includes(word)) score += 1;

  if (/pageo|quotation|quote|datasheet|presentation/i.test(name)) score += 1;
  if (/\.pdf$/i.test(name)) score += 1;
  if (/\.pptx?$/i.test(name)) score += 1;

  return score;
}

function createWhereClause(argv) {
  const minThreadId = Number(argv["min-thread-id"] || 3517);
  const where = [
    "m.direction = 'OUTGOING'",
    "COALESCE(m.hubspot_engagement_id, t.hubspot_engagement_id) IS NOT NULL",
    "COALESCE(t.hubspot_contact_id, 0) <> 0",
    "m.thread_id > ?"
  ];
  const params = [minThreadId];

  if (argv["message-id"]) {
    where.push("m.id = ?");
    params.push(argv["message-id"]);
  }

  if (argv["thread-id"]) {
    where.push("m.thread_id = ?");
    params.push(argv["thread-id"]);
  }

  if (argv.status) {
    where.push("m.status = ?");
    params.push(String(argv.status).toUpperCase());
  } else {
    where.push("m.status IN ('DRAFT', 'SENT')");
  }

  if (argv.since) {
    where.push("COALESCE(m.updated_at, m.created_at, m.created_datetime) >= ?");
    params.push(argv.since);
  }

  return { sql: where.join("\n        AND "), params };
}

async function getCandidateRows(db, argv) {
  const limit = Math.max(1, Math.min(Number(argv.limit || 50), 500));
  const { sql, params } = createWhereClause(argv);

  const [rows] = await db.execute(
    `
    SELECT
      m.id AS message_id,
      m.thread_id,
      m.graph_message_id,
      m.status AS message_status,
      m.subject,
      m.original_ai_body,
      m.english_subject,
      m.english_body,
      m.raw_json,
      m.created_datetime,
      COALESCE(m.hubspot_engagement_id, t.hubspot_engagement_id) AS hubspot_engagement_id,
      t.hubspot_contact_id,
      t.contact_email,
      t.company_name,
      t.language,
      t.assigned_agent,
      q.reference_code,
      q.contact_name AS quotation_contact_name,
      q.customer_company
    FROM avr_email_messages m
    INNER JOIN avr_email_threads t ON t.id = m.thread_id
    LEFT JOIN avr_quotations q ON q.thread_id = t.id
    WHERE ${sql}
and
t.contact_email in ('maria.bolin@lund.se','gian@floriddia.com','masanobu@smile.io','claudia@lionstep.com')
    ORDER BY m.updated_at DESC, m.created_datetime DESC, m.id DESC
    LIMIT ${limit}
    `,
    params
  );

  return rows;
}

async function fetchHubSpotContact(contactId) {
  if (!contactId) {
    return null;
  }

  const key = String(contactId);
  if (contactCache.has(key)) {
    return contactCache.get(key);
  }

  try {
    const res = await axios.get(`${HS_BASE}/crm/v3/objects/contacts/${contactId}`, {
      headers: HS_HEADERS,
      params: {
        properties: "firstname,lastname,email,company"
      }
    });
    const props = res.data && res.data.properties ? res.data.properties : {};
    console.log(props);
    contactCache.set(key, props);
    return props;
  } catch (err) {
    console.warn(
      `[repair-hubspot-email-bodies] contact lookup failed for ${contactId}:`,
      (err.response && err.response.data && err.response.data.message) || err.message
    );
    contactCache.set(key, null);
    return null;
  }
}

async function enrichRowContact(row) {
  const props = await fetchHubSpotContact(row.hubspot_contact_id);
  if (!props) {
    return row;
  }

  return {
    ...row,
    // firstname: row.firstname || props.firstname || "",
    // lastname: row.lastname || props.lastname || "",
    contact_name:
      row.contact_name ||
      [props.firstname, props.lastname].filter(Boolean).join(" "),
    hubspot_company: props.company || "",
    contact_email: row.contact_email || props.email || ""
  };
}

function fileSearchResults(data) {
  if (!data) {
    return [];
  }
  if (Array.isArray(data.results)) {
    return data.results;
  }
  if (Array.isArray(data.objects)) {
    return data.objects;
  }
  if (Array.isArray(data.files)) {
    return data.files;
  }
  return [];
}

async function searchHubSpotFilesByName(name, createdAtGte, limit, argv) {
  const pathFilter = argv["file-path"] || process.env.HUBSPOT_FILE_SEARCH_PATH || "/QuoteBuilder";
  const params = {
    limit,
    name,
    createdAtGte,
    sort: "-createdAt",
    path: pathFilter
  };
console.log(params);
  try {
    const res = await axios.get(`${HS_BASE}/files/v3/files/search`, {
      headers: HS_HEADERS,
      params
    });
    console.log();
    return fileSearchResults(res.data);
  } catch (err) {
    if (!err.response || (err.response.status !== 400 && err.response.status !== 405)) {
      throw err;
    }
  }

  const res = await axios.post(
    `${HS_BASE}/files/v3/files/search`,
    {
      limit,
      name,
      createdAtGte,
      path: pathFilter,
      sort: ["-createdAt"]
    },
    { headers: HS_HEADERS }
  );
  return fileSearchResults(res.data);
}
async function findMatchingHubSpotFiles(row, argv) {
  const days = Math.max(1, Number(argv["file-days"] || 5));
  const perTermLimit = Math.max(1, Math.min(Number(argv["file-search-limit"] || 25), 100));
  const minScore = argv["min-file-score"] == null ? 0 : Number(argv["min-file-score"]);
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  const terms = buildFileSearchTerms(row, argv);

  for (const term of terms) {
    const byId = new Map();
    const files = await searchHubSpotFilesByName(term, since, perTermLimit, argv);
    for (const file of files) {
      if (!isAttachmentFile(file)) {
        continue;
      }
      const id = file.id || file.fileId;
      if (!id) {
        continue;
      }
      byId.set(String(id), file);
    }

    const ranked = [...byId.values()]
      .map(file => ({
        file,
        term,
        score: scoreFile(file, row, argv)
      }))
      .filter(item => item.score >= minScore)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return new Date(fileCreatedAt(b.file)).getTime() - new Date(fileCreatedAt(a.file)).getTime();
      })
      .slice(0, 1);

    if (byId.size) {
      return ranked;
    }

    await sleep(Number(argv["file-search-delay"] || 100));
  }

  return [];
}

function engagementTimestamp(row) {
  const time = new Date(row.created_datetime || Date.now()).getTime();
  return Number.isFinite(time) ? time : Date.now();
}

function resolveSender(assignedAgent = "") {
  const raw = String(assignedAgent || "").trim();
  const emailMatch = raw.match(EMAIL_REGEX);
  const email =
    (emailMatch && emailMatch[0] && emailMatch[0].toLowerCase()) ||
    process.env.HUBSPOT_SENDER_EMAIL ||
    process.env.GRAPH_SENDER ||
    "no-reply@example.com";

  let name = "";
  if (emailMatch && raw.includes("-")) {
    name = raw.slice(0, raw.indexOf(emailMatch[0])).replace(/[-–—]\s*$/, "").trim();
  }
  if (!name) {
    name = process.env.HUBSPOT_SENDER_NAME || email.split("@")[0] || "Pageo";
  }

  return { email, name };
}

async function updateHubSpotEngagement(html, row, matchedFiles) {
  const sender = resolveSender(row.assigned_agent);
  console.log('before update');
console.log(html);

  const payload = {
    engagement: {
      active: true,
      type: "EMAIL",
      timestamp: engagementTimestamp(row)
    },
    associations: {
      contactIds: [Number(row.hubspot_contact_id)]
    },
    attachments: matchedFiles.map(item => ({ id: String(item.file.id || item.file.fileId) })),
    metadata: {
      from: sender,
      to: row.contact_email ? [{ email: row.contact_email }] : undefined,
      subject: row.subject || "Email",
      html,
      status: row.message_status === "SENT" ? "SENT" : "DRAFT"
    }
  };

  if (!payload.metadata.to) {
    delete payload.metadata.to;
  }

  const res = await axios.put(
    `${HS_BASE}/engagements/v1/engagements/${row.hubspot_engagement_id}`,
    payload,
    { headers: HS_HEADERS }
  );

  return res.data;
}

// function buildHtmlForRow(row, matchedFiles = []) {
//   const selectedBody = selectRecipientBody(row);
//   const dbBody = selectedBody.body;

//   if (!dbBody) {
//     return { html: "", reason: "missing_db_body", bodySource: selectedBody.source };
//   }

//   const bodyHtml = appendAttachmentLinksToBody(dbBody, matchedFiles);
//   const html = buildHubSpotEmailHtml({
//     bodyHtml,
//     englishSubject: isEnglishLanguage(row.language) ? "" : row.english_subject,
//     englishBody: isEnglishLanguage(row.language) ? "" : row.english_body,
//     language: row.language || "en"
//   });

//   return { html, reason: null, bodySource: selectedBody.source };
// }

async function updateMessageTimestamp(db,messageId) {
  await db.query(
    `UPDATE avr_email_messages
     SET updated_at = NOW()
     WHERE id = ?`,
    [messageId]
  );
}

async function processRow(row, argv,db) {
  const enrichedRow = await enrichRowContact(row);
  const { html, reason, bodySource } = buildHtmlForRow(enrichedRow);

  if (reason) {
    return { status: "skipped", reason, bodySource: bodySource };
  }

  const hasDbAttachments = hasAttachmentLinks(html);
  const hasEnglish = /English Translation \(Internal Use Only\)/i.test(html);
  const matchedFiles = await findMatchingHubSpotFiles(enrichedRow, argv);
  const contactInfo = contactNameInfo(enrichedRow, argv);
  const searchTerms = buildFileSearchTerms(enrichedRow, argv);

  // if (!matchedFiles.length) {
  //   return {
  //     status: "skipped",
  //     reason: "no_matching_files",
  //     htmlLength: html.length,
  //     bodySource: bodySource,
  //     hasDbAttachments,
  //     hasEnglish,
  //     contactName: contactInfo.name,
  //     contactNameSource: contactInfo.source,
  //     searchTerms,
  //     fileMatches: []
  //   };
  // }

  if (!argv.apply) {
    const preview = buildHtmlForRow(enrichedRow, matchedFiles);
    return {
      status: "dry_run",
      htmlLength: preview.html.length,
      bodySource: preview.bodySource,
      hasDbAttachments: hasAttachmentLinks(preview.html),
      hasEnglish,
      contactName: contactInfo.name,
      contactNameSource: contactInfo.source,
      searchTerms,
      fileMatches: matchedFiles
    };
  }

  const finalHtml = buildHtmlForRow(enrichedRow, matchedFiles).html;
  console.log('final');
  console.log(finalHtml);
  await updateHubSpotEngagement(finalHtml, enrichedRow, matchedFiles);

  // Update DB timestamp only after HubSpot succeeds.
  await updateMessageTimestamp(db,row.message_id);

  return {
    status: "updated",
    htmlLength: finalHtml.length,
    bodySource: buildHtmlForRow(enrichedRow, matchedFiles).bodySource,
    hasDbAttachments: hasAttachmentLinks(finalHtml),
    hasEnglish,
    contactName: contactInfo.name,
    contactNameSource: contactInfo.source,
    searchTerms,
    fileMatches: matchedFiles
  };
}

async function main() {
  const argv = minimist(process.argv.slice(2), {
    boolean: ["apply", "process-all"],
    string: ["since", "status", "thread-id", "message-id", "min-thread-id", "contact-name", "file-path"],
    default: {
      limit: 50,
      delay: 300
    }
  });

  if (!HUBSPOT_TOKEN) {
    throw new Error("HUBSPOT_ACCESS_TOKEN is required");
  }

  const db = loadDb();
  const rows = await getCandidateRows(db, argv);
  const mode = argv.apply ? "APPLY" : "DRY RUN";

  console.log(`[repair-hubspot-email-bodies] ${mode}: ${rows.length} candidate(s)`);

  let updated = 0;
  let skipped = 0;
  let failed = 0;

  for (const row of rows) {
    try {
      const result = await processRow(row, argv,db);
      if (result.status === "updated") updated++;
      if (result.status === "skipped") skipped++;

      console.log(
        JSON.stringify({
          status: result.status,
          reason: result.reason,
          thread_id: row.thread_id,
          message_id: row.message_id,
          engagement_id: row.hubspot_engagement_id,
          contact_email: row.contact_email,
          contact_name: result.contactName,
          contact_name_source: result.contactNameSource,
          search_terms: result.searchTerms,
          language: row.language,
          html_length: result.htmlLength,
          body_source: result.bodySource,
          has_db_attachments: result.hasDbAttachments,
          has_english: result.hasEnglish,
          files: (result.fileMatches || []).map(item => ({
            id: item.file.id || item.file.fileId,
            name: fileName(item.file),
            created_at: fileCreatedAt(item.file),
            matched_term: item.term,
            score: item.score
          }))
        })
      );

      if (!argv["process-all"]) {
        console.log("[repair-hubspot-email-bodies] stopping after first candidate record; pass --process-all to continue");
        break;
      }
    } catch (err) {
      failed++;
      console.error(
        JSON.stringify({
          status: "failed",
          thread_id: row.thread_id,
          message_id: row.message_id,
          engagement_id: row.hubspot_engagement_id,
          error: (err.response && err.response.data) || err.message
        })
      );

      if (!argv["process-all"]) {
        console.log("[repair-hubspot-email-bodies] stopping after first candidate record; pass --process-all to continue");
        break;
      }
    }

    await sleep(Number(argv.delay || 300));
  }

  console.log(
    `[repair-hubspot-email-bodies] done updated=${updated} skipped=${skipped} failed=${failed} dry_run=${!argv.apply}`
  );

  if (typeof db.end === "function") {
    await db.end();
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error("[repair-hubspot-email-bodies] fatal:", (err.response && err.response.data) || err.stack || err.message);
    process.exit(1);
  });
}

