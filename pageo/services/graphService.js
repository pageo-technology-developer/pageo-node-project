const axios = require("axios");
const path = require("path");

const { applyEmailFont } = require("./language.service");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";

const MESSAGE_SELECT_FIELDS = [
  "id",
  "conversationId",
  "internetMessageId",
  "subject",
  "from",
  "toRecipients",
  "ccRecipients",
  "receivedDateTime",
  "sentDateTime",
  "createdDateTime",
  "lastModifiedDateTime",
  "isDraft",
  "isRead",
  "hasAttachments",
  "body",
  "bodyPreview",
  "webLink",
  "parentFolderId"
].join(",");

async function getGraphToken() {
  const url = `https://login.microsoftonline.com/${process.env.MICROSOFT_TENANT_ID}/oauth2/v2.0/token`;

  const params = new URLSearchParams();
  params.append("client_id", process.env.MICROSOFT_CLIENT_ID);
  params.append("client_secret", process.env.MICROSOFT_CLIENT_SECRET);
  params.append("scope", "https://graph.microsoft.com/.default");
  params.append("grant_type", "client_credentials");

  const res = await axios.post(url, params);
  return res.data.access_token;
}

async function graphRequest(method, url, data = null, params = null) {
  const token = await getGraphToken();
  //console.log('accesstoken-->'+token);
  const config = {
    method,
    url: url.startsWith("http") ? url : `${GRAPH_BASE}${url}`,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    params
  };

  if (data !== null) {
    config.data = data;
  }

  try {
    const response = await axios(config);
    return response.data;
  } catch (err) {
    console.error("=== Microsoft Graph Error ===");
    console.error("Status:", err.response?.status);
    console.error("Status Text:", err.response?.statusText);
    console.error("Response:", JSON.stringify(err.response?.data, null, 2));
    console.error("Request URL:", config.url);

    throw err;
  }
  
}


const GRAPH_INLINE_ATTACHMENT_MAX_BYTES = 3 * 1024 * 1024;

function toGraphAttachment(file) {
  return {
    "@odata.type": "#microsoft.graph.fileAttachment",
    name: file.filename || file.name,
    contentType: file.mimeType || file.contentType || "application/octet-stream",
    contentBytes: file.contentBytes
      ? file.contentBytes
      : Buffer.isBuffer(file.buffer)
        ? file.buffer.toString("base64")
        : Buffer.from(file.buffer || "").toString("base64")
  };
}

function attachmentBytes(file) {
  if (Buffer.isBuffer(file?.buffer)) {
    return file.buffer;
  }
  if (file?.contentBytes) {
    return Buffer.from(file.contentBytes, "base64");
  }
  if (file?.buffer) {
    return Buffer.from(file.buffer);
  }
  return Buffer.alloc(0);
}

/**
 * Graph treats Message.attachments as a navigation property: including them on
 * PATCH /messages/{id} is silently ignored. Attachments must be POSTed to
 * /messages/{id}/attachments (or uploaded via createUploadSession when >= 3MB).
 */
async function addAttachmentToMessage(sender, messageId, file) {
  const name = file.filename || file.name || "attachment";
  const contentType =
    file.mimeType || file.contentType || "application/octet-stream";
  const bytes = attachmentBytes(file);

  if (!bytes.length) {
    throw new Error(`Cannot attach empty file: ${name}`);
  }

  const messagePath = `/users/${encodeURIComponent(sender)}/messages/${messageId}`;

  if (bytes.length < GRAPH_INLINE_ATTACHMENT_MAX_BYTES) {
    return graphRequest("post", `${messagePath}/attachments`, {
      "@odata.type": "#microsoft.graph.fileAttachment",
      name,
      contentType,
      contentBytes: bytes.toString("base64")
    });
  }

  const session = await graphRequest(
    "post",
    `${messagePath}/attachments/createUploadSession`,
    {
      AttachmentItem: {
        attachmentType: "file",
        name,
        size: bytes.length,
        contentType
      }
    }
  );

  const uploadUrl = session?.uploadUrl;
  if (!uploadUrl) {
    throw new Error(`Graph createUploadSession returned no uploadUrl for ${name}`);
  }

  // uploadUrl is pre-authenticated; do not add an Authorization header.
  const response = await axios.put(uploadUrl, bytes, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(bytes.length),
      "Content-Range": `bytes 0-${bytes.length - 1}/${bytes.length}`
    },
    maxBodyLength: Infinity,
    maxContentLength: Infinity
  });

  return response.data;
}

async function addAttachmentsToMessage(sender, messageId, attachments = []) {
  if (!Array.isArray(attachments) || !attachments.length) {
    return [];
  }

  const uploaded = [];
  for (const file of attachments) {
    uploaded.push(await addAttachmentToMessage(sender, messageId, file));
  }
  return uploaded;
}

function extractEmailAddress(recipient) {
  return recipient?.emailAddress?.address || null;
}

function sanitizeMessageForStorage(message) {
  if (!message || typeof message !== "object") {
    return message;
  }

  const sanitized = { ...message };

  // avr_email_messages is the complete conversation source of truth. Keep the
  // body, but continue removing large attachment payloads.
  if (Array.isArray(sanitized.attachments)) {
    sanitized.attachments = sanitized.attachments.map((attachment) => ({
      ...attachment,
      contentBytes: attachment.contentBytes ? "[omitted]" : undefined
    }));
  }

  return sanitized;
}
function toGraphRecipient(value) {
  if (!value) return null;
  if (typeof value === "string") {
    const address = value.trim().toLowerCase();
    if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address)) {
      return null;
    }
    return { emailAddress: { address } };
  }

  const address = String(
    value.email || value.address || value.emailAddress?.address || ""
  )
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(address)) {
    return null;
  }

  const name = String(value.name || value.emailAddress?.name || "").trim();
  return {
    emailAddress: name ? { address, name } : { address }
  };
}

function normalizeCcRecipients(ccEmails = [], excludeEmail = null) {
  const exclude = String(excludeEmail || "")
    .trim()
    .toLowerCase();
  const seen = new Set(exclude ? [exclude] : []);
  const list = Array.isArray(ccEmails) ? ccEmails : [ccEmails];
  const recipients = [];

  for (const item of list) {
    const recipient = toGraphRecipient(item);
    if (!recipient) continue;
    const address = recipient.emailAddress.address.toLowerCase();
    if (seen.has(address)) continue;
    seen.add(address);
    recipients.push(recipient);
  }

  return recipients;
}

async function createGraphReplyDraft({
  sender,
  messageId,
  html,
  language = "en",
  attachments = [],
  ccEmails = [],
  subject = null
}) {
  const draft = await graphRequest(
    "post",
    `/users/${encodeURIComponent(sender)}/messages/${messageId}/createReply`,
    {}
  );

  // Do NOT put attachments on this PATCH — Graph silently discards them.
  const patch = {
    body: {
      contentType: "HTML",
      content: applyEmailFont(html, language)
    }
  };

  if (subject != null && String(subject).trim()) {
    patch.subject = String(subject).trim();
  }

  const ccRecipients = normalizeCcRecipients(ccEmails);
  if (ccRecipients.length) {
    patch.ccRecipients = ccRecipients;
  }

  const updated = await graphRequest(
    "patch",
    `/users/${encodeURIComponent(sender)}/messages/${draft.id}`,
    patch
  );

  if (attachments.length) {
    await addAttachmentsToMessage(sender, draft.id, attachments);
  }

  return updated;
}
async function createGraphDraft({
  sender,
  recipient,
  subject,
  html,
  language = "en",
  attachments = [],
  ccEmails = []
}) {
  const message = {
    subject,
    body: {
      contentType: "HTML",
      content: applyEmailFont(html, language)
    },
    toRecipients: [
      {
        emailAddress: {
          address: recipient
        }
      }
    ]
  };

  const ccRecipients = normalizeCcRecipients(ccEmails, recipient);
  if (ccRecipients.length) {
    message.ccRecipients = ccRecipients;
  }

  if (attachments.length > 0) {
    message.attachments = attachments;
  }

  return graphRequest(
    "post",
    `/users/${encodeURIComponent(sender)}/messages`,
    message
  );
}

async function getMessage(sender, messageId) {
  return graphRequest(
    "get",
    `/users/${encodeURIComponent(sender)}/messages/${encodeURIComponent(messageId)}`,
    null,
    {
      $select: MESSAGE_SELECT_FIELDS
    }
  );
}

async function getLatestDraftInConversation(sender, conversationId) {
  const response = await graphRequest(
    "get",
    `/users/${encodeURIComponent(sender)}/messages`,
    null,
    {
      $filter: `conversationId eq '${conversationId}' and isDraft eq true`,
      //$orderby: "lastModifiedDateTime desc",
      $top: 5,
      $select: MESSAGE_SELECT_FIELDS
    }
  );
  //console.log(response);

  const drafts = response.value.filter(
    m => m.conversationId === conversationId
  );

  drafts.sort(
    (a, b) =>
      new Date(b.lastModifiedDateTime) -
      new Date(a.lastModifiedDateTime)
  );

  return drafts[0] || null;
}

function escapeODataString(value = "") {
  return String(value).replace(/'/g, "''");
}

async function getMessageByInternetMessageId(sender, internetMessageId) {
  if (!internetMessageId) {
    return null;
  }

  const response = await graphRequest(
    "get",
    `/users/${encodeURIComponent(sender)}/messages`,
    null,
    {
      $filter: `internetMessageId eq '${escapeODataString(internetMessageId)}'`,
      $top: 1,
      $select: MESSAGE_SELECT_FIELDS
    }
  );

  return response.value?.[0] || null;
}

async function resolveParentGraphMessageId({
  sender,
  graphMessageId,
  internetMessageId
}) {
  if (graphMessageId) {
    try {
      const message = await getMessage(sender, graphMessageId);
      if (message?.id) {
        return message.id;
      }
    } catch (err) {
      console.warn(
        "[graphService] graph_message_id lookup failed:",
        err.message
      );
    }
  }

  if (internetMessageId) {
    const message = await getMessageByInternetMessageId(sender, internetMessageId);
    if (message?.id) {
      return message.id;
    }
  }

  throw new Error(
    "No parent message found for reply draft (graph_message_id and internetMessageId lookup failed)"
  );
}

async function resolveDraftForSend({
  sender,
  conversationId,
  getLatestDraftMessageForThread,
  threadId
}) {
  let draft = await getLatestDraftInConversation(sender, conversationId);
  if (draft) {
    return draft;
  }

  const dbDraft = await getLatestDraftMessageForThread(threadId);
  if (!dbDraft) {
    return null;
  }

  if (dbDraft.graph_message_id) {
    try {
      const message = await getMessage(sender, dbDraft.graph_message_id);
      if (message?.isDraft) {
        return message;
      }
    } catch (err) {
      console.warn(
        "[graphService] DB draft graph_message_id lookup failed:",
        err.message
      );
    }
  }

  if (dbDraft.internet_message_id) {
    const message = await getMessageByInternetMessageId(
      sender,
      dbDraft.internet_message_id
    );
    if (message?.isDraft) {
      return message;
    }
  }

  return null;
}

async function findSentMessageByInternetMessageId(sender, internetMessageId) {
  if (!internetMessageId) return null;

  const response = await graphRequest(
    "get",
    `/users/${encodeURIComponent(sender)}/mailFolders/SentItems/messages`,
    null,
    {
      $filter: `internetMessageId eq '${escapeODataString(internetMessageId)}'`,
      $top: 1,
      $select: MESSAGE_SELECT_FIELDS
    }
  );

  return response.value?.[0] || null;
}

async function findRecentSentMessages(sender, top = 25) {
  const response = await graphRequest(
    "get",
    `/users/${encodeURIComponent(sender)}/mailFolders/SentItems/messages`,
    null,
    {
      $orderby: "sentDateTime desc",
      $top: top,
      $select: MESSAGE_SELECT_FIELDS
    }
  );

  return response.value || [];
}

/**
 * After Graph /send, locate the actual Sent Items message (not the draft).
 * Priority:
 * 1) internetMessageId in Sent Items
 * 2) conversationId + subject among recent sent items
 * 3) conversationId only among recent sent items (newest)
 */
async function resolveSentMessageAfterSend({
  sender,
  draftMessageId = null,
  conversationId = null,
  internetMessageId = null,
  subject = null,
  retries = 6,
  delayMs = 1500
} = {}) {
  if (!sender) {
    return null;
  }

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      if (internetMessageId) {
        const byInternetId = await findSentMessageByInternetMessageId(
          sender,
          internetMessageId
        );
        if (byInternetId?.webLink && !byInternetId.isDraft) {
          return byInternetId;
        }
      }

      const recent = await findRecentSentMessages(sender, 30);
      const candidates = recent.filter((message) => {
        if (!message || message.isDraft) return false;
        // Never treat the pre-send draft id as the sent message unless Graph kept it.
        if (draftMessageId && message.id === draftMessageId && message.isDraft) {
          return false;
        }
        return true;
      });

      let match = null;

      if (conversationId && subject) {
        match = candidates.find(
          (message) =>
            message.conversationId === conversationId &&
            String(message.subject || "").trim() === String(subject || "").trim()
        );
      }

      if (!match && conversationId) {
        match = candidates.find(
          (message) => message.conversationId === conversationId
        );
      }

      if (!match && internetMessageId) {
        match = candidates.find(
          (message) => message.internetMessageId === internetMessageId
        );
      }
console.log(match);
      if (match?.webLink) {
        return match;
      }
    } catch (err) {
      console.warn(
        `[graphService] Sent message resolve attempt ${attempt}/${retries} failed:`,
        err.response?.data || err.message
      );
    }

    if (attempt < retries) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return null;
}

async function sendDraftMessage(sender, messageId, options = {}) {
  await graphRequest(
    "post",
    `/users/${encodeURIComponent(sender)}/messages/${encodeURIComponent(messageId)}/send`
  );

  // Outlook needs a moment to move the message into Sent Items.
  await new Promise((resolve) => setTimeout(resolve, options.initialDelayMs || 1500));

  const sentMessage = await resolveSentMessageAfterSend({
    sender,
    draftMessageId: messageId,
    conversationId: options.conversationId || null,
    internetMessageId: options.internetMessageId || null,
    subject: options.subject || null,
    retries: options.retries || 6,
    delayMs: options.delayMs || 1500
  });

  if (sentMessage) {
    return {
      success: true,
      graphMessageId: sentMessage.id,
      webLink: sentMessage.webLink || null,
      conversationId: sentMessage.conversationId || null,
      internetMessageId: sentMessage.internetMessageId || null,
      subject: sentMessage.subject || null,
      sentDateTime: sentMessage.sentDateTime || null
    };
  }

  return {
    success: true,
    graphMessageId: null,
    webLink: null,
    conversationId: options.conversationId || null,
    internetMessageId: options.internetMessageId || null
  };
}

async function deleteDraftMessage(sender, messageId) {
  try {
    await graphRequest(
      "delete",
      `/users/${encodeURIComponent(sender)}/messages/${encodeURIComponent(messageId)}`
    );

    return true;
  } catch (error) {
    if (error.status === 404 || error.statusCode === 404) {
      console.log(`ℹ️ Draft already deleted: ${messageId}`);
      return true;
    }

    throw error;
  }
}

/**
 * Create an agent-only Outlook calendar reminder (no attendees = no meeting invite).
 * Used for meeting-request replies so the PAGEO agent can arrange the meeting manually.
 */
async function createAgentReminderEvent({
  sender,
  subject,
  bodyHtml,
  startDateTime,
  endDateTime = null,
  timeZone = "UTC",
  reminderMinutesBeforeStart = 30
}) {
  if (!sender) {
    throw new Error("sender mailbox is required for agent reminder");
  }

  const start = new Date(startDateTime || Date.now() + 60 * 60 * 1000);
  if (Number.isNaN(start.getTime())) {
    throw new Error("Invalid reminder startDateTime");
  }

  const end = endDateTime
    ? new Date(endDateTime)
    : new Date(start.getTime() + 30 * 60 * 1000);

  if (Number.isNaN(end.getTime())) {
    throw new Error("Invalid reminder endDateTime");
  }

  const toGraphLocal = (date) =>
    date.toISOString().replace(/\.\d{3}Z$/, "");

  const event = await graphRequest(
    "post",
    `/users/${encodeURIComponent(sender)}/events`,
    {
      subject: subject || "PAGEO meeting follow-up",
      body: {
        contentType: "HTML",
        content: bodyHtml || ""
      },
      start: {
        dateTime: toGraphLocal(start),
        timeZone
      },
      end: {
        dateTime: toGraphLocal(end),
        timeZone
      },
      isReminderOn: true,
      reminderMinutesBeforeStart,
      showAs: "busy",
      sensitivity: "normal",
      // No attendees — do not send a meeting invitation to the contact.
      attendees: []
    }
  );

  return {
    id: event.id,
    webLink: event.webLink || null,
    subject: event.subject || subject,
    start: event.start || null,
    end: event.end || null
  };
}


async function fetchInboxMessages(sender, { since, top = 50 } = {}) {
  const filters = ["isDraft eq false"];

  if (since) {
    filters.push(`receivedDateTime ge ${since}`);
  }

  const response = await graphRequest(
    "get",
    `/users/${encodeURIComponent(sender)}/mailFolders/inbox/messages`,
    null,
    {
      $filter: filters.join(" and "),
      $orderby: "receivedDateTime desc", 
      $top: top, 
      $select: MESSAGE_SELECT_FIELDS
    }
  );
console.log(response);
  return response.value || [];
}


async function fetchConversationMessages(sender, conversationId) {
  const response = await graphRequest(
    "get",
    `/users/${encodeURIComponent(sender)}/messages`,
    null,
    {
      $filter: `conversationId eq '${conversationId}'`,
      $orderby: "receivedDateTime asc",
      $select: MESSAGE_SELECT_FIELDS
    }
  );

  return response.value || [];
}

function getMessageDirection(message, mailboxEmail) {
  const senderEmail = extractEmailAddress(message.from)?.toLowerCase();
  const mailbox = mailboxEmail?.toLowerCase();

  if (senderEmail && mailbox && senderEmail === mailbox) {
    return "OUTGOING";
  }

  return "INCOMING";
}

function getMessageStatus(message) {
  if (message.isDraft) {
    return "DRAFT";
  }

  return "RECEIVED";
}


module.exports = {
  getGraphToken,
  createGraphDraft,
  createGraphReplyDraft,
  getMessage,
  getMessageByInternetMessageId,
  resolveParentGraphMessageId,
  resolveDraftForSend,
  getLatestDraftInConversation,
  sendDraftMessage,
  resolveSentMessageAfterSend,
  fetchInboxMessages,
  findSentMessageByInternetMessageId,
  findRecentSentMessages,  
  fetchConversationMessages,
  toGraphAttachment,
  addAttachmentToMessage,
  addAttachmentsToMessage,
  sanitizeMessageForStorage,
  extractEmailAddress,
  deleteDraftMessage,
  createAgentReminderEvent,
  getMessageDirection,
  getMessageStatus,
  normalizeCcRecipients
};
