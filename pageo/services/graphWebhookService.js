const {
  fetchInboxMessages,
  fetchConversationMessages,
  getMessageDirection,
  extractEmailAddress
} = require("./graphService");  
const emailThreadService = require("./emailThreadService");
const axios = require("axios");
const { findContactByEmail } = require("../hubspot/writer");

const HS_BASE = "https://api.hubapi.com";
const HS_HEADERS = {
  Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}`
};  

const DEFAULT_POLL_INTERVAL_MS = Number( 
  process.env.GRAPH_REPLY_POLL_INTERVAL_MS || 5 * 60 * 1000 // at every  2 hours
); 

const DEFAULT_MAILBOX =
  process.env.GRAPH_SENDER || process.env.GRAPH_REPLY_MAILBOX || null;

let pollerTimer = null;
let pollInProgress = false;
const EMAIL_REGEX = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

function extractMailboxEmail(value) {
  if (!value) {
    return null;
  }

  if (typeof value === "string") {
    const normalized = value.trim();
    const emailMatch = normalized.match(EMAIL_REGEX);
    return (emailMatch?.[0] || normalized || null)?.toLowerCase();
  }

  return extractEmailAddress(value)?.toLowerCase() || null;
}

async function resolveReplyPollMailboxes(mailboxEmail = DEFAULT_MAILBOX) {
  const trackedThreads = await emailThreadService.listTrackedConversationIds();
  const mailboxSet = new Set();

  const requestedMailbox = extractMailboxEmail(mailboxEmail);
  if (requestedMailbox) {
    mailboxSet.add(requestedMailbox);
  }

  for (const thread of trackedThreads) {
    const assignedMailbox = extractMailboxEmail(thread?.assigned_agent);
    if (assignedMailbox) {
      mailboxSet.add(assignedMailbox);
    }
  }

  return Array.from(mailboxSet);
}

async function processReplyMessage(graphMessage, mailboxEmail) {
  const direction = getMessageDirection(graphMessage, mailboxEmail);

  if (direction !== "INCOMING") {
    return { processed: false, reason: "not_incoming" };
  }

  const thread = await emailThreadService.findThreadForIncomingGraphMessage({
    graphMessage,
    mailboxEmail
  });

  if (!thread) {
    return { processed: false, reason: "unknown_thread" };
  }

  const result = await emailThreadService.insertIncomingMessage({
    threadId: thread.id,
    graphMessage,
    mailboxEmail
  });

  if (result.inserted) {
    const from = extractMailboxEmail(graphMessage.from);
    try {
      const contactId = from === extractMailboxEmail(thread.contact_email)
        ? thread.hubspot_contact_id
        : from && (await findContactByEmail(from))?.id;

      if (contactId) {
        const engagement = await createEmailEngagement({
          contactId,
          from,
          to: extractMailboxEmail(graphMessage.toRecipients?.[0]) || mailboxEmail,
          subject: graphMessage.subject,
          bodyHtml: graphMessage.body?.content || `<p>${graphMessage.bodyPreview || ""}</p>`
        });
        if (engagement?.engagement?.id) {
          await emailThreadService.updateMessageHubSpotEngagement({
            graphMessageId: graphMessage.id,
            hubspotEngagementId: engagement.engagement.id
          });
        }
      }
    } catch (err) {
      console.warn("[graphWebhookService] HubSpot incoming sync failed:", err.message);
    }
  }

  return {
    processed: result.inserted,
    threadId: thread.id,
    messageId: result.messageId || null,
    duplicate: !result.inserted
  };
}



async function createEmailEngagement({
  contactId,
  from,
  to,
  subject,
  bodyHtml,
  englishSubject = "",
  englishBody = ""
}) { 

  const html = englishBody
  ? `
      <div>
        <h3>Original Email</h3>
        ${bodyHtml}
      </div>

      <hr style="margin:30px 0;">

      <div>
        <h3>English Translation (Internal Use Only)</h3>
        <p><strong>Subject:</strong> ${englishSubject}</p>
        ${englishBody}
      </div>
    `
  : bodyHtml;
  const payload = {
    engagement: {
      active: true,
      type: "EMAIL",
      timestamp: Date.now()
    },
    associations: {
      contactIds: [Number(contactId)]
    },
    metadata: { 
      from: {
        email: from
      },
      to: [{ email: to }],
      subject: subject || "Email",
      html
    }
  };
try{
  const res = await axios.post(
    `${HS_BASE}/engagements/v1/engagements`,
    payload,
    { headers: HS_HEADERS }
  );
  return res.data;
}
catch(err) {
  console.warn("[graphWebhookService] HubSpot incoming engagement skipped:", err.message);
  return null;
}
}


  

async function pollMailboxForReplies(mailboxEmail, options = {}) {
  if (!mailboxEmail) {
    throw new Error("Mailbox email is required for reply polling");
  }

  const since =
    options.since ||
    new Date(Date.now() - (options.lookbackMs || 120 * 60 * 60 * 1000)).toISOString();

  const inboxMessages = await fetchInboxMessages(mailboxEmail, {
    since,
    top: options.top || 100
  });

  const results = [];

  for (const message of inboxMessages) {
    try {
      const outcome = await processReplyMessage(message, mailboxEmail);
      results.push({
        graphMessageId: message.id,
        conversationId: message.conversationId,
        ...outcome
      });
    } catch (err) {
      results.push({
        graphMessageId: message.id,
        conversationId: message.conversationId,
        processed: false,
        error: err.message
      });
    }
  }

  return {
    mailbox: mailboxEmail,
    scanned: inboxMessages.length,
    relevant: results.filter((item) =>
      item.processed ||
      item.duplicate ||
      !["unknown_thread", "not_incoming"].includes(item.reason)
    ).length,
    results
  };
}

async function syncConversationReplies(mailboxEmail, conversationId) {
  const thread = await emailThreadService.findThreadByConversationId(
    conversationId
  );

  if (!thread) {
    return { synced: 0, reason: "thread_not_found" };
  }

  const messages = await fetchConversationMessages(mailboxEmail, conversationId);
  let synced = 0;

  for (const message of messages) {
    const result = await processReplyMessage(message, mailboxEmail);
    if (result.processed) synced += 1;
  }

  return { synced, threadId: thread.id };
}

async function runReplyPoll(mailboxEmail = DEFAULT_MAILBOX) {
  if (pollInProgress) {
    return { skipped: true, reason: "poll_in_progress" };
  }

  pollInProgress = true;

  try {
    const mailboxes = await resolveReplyPollMailboxes(mailboxEmail);

    if (!mailboxes.length) {
      console.warn(
        "[graphWebhookService] No mailbox found for reply polling; check assigned agent email values"
      );
      return null;
    }

    const perMailbox = [];

    for (const mailbox of mailboxes) {
      try {
        const summary = await pollMailboxForReplies(mailbox);
        perMailbox.push(summary);
        // console.log(
        //   `[graphWebhookService] Reply poll complete for ${mailbox}: scanned=${summary.scanned}, relevant=${summary.relevant}`
        // );
      } catch (err) {
        perMailbox.push({
          mailbox,
          scanned: 0,
          relevant: 0,
          results: [],
          error: err.message
        });
        console.error(
          `[graphWebhookService] Reply poll failed for ${mailbox}:`,
          err.message
        );
      }
    }

    return {
      mailboxes,
      scanned: perMailbox.reduce((total, item) => total + (item.scanned || 0), 0),
      relevant: perMailbox.reduce((total, item) => total + (item.relevant || 0), 0),
      perMailbox
    };
  } finally {
    pollInProgress = false;
  }
}

function startReplyPoller({
  mailboxEmail = DEFAULT_MAILBOX,
  intervalMs = DEFAULT_POLL_INTERVAL_MS
} = {}) {
  if (pollerTimer) {
    return pollerTimer;
  }
 
  runReplyPoll(mailboxEmail).catch((err) => {
    console.error("[graphWebhookService] Initial reply poll failed:", err.message);
  });

  pollerTimer = setInterval(() => {
    runReplyPoll(mailboxEmail).catch((err) => {
      console.error("[graphWebhookService] Reply poll failed:", err.message);
    });
  }, intervalMs);

  if (typeof pollerTimer.unref === "function") {
    pollerTimer.unref();
  }

  const pollerTarget = mailboxEmail
    ? extractMailboxEmail(mailboxEmail)
    : "tracked assigned-agent mailboxes";
  console.log(
    `[graphWebhookService] Reply poller started for ${pollerTarget} every ${intervalMs}ms`
  );

  return pollerTimer;
}

function stopReplyPoller() {
  if (pollerTimer) {
    clearInterval(pollerTimer);
    pollerTimer = null;
  }
}

async function handleGraphNotification(notification) {
  const mailboxEmail =
    notification?.resourceData?.mailbox ||
    notification?.clientState ||
    DEFAULT_MAILBOX;

  if (!mailboxEmail) {
    return { handled: false, reason: "missing_mailbox" };
  }

  return runReplyPoll(mailboxEmail);
}

module.exports = {
  processReplyMessage,
  pollMailboxForReplies,
  syncConversationReplies,
  runReplyPoll,
  startReplyPoller,
  stopReplyPoller,
  handleGraphNotification
};
