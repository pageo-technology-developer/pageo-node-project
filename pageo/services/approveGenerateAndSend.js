const leadReviewService = require("./leadReviewService");
const { sendThreadDraft } = require("./emailSendService");

// Prevent simultaneous approvals for the same contact within this worker.
const activeApprovals = new Set();

async function approveGenerateAndSend(contactId) {
  const key = String(contactId);
  if (activeApprovals.has(key)) {
    throw new Error("Approval and sending are already in progress for this contact");
  }
  activeApprovals.add(key);
  try {
    const result = await leadReviewService.approveAndGenerate(contactId);
    const generation = result.generation;
    // First emails are already sent inside sendQuoteViaGraph.
    let sending = generation?.sending || null;
    if (!sending) {
      if (!generation?.dbSaved || !generation.threadId || !generation.messageId || !generation.graphMessageId) {
        throw new Error("Generated draft was not fully saved; email was not sent");
      }
      //commented below so mario can check generated email
      // sending = await sendThreadDraft(generation.threadId, {
      //   expectedGraphMessageId: generation.graphMessageId
      // });  
    }
    // Refresh review data without turning a successful send into a retryable failure.
    let detail = {};
    try {
      detail = await leadReviewService.getContactDetail(contactId);
    } catch (err) {
      console.warn("[approveGenerateAndSend] Email sent but contact refresh failed:", err.message);
    }
    return {
      success: true,
      generation,
      sending,
      sent: true,
      ...detail,
      lead_review_status: detail.lead?.lead_review_status || "SENT"
    };
  } finally {
    activeApprovals.delete(key);
  }
}

module.exports = { approveGenerateAndSend };
