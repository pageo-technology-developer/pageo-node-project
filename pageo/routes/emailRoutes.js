const express = require("express");
const axios = require("axios");
const path = require("path");
const {sendQuoteViaGraph}= require('../services/send-quote-pdf');
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const emailThreadService = require("../services/emailThreadService");
const { runReplyPoll } = require("../services/graphWebhookService");
const {findRecentSentMessages }= require("../services/graphService");
const { sendThreadDraft } = require("../services/emailSendService");
const { approveGenerateAndSend } = require("../services/approveGenerateAndSend");
const leadReviewService = require("../services/leadReviewService");
const replyActionService = require("../services/replyActionService");
const quotationService = require("../services/quotationService");
const { runDueFollowUpPass } = require("../services/replyActionScheduler");
const console = require("console");

const router = express.Router();

const HS_BASE = "https://api.hubapi.com";
const HS_HEADERS = {
  Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}`
};  

router.get("/api/email/drafts", async (req, res) => {
  try {

      // Disable caching
    res.set({
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
      "Surrogate-Control": "no-store"
    });
    const hierarchy = await emailThreadService.getDraftHierarchy({
      status: req.query.status || "DRAFT"
    });

    res.json(hierarchy);
  } catch (err) {
    console.error("[emailRoutes] GET /api/email/drafts failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});



// List all threads
router.get("/api/email/threads", async (req, res) => {
  try {
      // Disable caching
    res.set({
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
      "Surrogate-Control": "no-store"
    });
    const hierarchy = await emailThreadService.getThreadHierarchy({
      mode: req.query.mode || "all",
      status: req.query.status || null
    });

    res.json({
      success: true,
      data: hierarchy
    });
  } catch (err) {
    console.error("[emailRoutes] GET /api/email/threads failed:", err);
    res.status(500).json({
      success: false,
      error: err.message
    });
  }
});




router.post("/api/email/thread/:threadId/draft", async (req, res) => {

    try {

        const threadId = Number(req.params.threadId);

        const thread = await emailThreadService.getThreadById(threadId);

        if (!thread) {
            return res.status(404).json({
                error: "Thread not found"
            });
        }
        console.log('Create next mail draft....');
        const parentMessage = await emailThreadService.getReplyParentMessage(threadId);

        const result = await sendQuoteViaGraph({
            email: thread.contact_email,
            sender: thread.assigned_agent,
            threadId,
            messageId: parentMessage?.graph_message_id,
            internetMessageId: parentMessage?.internet_message_id,
            language: thread.language || null
        });

        res.json(result);

    } catch (err) {

        console.error(err);

        res.status(500).json({
            error: err.message
        });

    }

});

router.get("/api/email/action-required", async (req, res) => {
  try {
    // const hierarchy = await emailThreadService.getDraftHierarchy({
    //   status: req.query.status || "DRAFT"
    // });
      
       const hierarchy = await emailThreadService.getThreadHierarchy({
    mode: "pendingReplies"
});

//     const data = await getThreadHierarchy({
//     mode: "drafts"
// });

    res.json(hierarchy);
  } catch (err) {
    console.error("[emailRoutes] GET /api/email/action-required failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});

router.get("/api/email/thread/:threadId", async (req, res) => {
  try {
      
    const details = await emailThreadService.getThreadDetails(req.params.threadId, {
      includeHierarchy: req.query.include === "hierarchy"
    });

    if (!details) {
      return res.status(404).json({ error: "Thread not found" });
    }

    res.json(details);
  } catch (err) {
    console.error("[emailRoutes] GET /api/email/thread failed:", err.message);
    res.status(500).json({ error: err.message });
  } 
});

router.post("/api/email/thread/:threadId/send", async (req, res) => {
  try {
    res.json(await sendThreadDraft(req.params.threadId));
  } catch (err) {
    console.error("[emailRoutes] POST /api/email/thread/send failed:", err.message);
    res.status(err.status || 500).json({ error: err.message });
  }
});

/**
 * Update thread agent/language + HubSpot contact.
 * Existing messages keep previous agent/language under the same thread.
 * Body: { agent, language } (either or both)
 */
router.patch("/api/email/thread/:threadId/assignment", async (req, res) => {
  try {
    const result = await leadReviewService.updateThreadAssignment(
      Number(req.params.threadId),
      {
        agent: req.body?.agent ?? req.body?.agent_manual,
        language: req.body?.language ?? req.body?.language_manual
      }
    );
    res.json(result);
  } catch (err) {
    console.error(
      "[emailRoutes] PATCH /api/email/thread/:threadId/assignment failed:",
      err.message
    );
    res.status(err.status || 400).json({ error: err.message });
  }
});

router.get("/api/email/lead-review", async (req, res) => {
    // Disable caching
    res.set({
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
      "Pragma": "no-cache",
      "Expires": "0",
      "Surrogate-Control": "no-store"
    });

  try {
    const result = await leadReviewService.listEligibleContacts({
      limit: req.query.limit,
      after: req.query.after || null,
        page: req.query.page || 1,
      status: req.query.status || leadReviewService.LEAD_REVIEW_STATUS.PENDING_REVIEW,
           search: req.query.search || "",
      agent: req.query.agent || ""
    });
    console.log('QUERY Request');
    console.log(req.query);

    res.json(result);
  } catch (err) {
    console.error("[emailRoutes] GET /api/email/lead-review failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});

router.get("/api/email/lead-review/:hubspotContactId", async (req, res) => {
  
  try {
    const detail = await leadReviewService.getContactDetail(req.params.hubspotContactId);
    console.log(detail);
    res.json(detail);
    
  } catch (err) {
    const status = err.response?.status === 404 ? 404 : 500;
    console.error(
      "[emailRoutes] GET /api/email/lead-review/:hubspotContactId failed:",
      err.message
    );
    res.status(status).json({ error: err.message });
  }
});

router.patch("/api/email/lead-review/:id", async (req, res) => {
  try {
    console.log('Inside leadreview');
     console.log(req.params.id);
    // return;
    const detail = await leadReviewService.saveManualOverrides(req.params.id, {
      agent: req.body?.agent_manual,
      language: req.body?.language_manual
    });
console.log(detail);
    res.json({
      success: true,
      ...detail
    });
  } catch (err) {
    console.error("[emailRoutes] PATCH /api/email/lead-review/:id failed:", err.message);
    res.status(400).json({ error: err.message });
  }
});

router.post("/api/email/lead-review/:id/approve-generate", async (req, res) => {
  try {
    const result = await approveGenerateAndSend(req.params.id);
    res.json(result);
  } catch (err) {
    console.error(
      "[emailRoutes] POST /api/email/lead-review/:id/approve-generate failed:",
      err.message
    );
    res.status(400).json({ error: err.message });
  }
});

router.post("/api/email/sent-messages", async (req, res) => {
  try {
    const { sender, top = 25 } = req.body;

    if (!sender) {
      return res.status(400).json({
        error: "sender is required"
      });
    }

    const messages = await findRecentSentMessages(sender, Number(top));

    res.json({
      success: true,
      sender,
      count: messages.length,
      messages
    });

  } catch (err) {
    console.error(
      "[emailRoutes] POST /api/email/sent-messages failed:",
      err.message
    );

    res.status(500).json({
      error: err.message
    });
  }
});

router.post("/api/email/drafts/:id/regenerate", async (req, res) => {
  try {
    const result = await leadReviewService.regenerateDraft((req.params.id));
    res.json(result);
  } catch (err) {
    console.error("[emailRoutes] POST /api/email/drafts/:id/regenerate failed:", err.message);
    res.status(400).json({ error: err.message });
  }
});

/**
 * Manual reply draft (no AI): create a new Outlook/DB draft on the thread after a reply.
 * Does not delete or recreate an existing draft.
 * Body: { subject: string, body: string }
 */
router.post("/api/email/thread/:threadId/manual-draft", async (req, res) => {
  try {
    const result = await leadReviewService.createManualDraft(
      Number(req.params.threadId),
      {
        subject: req.body?.subject,
        body: req.body?.body ?? req.body?.html
      }
    );
    res.json(result);
  } catch (err) {
    console.error(
      "[emailRoutes] POST /api/email/thread/:threadId/manual-draft failed:",
      err.message
    );
    res.status(400).json({ error: err.message });
  }
});

router.post("/api/email/sent/:id/correction", async (req, res) => {
  try {
    const result = await leadReviewService.markSentCorrection(Number(req.params.id));
    res.json(result);
  } catch (err) {
    console.error("[emailRoutes] POST /api/email/sent/:id/correction failed:", err.message);
    res.status(400).json({ error: err.message });
  }
});

router.post("/api/email/poll-replies", async (req, res) => {
  try {
    const mailbox =
      req.body?.mailbox ||
      req.query?.mailbox ||
      process.env.GRAPH_SENDER ||
      null;

    const summary = await runReplyPoll(mailbox);
    res.json(summary || { skipped: true });
  } catch (err) {
    console.error("[emailRoutes] POST /api/email/poll-replies failed:", err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── Reply Review actions (additive; does not change Create Draft / Lead Review) ──

router.get("/api/email/thread/:threadId/reply-review", async (req, res) => {
  try {
    const context = await replyActionService.getReplyReviewContext(
      Number(req.params.threadId)
    );
    res.json(context);
  } catch (err) {
    console.error(
      "[emailRoutes] GET /api/email/thread/:threadId/reply-review failed:",
      err.message
    );
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.post("/api/email/thread/:threadId/schedule-follow-up", async (req, res) => {
  try {
    const result = await replyActionService.scheduleFollowUp(
      Number(req.params.threadId),
      req.body || {}
    );
    res.json(result);
  } catch (err) {
    console.error(
      "[emailRoutes] POST schedule-follow-up failed:",
      err.message
    );
    res.status(err.status || 400).json({ error: err.message });
  }
});

router.get(
  "/api/email/thread/:threadId/alternate-contact",
  async (req, res) => {
    try {
      const result = await replyActionService.previewAlternateContact(
        Number(req.params.threadId)
      );
      res.json(result);
    } catch (err) {
      console.error(
        "[emailRoutes] GET alternate-contact failed:",
        err.message
      );
      res.status(err.status || 500).json({ error: err.message });
    }
  }
);

router.post(
  "/api/email/thread/:threadId/alternate-contact/confirm",
  async (req, res) => {
    try {
      const result = await replyActionService.confirmAlternateContact(
        Number(req.params.threadId),
        req.body || {}
      );
      res.json(result);
    } catch (err) {
      console.error(
        "[emailRoutes] POST alternate-contact/confirm failed:",
        err.message
      );
      res.status(err.status || 400).json({ error: err.message });
    }
  }
);

router.post(
  "/api/email/thread/:threadId/agent-reminder",
  async (req, res) => {
    try {
      const result = await replyActionService.createAgentReminder(
        Number(req.params.threadId),
        req.body || {}
      );
      res.status(result.success ? 200 : 500).json(result);
    } catch (err) {
      console.error(
        "[emailRoutes] POST agent-reminder failed:",
        err.message
      );
      res.status(err.status || 400).json({ error: err.message });
    }
  }
);

router.post(
  "/api/email/thread/:threadId/mark-not-interested",
  async (req, res) => {
    try {
      const result = await replyActionService.markNotInterested(
        Number(req.params.threadId),
        req.body || {}
      );
      res.json(result);
    } catch (err) {
      console.error(
        "[emailRoutes] POST mark-not-interested failed:",
        err.message
      );
      res.status(err.status || 400).json({ error: err.message });
    }
  }
);

function sendRouteError(res, err, label) {
  console.error(label, err.message);
  res.status(err.status || 500).json({
    error: err.status ? err.message : "Quotation request failed",
    details: err.status ? err.errors || undefined : undefined
  });
}

router.get("/api/email/thread/:threadId/quotation", async (req, res) => {
  try {
    res.json(await quotationService.getDraftQuotationState(req.params.threadId));
  } catch (err) {
    sendRouteError(res, err, "[emailRoutes] GET quotation failed:");
  }
});

router.post("/api/email/thread/:threadId/quotation", async (req, res) => {
  try {
    res.json(await quotationService.createForDraft(req.params.threadId));
  } catch (err) {
    sendRouteError(res, err, "[emailRoutes] POST quotation failed:");
  }
});

router.put("/api/email/thread/:threadId/quotation", async (req, res) => {
  try {
    res.json(await quotationService.updateForDraft(req.params.threadId, req.body || {}));
  } catch (err) {
    sendRouteError(res, err, "[emailRoutes] PUT quotation failed:");
  }
});

router.patch("/api/email/thread/:threadId/quotation-requirement", async (req, res) => {
  try {
    res.json(
      await quotationService.setRequirement(
        req.params.threadId,
        req.body?.quotation_requirement
      )
    );
  } catch (err) {
    sendRouteError(res, err, "[emailRoutes] PATCH quotation-requirement failed:");
  }
});

router.get("/api/email/catalog/products", async (req, res) => {
  try {
    const products = await quotationService.searchCatalog(req.query.q || "");
    res.json({ products });
  } catch (err) {
    sendRouteError(res, err, "[emailRoutes] GET catalog products failed:");
  }
});

router.get("/email/drafts/:threadId/quotation", (req, res) => {
  res.sendFile(path.join(__dirname, "../public/quotation-editor.html"));
});

router.post("/api/email/process-due-follow-ups", async (req, res) => {
  try {
    const summary = await runDueFollowUpPass({
      limit: req.body?.limit || req.query?.limit || 10
    });
    res.json(summary);
  } catch (err) {
    console.error(
      "[emailRoutes] POST process-due-follow-ups failed:",
      err.message
    );
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
