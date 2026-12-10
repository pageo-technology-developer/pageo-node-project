const axios = require("axios");
const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const { FIELD_MAP } = require("../data/field-map");
const { sendQuoteViaGraph, createEmailEngagement } = require("./send-quote-pdf");
const emailThreadService = require("./emailThreadService");
const {
  deleteDraftMessage,
  createGraphReplyDraft,
  resolveParentGraphMessageId
} = require("./graphService");
const { deleteEngagement }= require("../scripts/removeemailhubspot");
const { hasEmailContent } = require("./emailGenerationPolicy");

const HS_BASE = "https://api.hubapi.com";
const HS_HEADERS = {
  Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}`,
  "Content-Type": "application/json"
};

const LEAD_REVIEW_STATUS = {
  PENDING_REVIEW: "PENDING_REVIEW",
  APPROVED: "APPROVED",
  DRAFT_GENERATED: "DRAFT_GENERATED",
  SENT: "SENT",
  REQUIRES_CORRECTION: "REQUIRES_CORRECTION"
};

const MIN_ENRICHMENT_SCORE = 60;

const LEAD_REVIEW_PROPERTIES = [
  ...new Set([
    ...Object.keys(FIELD_MAP.contact || {}),
    "backfill_status",
    "first_email_sent",
    "lead_review_status",
    "pageo_agent_manual",
    "pageo_language_manual",
    "hs_country_region_code",
    "associatedcompanyid"
  ])
];

const COMPANY_PROPERTIES = Object.keys(FIELD_MAP.company || {});

function clean(value) {
  return typeof value === "string" ? value.trim() : "";
}

function isFirstEmailSent(props) {
  const value = clean(props?.first_email_sent).toLowerCase();
  return value === "yes" || value === "done";
}

function resolveEffectiveAssignment(props = {}) {
  const agent =
    clean(props.pageo_agent_manual) ||
    clean(props.email_agente_assegnato_contatti) ||
    null;
  const language =
    clean(props.pageo_language_manual) ||
    clean(props.hs_language) ||
    null;

  return { agent, language };
}

function isEligibleForLeadReview(props = {}) {
  const score = Number(props.enrichment_score);
  const { agent, language } = resolveEffectiveAssignment(props);

  return (
    props.backfill_status === "complete" &&
    Number.isFinite(score) &&
    score >= MIN_ENRICHMENT_SCORE &&
    Boolean(agent) &&
    Boolean(language)
    // &&    !isFirstEmailSent(props)
  );
}

function formatContactSummary(contact) {
  const props = contact.properties || {};
  const { agent, language } = resolveEffectiveAssignment(props);

  return {
    hubspot_contact_id: contact.id,
    email: props.email || null,
    firstname: props.firstname || null,
    lastname: props.lastname || null,
    company: props.company || null,
    jobtitle: props.jobtitle || null,
    country: props.country || null,
    enrichment_score: props.enrichment_score || null,
    backfill_status: props.backfill_status || null,
    lead_review_status: props.lead_review_status || null,
    first_email_sent: props.first_email_sent || null,
    assigned_agent: props.email_agente_assegnato_contatti || null,
    language: props.hs_language || null,
    pageo_agent_manual: props.pageo_agent_manual || null,
    pageo_language_manual: props.pageo_language_manual || null,
    effective_agent: agent,
    effective_language: language,
    market_areas: props.market_areas_contatti || null,
    services: props.services_contatti || null,
    products: props.prodotti_contatti || null,
    eligible: isEligibleForLeadReview(props)
  };
}

async function patchHubSpotContact(contactId, properties) {
  const cleanProperties = Object.fromEntries(
    Object.entries(properties).filter(
      ([, value]) => value !== null && value !== undefined
    )
  );
  console.log('after');

  if (!Object.keys(cleanProperties).length) {
    return null;
  }

  console.log('after');

  const response = await axios.patch(
    `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
    { properties: cleanProperties },
    { headers: HS_HEADERS, timeout: 30000 }
  );

  return response.data;
}

async function getHubSpotContact(contactId) {
  const response = await axios.get(
    `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
    {
      params: { properties: LEAD_REVIEW_PROPERTIES.join(",") },
      headers: HS_HEADERS,
      timeout: 30000
    }
  );

  return response.data;
}

async function getCompanyContext(contactId) {
  try {
    const assoc = await axios.get(
      `${HS_BASE}/crm/v3/objects/contacts/${contactId}/associations/companies`,
      { headers: HS_HEADERS, timeout: 30000 }
    );

    if (!assoc.data.results?.length) {
      return null;
    }

    const companyId = assoc.data.results[0].id;
    const company = await axios.get(
      `${HS_BASE}/crm/v3/objects/companies/${companyId}`,
      {
        params: { properties: COMPANY_PROPERTIES.join(",") },
        headers: HS_HEADERS,
        timeout: 30000
      }
    );

    return {
      hubspot_company_id: companyId,
      ...company.data.properties
    };
  } catch (err) {
    console.warn(
      `[leadReviewService] Company context missing for contact ${contactId}:`,
      err.message
    );
    return null;
  }
}

async function findThreadForContact(hubspotContactId) {
  const db = require("../../config/database");
  const [rows] = await db.execute(
    `
    SELECT id, status, assigned_agent, language, subject, last_activity
    FROM avr_email_threads
    WHERE hubspot_contact_id = ?
    ORDER BY updated_at DESC, id DESC
    LIMIT 1
    `,
    [hubspotContactId]
  );

  if (!rows[0]) {
    return null;
  }

  const draft = await emailThreadService.getLatestDraftMessageForThread(rows[0].id);

  return {
    thread_id: rows[0].id,
    status: rows[0].status,
    assigned_agent: rows[0].assigned_agent,
    language: rows[0].language,
    subject: rows[0].subject,
    last_activity: rows[0].last_activity,
    draft_message_id: draft?.id || null,
    draft_web_link: draft?.draft_web_link || draft?.web_link || null
  };
}

async function listEligibleContacts({
  limit = 50,
  after = null,
    page = 1,
  status = LEAD_REVIEW_STATUS.PENDING_REVIEW,
    search = "",
  agent = ""
} = {}) {
  const pageSize = Math.min(Math.max(Number(limit) || 20, 1), 100);
const currentPage = Math.max(Number(page) || 1, 1);
  const filters = [
    {
      propertyName: "backfill_status",
      operator: "EQ",
      value: "complete"
    },
    {
      propertyName: "enrichment_score",
      operator: "GTE",
      value: String(MIN_ENRICHMENT_SCORE)
    },
    // {
    //   propertyName: "first_email_sent",
    //   operator: "NOT_HAS_PROPERTY"
    // },
    {
      propertyName: "first_email_sent",
      operator: "EQ",
      value: "no"
    },
  {
  propertyName: "createdate",
  operator: "GTE",
  value: String(Date.now() - (15 * 24 * 60 * 60 * 1000))
}
  ];

  if (status) {
    filters.push({
      propertyName: "lead_review_status",
      operator: "EQ",
      value: status
    });
  }
  if (agent) {
  filters.push({
    propertyName: "email_agente_assegnato_contatti",
    operator: "CONTAINS_TOKEN",
    value: agent.trim()
  });
}

  const body = {
    filterGroups: [{ filters }],
    sorts: [{ propertyName: "createdate", direction: "DESCENDING" }],
    properties: LEAD_REVIEW_PROPERTIES,
    limit: pageSize
  };

  if (search) {
  body.query = search;
}

  if (after) {
    body.after = String(after);
  }

  console.log(
  'HubSpot Search Request:',
  JSON.stringify(body, null, 2)
);
console.log(body);
  const response = await axios.post(
    `${HS_BASE}/crm/v3/objects/contacts/search`,
    body,
    { headers: HS_HEADERS, timeout: 60000 }
  );

  const contacts = (response.data.results || [])
    .map(formatContactSummary)
    .filter((contact) => contact.eligible);

 return {
  leads: contacts,
  pagination: {
    total: response.data.total || 0,
    per_page: pageSize,
    page: currentPage,
    pages: Math.ceil((response.data.total || 0) / pageSize),
    next: response.data.paging?.next?.after || null
  }
};
}

async function getContactDetail(hubspotContactId) {
  const contact = await getHubSpotContact(hubspotContactId);
  const [company, thread] = await Promise.all([
    getCompanyContext(hubspotContactId),
    findThreadForContact(hubspotContactId)
  ]);

  return {
    lead: formatContactSummary(contact),
    company,
    thread
  };
}

async function saveManualOverrides(hubspotContactId, { agent, language } = {}) {
  const properties = {};

  if (agent !== undefined) {
    properties.pageo_agent_manual = clean(agent) || "";
    properties.email_agente_assegnato_contatti = clean(agent) || "";
  }
  if (language !== undefined) {
    properties.pageo_language_manual = clean(language) || "";
    properties.hs_language = clean(language) || "";
  }

  if (!Object.keys(properties).length) {
    throw new Error("Provide agent and/or language to save");
  }
console.log(hubspotContactId);
  await patchHubSpotContact(hubspotContactId, properties);
  return getContactDetail(hubspotContactId);
}

/**
 * Update agent/language on the thread + HubSpot contact.
 * Existing messages keep the previous agent/language (snapshotted) under the same thread.
 */
async function updateThreadAssignment(threadId, { agent, language } = {}) {
  const nextAgent = agent !== undefined ? clean(agent) : undefined;
  const nextLanguage = language !== undefined ? clean(language) : undefined;

  if (nextAgent === undefined && nextLanguage === undefined) {
    throw new Error("Provide agent and/or language");
  }

  const dbResult = await emailThreadService.updateThreadAssignment(threadId, {
    agent: nextAgent,
    language: nextLanguage
  });

  let hubspot = null;
  let hubspotError = null;
  const contactId = dbResult.hubspot_contact_id;

  if (contactId) {
    try {
      const properties = {};
      if (nextAgent !== undefined) {
        properties.pageo_agent_manual = nextAgent || "";
        properties.email_agente_assegnato_contatti = nextAgent || "";
      }
      if (nextLanguage !== undefined) {
        properties.pageo_language_manual = nextLanguage || "";
        properties.hs_language = nextLanguage || "";
      }
      hubspot = await patchHubSpotContact(contactId, properties);
    } catch (err) {
      hubspotError = err.message;
      console.warn(
        `[leadReviewService] HubSpot assignment update failed for contact ${contactId}:`,
        err.message
      );
    }
  }

  return {
    success: true,
    thread_id: dbResult.thread_id,
    previous: dbResult.previous,
    current: dbResult.current,
    messages_preserved: true,
    hubspot_contact_id: contactId,
    hubspot_updated: Boolean(hubspot),
    hubspot_error: hubspotError
  };
}

async function approveAndGenerate(hubspotContactId) {
  const contact = await getHubSpotContact(hubspotContactId);
  const props = contact.properties || {};

  if (!isEligibleForLeadReview(props)) {
    throw new Error("Contact is not eligible for lead review draft generation");
  }

  const reviewStatus = clean(props.lead_review_status);
  if (
    reviewStatus &&
    ![LEAD_REVIEW_STATUS.PENDING_REVIEW, LEAD_REVIEW_STATUS.APPROVED].includes(
      reviewStatus
    )
  ) {
    throw new Error(
      `Contact lead_review_status must be PENDING_REVIEW or APPROVED (current: ${reviewStatus})`
    );
  }

  const { agent, language } = resolveEffectiveAssignment(props);
  if (!agent || !language) {
    throw new Error("Effective agent and language are required before generating");
  }

  if (!props.email) {
    throw new Error("Contact has no email address");
  }

  await patchHubSpotContact(hubspotContactId, {
    lead_review_status: LEAD_REVIEW_STATUS.APPROVED
  });

  const existingThread = await findThreadForContact(hubspotContactId);

  const result = await sendQuoteViaGraph({
    email: props.email,
    sender: agent,
    language,
    existingThreadId: existingThread?.thread_id || null
  });

  await patchHubSpotContact(hubspotContactId, {
    lead_review_status: LEAD_REVIEW_STATUS.DRAFT_GENERATED
  });

  const detail = await getContactDetail(hubspotContactId);

  return {
    success: true,
    lead_review_status: LEAD_REVIEW_STATUS.DRAFT_GENERATED,
    generation: result,
    ...detail
  };
}

function normalizeManualBodyHtml(body) {
  const text = String(body || "").trim();
  if (!text) return "";
  if (/<[a-z][\s\S]*>/i.test(text)) return text;
  return `<p>${text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>")}</p>`;
}

async function regenerateDraft(messageId) {
  const message = await emailThreadService.getMessageById(messageId);
//console.log(message);
  if (!message) {
    throw new Error("Draft message not found");
  }

  if (message.status !== "DRAFT" || message.direction !== "OUTGOING") {
    throw new Error("Only outgoing draft messages can be regenerated");
  }

  const thread = await emailThreadService.getThreadById(message.thread_id);
  if (!thread) {
    throw new Error("Thread not found for draft message");
  }

  if (!thread.hubspot_contact_id) {
    throw new Error("Thread is not linked to a HubSpot contact");
  }

  // const contact = await getHubSpotContact(thread.hubspot_contact_id);
  // const { agent, language } = resolveEffectiveAssignment(contact.properties || {});
  const agent=thread.assigned_agent;
  const language=thread.language;
  const engagementId=thread.hubspot_engagement_id;
  console.log("Starts Here--->");
  console.log('engagementID'+engagementId);
  console.log (thread);
  console.log (message);
  if (!agent || !language) {
    throw new Error("Effective agent and language are required to regenerate");
  }

  const senderMailbox =
    clean(thread.assigned_agent).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ||
    agent.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];

  if (senderMailbox && message.graph_message_id) {
    try {

      await deleteEngagement(engagementId, thread.hubspot_contact_id, message.graph_message_id);
      await deleteDraftMessage(senderMailbox, message.graph_message_id);
    } catch (err) {
      console.warn(
        `[leadReviewService] Failed to delete Outlook draft ${message.graph_message_id}:`,
        err.message
      );
    }
  }

  await emailThreadService.supersedeDraftMessage(message.id);

  const result = await sendQuoteViaGraph({
    email: thread.contact_email,
    sender: agent,
    language,
    existingThreadId: thread.id
  });

  return {
    success: true,
    thread_id: thread.id,
    replaced_message_id: message.id,
    generation: result
  };
}

/**
 * Create a new manual reply draft on a thread after an inbound reply.
 * Does not delete/recreate an existing draft. No Claude / AI.
 *
 * Body: { subject: string, body: string (HTML or plain text) }
 */
async function createManualDraft(threadId, { subject, body } = {}) {
  const subjectText = String(subject || "").trim();
  const bodyHtml = normalizeManualBodyHtml(body);

  if (!hasEmailContent({ subject: subjectText, body: bodyHtml })) {
    throw new Error("subject and body are required");
  }

  const thread = await emailThreadService.getThreadById(Number(threadId));
  if (!thread) {
    throw new Error("Thread not found");
  }

  if (!thread.contact_email) {
    throw new Error("Thread has no contact email");
  }

  const agent = thread.assigned_agent;
  const language = thread.language || "en";

  if (!agent) {
    throw new Error("Assigned agent is required for manual draft");
  }

  const senderMailbox =
    clean(thread.assigned_agent).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ||
    clean(agent).match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0];

  if (!senderMailbox) {
    throw new Error("Unable to resolve sender mailbox for manual draft");
  }

  const parentMessage = await emailThreadService.getReplyParentMessage(thread.id);
  if (!parentMessage) {
    throw new Error("No reply/parent message found to draft against");
  }

  const parentGraphId = await resolveParentGraphMessageId({
    sender: senderMailbox,
    graphMessageId: parentMessage.graph_message_id,
    internetMessageId: parentMessage.internet_message_id
  });

  const draft = await createGraphReplyDraft({
    sender: senderMailbox,
    messageId: parentGraphId,
    html: bodyHtml,
    language,
    subject: subjectText,
    attachments: []
  });

  let hubspotEngagementId = null;
  if (thread.hubspot_contact_id) {
    try {
      const engagement = await createEmailEngagement({
        contactId: thread.hubspot_contact_id,
        contactEmail: thread.contact_email,
        subject: subjectText,
        bodyHtml,
        language,
        status: "DRAFT",
        assignedAgent: agent || senderMailbox
      });
      hubspotEngagementId = engagement?.engagement?.id || null;
    } catch (err) {
      console.warn(
        "[leadReviewService] Failed to create HubSpot draft engagement for manual draft:",
        err.message
      );
    }
  }

  const threadRecord = await emailThreadService.addDraftToExistingThread({
    threadId: thread.id,
    draft,
    sender: senderMailbox,
    recipient: thread.contact_email,
    hubspotEngagementId,
    englishSubject: null,
    englishBody: null
  });

  if (hubspotEngagementId) {
    await emailThreadService.setThreadHubSpotEngagement(
      thread.id,
      hubspotEngagementId
    );
  }

  return {
    success: true,
    mode: "manual",
    thread_id: thread.id,
    message_id: threadRecord?.messageId || null,
    graph_message_id: draft?.id || null,
    web_link: draft?.webLink || threadRecord?.webLink || null,
    subject: draft?.subject || subjectText,
    hubspot_engagement_id: hubspotEngagementId
  };
}

async function markSentCorrection(messageId) {
  const message = await emailThreadService.getMessageById(messageId);

  if (!message) {
    throw new Error("Message not found");
  }

  if (message.status !== "SENT" || message.direction !== "OUTGOING") {
    throw new Error("Only sent outgoing messages can be marked for correction");
  }

  await emailThreadService.markMessageRequiresCorrection(message.id);

  const thread = await emailThreadService.getThreadById(message.thread_id);
  if (thread?.hubspot_contact_id) {
    await patchHubSpotContact(thread.hubspot_contact_id, {
      lead_review_status: LEAD_REVIEW_STATUS.REQUIRES_CORRECTION
    });
  }

  return {
    success: true,
    message_id: message.id,
    thread_id: message.thread_id,
    status: "REQUIRES_CORRECTION",
    lead_review_status: LEAD_REVIEW_STATUS.REQUIRES_CORRECTION
  };
}

async function markLeadReviewSent(hubspotContactId) {
  if (!hubspotContactId) {
    return;
  }

  const contact = await getHubSpotContact(hubspotContactId);
  const props = contact.properties || {};
  const updates = {};

  if (props.lead_review_status === LEAD_REVIEW_STATUS.DRAFT_GENERATED) {
    updates.lead_review_status = LEAD_REVIEW_STATUS.SENT;
  }

  if (!isFirstEmailSent(props)) {
    updates.first_email_sent = "yes";
  }

  if (Object.keys(updates).length) {
    await patchHubSpotContact(hubspotContactId, updates);
  }
}

module.exports = {
  LEAD_REVIEW_STATUS,
  listEligibleContacts,
  getContactDetail,
  saveManualOverrides,
  updateThreadAssignment,
  approveAndGenerate,
  regenerateDraft,
  createManualDraft,
  markSentCorrection,
  markLeadReviewSent,
  resolveEffectiveAssignment,
  isEligibleForLeadReview
};
