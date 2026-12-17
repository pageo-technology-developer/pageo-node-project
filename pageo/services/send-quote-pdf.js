const axios = require('axios');
const FormData = require('form-data');
const path = require('path');
const mime = require("mime-types");
const { generateDatasheet } = require("./generateattachements/datasheet.service");
const { generatePresentation } = require("./generateattachements/presentation.service");
const { generateQuotation } = require("./generateattachements/quotation.service");
const emailThreadService = require("./emailThreadService");
const {
  resolveResponseModules,
  ensureModularDocuments,
  selectModularDocuments
} = require("./modularResponseService");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;
const { flagContactForNewsUpdates } = require('../hubspot/writer');
const { generatePersonalizedEmail }= require('./claude.service');
const { isFirstEmail, generateCompleteEmail } = require('./emailGenerationPolicy');
const { applyEmailFont, resolveLanguageCode } = require('./language.service');
const {
  createGraphDraft,
  createGraphReplyDraft,
  resolveParentGraphMessageId
} = require('./graphService');
const { createInitialThread } = require('./emailThreadService');
const { FIELD_MAP } = require("../data/field-map");
const CONTACT_PROPERTIES = Object.keys(FIELD_MAP.contact || {});
const HS_BASE = 'https://api.hubapi.com';
const HS_HEADERS = {
  Authorization: `Bearer ${HUBSPOT_TOKEN}`
};

const MAX_EMAIL_ATTACHMENTS = 2;
const SUPPORTED_ATTACHMENT_TYPES = new Set([
  "datasheet",
  "presentation",
  "quotation"
]);

const DOCUMENT_PRIORITY = {
  quotation: 1,
  datasheet: 2,
  presentation: 3
};

const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

function extractMailboxEmail(value) {
  if (!value) {
    return null;
  }

  const emailMatch = String(value).trim().match(EMAIL_REGEX);
  return emailMatch?.[0]?.toLowerCase() || null;
}

function selectDocumentsForEmail(documents = [], modularPlan = null) {
  if (!Array.isArray(documents)) {
    return [];
  }

  if (modularPlan && (modularPlan.needs_quotation || modularPlan.needs_datasheet)) {
    return selectModularDocuments(documents, modularPlan, MAX_EMAIL_ATTACHMENTS).filter(
      (doc) => SUPPORTED_ATTACHMENT_TYPES.has(doc.type)
    );
  }

  return [...documents]
    .filter(doc => DOCUMENT_PRIORITY[doc.type] && SUPPORTED_ATTACHMENT_TYPES.has(doc.type))
    .sort((a, b) => (DOCUMENT_PRIORITY[a.type] || 99) - (DOCUMENT_PRIORITY[b.type] || 99))
    .slice(0, MAX_EMAIL_ATTACHMENTS);
}

async function generateDocumentAttachment(document, options = {}) {
  switch (document.type) {
    case "datasheet":
      return generateDatasheet(document, options);

    case "presentation":
      return generatePresentation(document, options);

    case "quotation":
      return generateQuotation(document, options);

    default:
      console.warn(`Unknown document type: ${document.type}`);
      return null;
  }
}

function ensureDocuments(aiEmail, modularPlan = null) {
  let sourceDocuments = Array.isArray(aiEmail.documents) ? aiEmail.documents : [];

  if (modularPlan && !aiEmail.initialOutreach) {
    sourceDocuments = ensureModularDocuments(aiEmail, modularPlan, {
      wordpressProducts: aiEmail.wordpressProducts || [],
      primaryProductSlug: aiEmail.primaryProductSlug
    });
  }

  let docs = selectDocumentsForEmail(sourceDocuments, modularPlan);

  if (!docs.length && aiEmail.initialOutreach && aiEmail.primaryProductSlug) {
    docs = [{
      type: "datasheet",
      productSlug: aiEmail.primaryProductSlug,
      datasheet: aiEmail.documents?.find(doc => doc.type === "datasheet")?.datasheet || {},
      filename: aiEmail.documents?.find(doc => doc.type === "datasheet")?.filename || null
    }];
  }

  return docs.map(doc => {
    if (doc?.type === "quotation") {
      return {
        ...doc,
        quotation: {
          ...(doc.quotation || {})
        }
      };
    }

    if (doc?.type !== "datasheet") {
      return doc;
    }

    const productSlug = doc.productSlug || aiEmail.primaryProductSlug || null;
    const datasheet = { ...(doc.datasheet || {}) };
    datasheet.productTranslation = {
      ...(aiEmail.productTranslation || {}),
      ...(datasheet.productTranslation || {})
    };

    return {
      ...doc,
      productSlug,
      datasheet
    };
  });
}

async function buildEmailAttachments(aiEmail, options = {}) {
  const modularPlan = options.modularPlan || null;
  const selectedDocuments = ensureDocuments(aiEmail, modularPlan).filter(
    (doc) => !(options.deferQuotationPdf && doc?.type === "quotation")
  );

  if (!selectedDocuments.length) {
    return [];
  }

  const files = [];

  for (const document of selectedDocuments) {
    try {
      const file = await generateDocumentAttachment(document, options);
      if (file) {
        files.push(file);
      }
    } catch (err) {
      console.error(
        `[send-quote-pdf] Failed to generate ${document.type} attachment:`,
        err.message
      );
    }
  }

  console.log("Generated files:", files.length);

  return files
    .filter(Boolean)
    .map(file => ({
      filename: file.filename,
      mimeType: file.mimeType,
      buffer: Buffer.isBuffer(file.buffer)
        ? file.buffer
        : Buffer.from(file.buffer)
    }));
}

async function uploadToHubSpot(buffer, filename, mimeOrFileType) {
  const fileBuffer = Buffer.isBuffer(buffer)
    ? buffer
    : Buffer.from(buffer || []);

  if (!fileBuffer.length) {
    throw new Error("HubSpot upload failed: empty file buffer");
  }

  const hint = String(mimeOrFileType || "").toLowerCase();
  let contentType;
  let extension = "";

  if (hint === "ppt" || hint.includes("presentation")) {
    contentType =
      "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    extension = ".pptx";
  } else if (hint === "pdf" || hint === "application/pdf") {
    contentType = "application/pdf";
    extension = ".pdf";
  } else if (hint.includes("/")) {
    contentType = mimeOrFileType;
    extension = mime.extension(contentType)
      ? `.${mime.extension(contentType)}`
      : "";
  } else {
    contentType = "application/octet-stream";
  }

  let safeName = String(filename || `upload-${Date.now()}`).trim() || `upload-${Date.now()}`;
  // Claude filenames omit extensions; HubSpot needs one to parse the part.
  if (extension && !/\.[a-z0-9]+$/i.test(safeName)) {
    safeName = `${safeName}${extension}`;
  } else if (!extension) {
    const fromName = mime.lookup(safeName);
    if (fromName) {
      contentType = fromName;
    }
  }

  if (safeName.toLowerCase().endsWith(".pptx")) {
    contentType =
      "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  } else if (safeName.toLowerCase().endsWith(".pdf")) {
    contentType = "application/pdf";
  }

  const form = new FormData();
  form.append("file", fileBuffer, {
    filename: safeName,
    contentType,
    knownLength: fileBuffer.length
  });
  form.append("fileName", safeName);
  form.append("folderPath", "/QuoteBuilder");
  form.append(
    "options",
    JSON.stringify({
      access: "PRIVATE",
      overwrite: false,
      duplicateValidationStrategy: "NONE",
      duplicateValidationScope: "ENTIRE_PORTAL"
    })
  );

  try {
    // Buffer the multipart body so axios 1.x does not corrupt the form-data stream.
    const body = form.getBuffer();
    const headers = {
      ...form.getHeaders(),
      Authorization: HS_HEADERS.Authorization,
      "Content-Length": body.length
    };

    const res = await axios.post(`${HS_BASE}/files/v3/files`, body, {
      headers,
      maxBodyLength: Infinity,
      maxContentLength: Infinity
    });

    const obj = res.data?.objects?.[0] || res.data;
    const url =
      obj?.url || obj?.defaultHostingUrl || obj?.requestUrl || obj?.absoluteUrl || null;
    return { raw: res.data, url, id: obj?.id || null };
  } catch (err) {
    const detail =
      err.response?.data?.message ||
      err.response?.data?.error ||
      err.message;
    console.error("[uploadToHubSpot] failed:", {
      filename: safeName,
      contentType,
      bytes: fileBuffer.length,
      status: err.response?.status,
      detail,
      data: err.response?.data
    });
    throw new Error("HubSpot upload failed: " + detail);
  }
}


function isEnglishLanguage(language = "") {
  return resolveLanguageCode(language) === "en";
}

const EMAIL_IN_TEXT_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

/**
 * Resolve HubSpot engagement "from" using the assigned agent.
 * Accepts:
 * - "Full Name - email@pageotech.com"
 * - plain email
 * - optional WordPress agent profile override
 */
async function resolveHubSpotSender(assignedAgent = null, agentDetails = null) {
  const raw = String(assignedAgent || "").trim();
  const emailMatch = raw.match(EMAIL_IN_TEXT_REGEX);
  const email =
    emailMatch?.[0]?.toLowerCase() ||
    process.env.HUBSPOT_SENDER_EMAIL ||
    "no-reply@example.com";

  let name = null;

  // Prefer explicit "Name - email" prefix.
  if (emailMatch && raw.includes("-")) {
    const beforeEmail = raw.slice(0, raw.indexOf(emailMatch[0])).replace(/[-–—]\s*$/, "").trim();
    if (beforeEmail) {
      name = beforeEmail;
    }
  }

  // Prefer WordPress agent profile when available.
  const profile = agentDetails?.data || agentDetails || null;
  if (profile?.display_name) {
    name = profile.display_name;
  } else if (profile?.native_name && !name) {
    name = profile.native_name;
  }

  // Lazy WordPress lookup if we only have email.
  if (!name && email && email.includes("@")) {
    try {
      const wordpressService = require("./wordpress.service");
      const agentResponse = await wordpressService.getAgentByEmail(email);
      const agent = agentResponse?.data || agentResponse;
      if (agent?.display_name) {
        name = agent.display_name;
      }
    } catch (err) {
      // Keep parsing/env fallbacks.
    }
  }

  if (!name) {
    name =
      process.env.HUBSPOT_SENDER_NAME ||
      email.split("@")[0] ||
      "Pageo";
  }

  return { email, name };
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

async function createEmailEngagement({
  contactId,
  contactEmail,
  ccEmails,
  ccContactIds = [],
  subject,
  bodyHtml,
  englishSubject = "",
  englishBody = "",
  language = "en",
  status = "DRAFT",
  assignedAgent = null,
  fromEmail = null,
  fromName = null,
  agentDetails = null,
  uploadedFiles = []
}) {
  const html = buildHubSpotEmailHtml({
    bodyHtml,
    englishSubject,
    englishBody,
    language
  });

  const sender =
    fromEmail && fromName
      ? { email: fromEmail, name: fromName }
      : await resolveHubSpotSender(assignedAgent, agentDetails);

  const attachmentIds = uploadedFiles
    .map(file => file.id)
    .filter(Boolean)
    .map(id => String(id));

  const contactIds = [...new Set([contactId, ...ccContactIds].filter(Boolean).map(Number))];
  const payload = {
    engagement: {
      active: true,
      type: "EMAIL",
      timestamp: Date.now()
    },
    associations: { contactIds },
       ...(attachmentIds.length > 0
    ? {
        attachments: attachmentIds.map(id => ({
          id: String(id)
        }))
      }
    : {}),
    metadata: {
      from: {
        email: sender.email,
        name: sender.name
      },
      to: [{ email: contactEmail }],
      ...(ccEmails && { cc: ccEmails.map(email => ({ email })) }),
      subject: subject || "Email",
      html,
      status,
      ...(attachmentIds.length > 0
        ? {
            attachments: attachmentIds.map(id => ({ id }))
          }
        : {})
    }
  };

  const res = await axios.post(
    `${HS_BASE}/engagements/v1/engagements`,
    payload,
    { headers: HS_HEADERS }
  );

  return res.data;
}

async function updateEmailEngagement({
  engagementId,
  contactId,
  contactEmail,
  ccEmails,
  ccContactIds = [],
  subject,
  bodyHtml,
  englishSubject = "",
  englishBody = "",
  language = "en",
  status = "SENT",
  assignedAgent = null,
  fromEmail = null,
  fromName = null,
  agentDetails = null
}) {
  if (!engagementId) {
    throw new Error("HubSpot engagement ID is required for update");
  }

  const html = buildHubSpotEmailHtml({
    bodyHtml,
    englishSubject,
    englishBody,
    language
  });

  const sender =
    fromEmail && fromName
      ? { email: fromEmail, name: fromName }
      : await resolveHubSpotSender(assignedAgent, agentDetails);

  const contactIds = [...new Set([contactId, ...ccContactIds].filter(Boolean).map(Number))];
  const payload = {
    engagement: {
      active: true,
      type: "EMAIL",
      timestamp: Date.now()
    },
    associations: contactIds.length ? { contactIds } : undefined,
    metadata: {
      from: {
        email: sender.email,
        name: sender.name
      },
      to: contactEmail ? [{ email: contactEmail }] : undefined,
      ...(ccEmails && { cc: ccEmails.map(email => ({ email })) }),
      subject: subject || "Email",
      html,
      status
    }
  };

  // Remove undefined association/to fields so HubSpot does not clear them.
  if (!payload.associations) delete payload.associations;
  if (!payload.metadata.to) delete payload.metadata.to;

  const res = await axios.put(
    `${HS_BASE}/engagements/v1/engagements/${engagementId}`,
    payload,
    { headers: HS_HEADERS }
  );

  return res.data;
}

/**
 * Create HubSpot engagement once for a draft, or return existing ID (idempotent).
 */
async function ensureDraftHubSpotEngagement({
  existingEngagementId = null,
  contactId,
  contactEmail,
  subject,
  bodyHtml,
  englishSubject = "",
  englishBody = "",
  language = "en",
  assignedAgent = null,
  agentDetails = null,
  uploadedFiles = []
}) {
  if (existingEngagementId) {
    return {
      engagementId: existingEngagementId,
      created: false,
      data: null
    };
  }

  if (!contactId || !contactEmail) {
    return { engagementId: null, created: false, data: null };
  }

  const data = await createEmailEngagement({
    contactId,
    contactEmail,
    subject,
    bodyHtml,
    englishSubject: isEnglishLanguage(language) ? "" : englishSubject,
    englishBody: isEnglishLanguage(language) ? "" : englishBody,
    language,
    status: "DRAFT",
    assignedAgent,
    agentDetails,
    uploadedFiles
  });

  const engagementId = data?.engagement?.id || null;
  return { engagementId, created: Boolean(engagementId), data };
}

async function getContactByEmail(email) {
 
  const response = await axios.post(
    'https://api.hubapi.com/crm/v3/objects/contacts/search',
    {
      filterGroups: [{
        filters: [{
          propertyName: 'email',
          operator: 'EQ',
          value: email
        }]
      }],
       properties: [
            ...new Set([
              ...CONTACT_PROPERTIES,
              "backfill_status",
              "first_email_sent",
              "hs_country_region_code"
            ])
          ],
    },
    {
      headers: {
        Authorization: `Bearer ${HUBSPOT_TOKEN}`
      }
    }
  );
 
  return response.data.results?.[0];
}

// CLI runner
if (require.main === module) {
  (async () => {
    const argv = require('minimist')(process.argv.slice(2));
    const email = argv.email || argv.e || process.env.TARGET_EMAIL;
    const templateId = argv.template || argv.t || process.env.QUOTE_TEMPLATE_ID || '6668';
    const subject = argv.subject || argv.s || `Quote Proposal for ${email}`;
    const fileType = argv.fileType || argv.f || 'pdf';
    if (!email) {
      console.error('Usage: node send-quote-pdf.js --email=you@domain.tld [--template=6668]');
      process.exit(2);
    }

//     try {
//     res=await sendQuoteToContact({
//   email,
//   templateId,
//   subject,
//   fileType
// });

//       console.log('Done:', { contactId: res.contactId, fileUrl: res.fileUrl, engagementId: res.engagement?.engagement?.id });
//     } catch (err) {
//       console.error('Error:', err.message || err);
//       process.exit(1);
//     }
(async () => {

const result = await sendQuoteViaGraph({
    email: 'wlawson@amerijet.com',
   //email: 'pageo@yopmail.com',
    templateName: 'quote',
   // sender: 'helin.saar@pageotech.com'
});

//console.log(result);
})();


  })();
}

async function sendQuoteViaGraph({
  email,
  sender,
  threadId = null,
  messageId = null,
  internetMessageId = null,
  language = null,
  existingThreadId = null,
  ccEmails = []
}) {

  const contact = await getContactByEmail(email);//email
  if (!contact?.id) {
    throw new Error(`Contact not found: ${email}`);
  }

  const requestedSender = sender;
  const threadSender = extractMailboxEmail(requestedSender);
  const contactAssignedSender = extractMailboxEmail(
    contact.properties.email_agente_assegnato_contatti
  );
  sender =
    threadSender ||
    contactAssignedSender ||
    extractMailboxEmail(process.env.GRAPH_SENDER) ||
    extractMailboxEmail(process.env.HUBSPOT_SENDER_EMAIL) ||
    "";

  if (!sender) {
    throw new Error(
      "Unable to resolve sender mailbox (thread sender and assigned agent mailbox are empty)"
    );
  }
 // console.log("Resolved Sender:", sender);

  contact.properties = {
    ...contact.properties,
    email_agente_assegnato_contatti:
      requestedSender ||
      contact.properties.email_agente_assegnato_contatti,
    hs_language: language || contact.properties.hs_language
  };

  const initialOutreach = isFirstEmail(contact.properties);
  let replyClassification = null;
  let modularPlan = null;

  // Subsequent emails: load multi-label reply intents for modular generation.
  if (!initialOutreach && (threadId || existingThreadId)) {
    try {
      const replyIntentService = require("./replyIntentService");
      const replyReview = await replyIntentService.ensureThreadReplyClassification(
        threadId || existingThreadId,
        { classifyIfMissing: true }
      );
      replyClassification = {
        intent: replyReview.intent,
        intents: replyReview.intents || [replyReview.intent],
        confidence: replyReview.confidence,
        intent_scores: replyReview.intent_scores || {},
        reply_context: replyReview.extracted?.reply_context || ""
      };
      modularPlan = resolveResponseModules(replyClassification);
    } catch (err) {
      console.warn(
        "[sendQuoteViaGraph] Reply intent classification unavailable:",
        err.message
      );
    }
  }
  
  let draft;
  const aiEmail = await generateCompleteEmail(generatePersonalizedEmail, contact, {
    threadId,
    sender,
    replyClassification,
    modularPlan
  });
  aiEmail.initialOutreach = initialOutreach;
  aiEmail.replyClassification = replyClassification;
  aiEmail.modularPlan = modularPlan;
  const contentLanguage = aiEmail.language || "en";

const isThankYouOnly = aiEmail.shouldContact === false;

// Negative qualification: still send a courtesy thank-you (no sales attachments),
// and flag the lead in HubSpot for periodic news / updates emails.
let attachments = [];
if (!isThankYouOnly) {
  attachments = await buildEmailAttachments(aiEmail, {
    customer: contact.properties,
    language: contentLanguage,
    tranlatedtitledesc: aiEmail.productTranslation,
    wordpressProducts: aiEmail.wordpressProducts || [],
    modularPlan: aiEmail.modularPlan || modularPlan,
    // Reply drafts keep datasheets. The quotation PDF is created later from Draft Emails.
    deferQuotationPdf: Boolean(threadId)
  });
}

console.log('attachments created====>');
console.log(attachments);

const uploadedFiles = [];
if (attachments?.length) {
for (const attachment of attachments) {
  const upload = await uploadToHubSpot(
    attachment.buffer,
    attachment.filename,
    attachment.mimeType
  );

  uploadedFiles.push({
    name: attachment.filename,
    url:
      upload.url ||
      upload?.raw?.objects?.[0]?.requestUrl ||
      null,
    id:
      upload.id ||
      upload?.raw?.objects?.[0]?.id ||
      null
  });
}
}

const links = uploadedFiles
  .map(f => `<li><a href="${f.url}">${f.name}</a></li>`)
  .join("");

  console.log(links);

const bodyHtml = uploadedFiles.length
  ? `
<p>${aiEmail.body}</p>

<p>Attachments:</p>

<ul>
${links}
</ul>
`
  : `<p>${aiEmail.body}</p>`;
 
const graphAttachments = attachments.map(a => ({
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: a.filename,
    contentType: a.mimeType,
    contentBytes: a.buffer.toString("base64")
}));

const englishSubject = isEnglishLanguage(contentLanguage)
  ? ""
  : (aiEmail.englishSubject || aiEmail.englishEmail?.subject || "");
const englishBody = isEnglishLanguage(contentLanguage)
  ? ""
  : (aiEmail.englishBody || aiEmail.englishEmail?.body || "");

let hubspotEngagementId = null;
console.log(bodyHtml);
console.log("Original bodyHtml length:", bodyHtml?.length ?? 0);
try {
  const ensured = await ensureDraftHubSpotEngagement({
    contactId: contact.id,
    contactEmail: email,
    subject: aiEmail.subject,
    bodyHtml,
    englishSubject,
    englishBody,
    language: contentLanguage,
    assignedAgent: sender || contact.properties?.email_agente_assegnato_contatti,
    uploadedFiles
  });
  hubspotEngagementId = ensured.engagementId;
} catch (err) {
  console.warn(
    "[sendQuoteViaGraph] Failed to create HubSpot draft engagement:",
    err.message
  );
}

if (isThankYouOnly) {
  try {
    await flagContactForNewsUpdates(contact.id);
  } catch (err) {
    console.warn(
      "[sendQuoteViaGraph] Failed to flag HubSpot news/updates contact:",
      err.message
    );
  }
}

  if (threadId) {
    const parentGraphId = await resolveParentGraphMessageId({
      sender,
      graphMessageId: messageId,
      internetMessageId
    });

    draft = await createGraphReplyDraft({
      sender,
      messageId: parentGraphId,
      html: aiEmail.body,
      language: contentLanguage,
      attachments: graphAttachments,
      ccEmails
    });

    const thread = await emailThreadService.getThreadById(threadId);
    if (
      thread?.provider_thread_id &&
      draft?.conversationId &&
      draft.conversationId !== thread.provider_thread_id
    ) {
      console.warn(
        `[sendQuoteViaGraph] Reply draft conversationId (${draft.conversationId}) differs from thread provider_thread_id (${thread.provider_thread_id})`
      );
    }
  } else {
    //recipient: 'pageo.technology@gmail.com',//email
    draft = await createGraphDraft({
      sender,
     recipient:email,
      subject: aiEmail.subject,
      html: aiEmail.body,
      language: contentLanguage,
      attachments: graphAttachments,
      ccEmails
    });
  }

  // Always return Outlook link from Graph, even if DB write fails
  let threadRecord = null;
  try {
    if (threadId) {

    threadRecord = await emailThreadService.addDraftToExistingThread({
        threadId,
        draft,
        sender,
        recipient: email,
        hubspotEngagementId,
        englishSubject: englishSubject || null,
        englishBody: englishBody || null
    });
  } else if (existingThreadId) {
    threadRecord = await emailThreadService.replaceThreadDraft({
      threadId: existingThreadId,
      draft,
      sender,
      recipient: email,
      assignedAgent: sender,
      language: contentLanguage,
      hubspotEngagementId,
      englishSubject: englishSubject || null,
      englishBody: englishBody || null
    });
  } else {
    console.log('Create Initial Thread');
        const hubspotCompanyId =
          contact.properties?.associatedcompanyid || null;
        let companyName = contact.properties?.company || null;
        if (
          hubspotCompanyId &&
          !(companyName && String(companyName).trim())
        ) {
          try {
            const { getCompanyNameById } = require("../hubspot/writer");
            companyName = await getCompanyNameById(hubspotCompanyId);
          } catch (err) {
            console.warn(
              `[sendQuoteViaGraph] Could not resolve company name for ${hubspotCompanyId}:`,
              err.message
            );
          }
        }
        threadRecord = await createInitialThread({
          draft,
          sender,
          recipient: email,
          hubspotContactId: contact.id,
          hubspotCompanyId,
          assignedAgent: sender,
          language: contentLanguage,
          companyName,
          hubspotEngagementId,
          englishSubject: englishSubject || null,
          englishBody: englishBody || null,
          source_thread_id:contact.source_thread_id || null,
          source_contact_id:contact.source_contact_id || null,
        });
      }

    if (hubspotEngagementId && (threadRecord?.threadId || threadId)) {
      await emailThreadService.setThreadHubSpotEngagement(
        threadRecord?.threadId || threadId,
        hubspotEngagementId
      );
    }

    if (threadId && threadRecord?.messageId) {
      try {
        const quotationService = require("./quotationService");
        await quotationService.recordDraftRequirement({
          messageId: threadRecord.messageId,
          classification: replyClassification,
          modularPlan
        });
      } catch (requirementError) {
        console.warn(
          "[sendQuoteViaGraph] Could not store quotation requirement:",
          requirementError.message
        );
      }
    }
  } catch (err) {
    console.error(
      "[sendQuoteViaGraph] Failed to persist thread in WP DB:",
      err.message
    );
  }

  // First outreach only: create the draft, then send it immediately.
  // Replies (threadId set) stay drafts until their own send path.
  // Alternate-contact emails (ccEmails present) remain drafts.
let sendResult = null;

const isAlternateContactEmail =
    Array.isArray(ccEmails) && ccEmails.length > 0;

if (initialOutreach && !threadId && !isAlternateContactEmail) {
    if (!threadRecord?.threadId || !draft?.id) {
        throw new Error(
            "First email draft was created but could not be sent because the thread was not saved"
        );
    }

    const { sendThreadDraft } = require("./emailSendService");

    sendResult = await sendThreadDraft(threadRecord.threadId, {
        expectedGraphMessageId: draft.id
    });
}


  return {
    success: true,
    thankYouOnly: isThankYouOnly,
    newsUpdatesFlagged: isThankYouOnly,
    threadId: threadRecord?.threadId || null,
    messageId: threadRecord?.messageId || null,
    webLink: sendResult?.web_link || threadRecord?.webLink || null,
    conversationId: draft.conversationId || null,
    graphMessageId: sendResult?.graph_message_id || draft.id || null,
    hubspotEngagementId: sendResult?.hubspot_engagement_id || hubspotEngagementId,
    dbSaved: Boolean(threadRecord),
    sent: Boolean(sendResult),
    sending: sendResult,
    ccEmails: Array.isArray(ccEmails) ? ccEmails : []
  };
}

module.exports = {
  createEmailEngagement,
  updateEmailEngagement,
  ensureDraftHubSpotEngagement,
  buildHubSpotEmailHtml,
  isEnglishLanguage,
  resolveHubSpotSender,
  sendQuoteViaGraph
};
