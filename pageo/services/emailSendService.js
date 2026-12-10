const emailThreadService = require("./emailThreadService");
const { findContactByEmail, updateLastEmailDetails } = require("../hubspot/writer");
const { getMessage, resolveDraftForSend, sendDraftMessage, addAttachmentsToMessage, extractEmailAddress } = require("./graphService");
const { createEmailEngagement, updateEmailEngagement, isEnglishLanguage } = require("./send-quote-pdf");
const feedbackMemoryService = require("./feedbackMemoryService");
const leadReviewService = require("./leadReviewService");
const { hasEmailContent } = require("./emailGenerationPolicy");

async function sendThreadDraft(threadId, { expectedGraphMessageId = null } = {}) {
    const thread = await emailThreadService.getThreadById(threadId);
    console.log('sending....');
    console.log(thread);
    if (!thread) {
      throw Object.assign(new Error("Thread not found"), { status: 404 });
    }

    const sender = thread.assigned_agent;
   // console.log('sender'+sender);
    if (!sender) {
      throw Object.assign(new Error("Thread has no assigned agent mailbox"), { status: 400 });
    }
    // console.log('GRAPH message id');
    // console.log(expectedGraphMessageId);

     console.log('dbDraft');
    const dbDraft = await emailThreadService.getLatestDraftMessageForThread(threadId);

    if (expectedGraphMessageId && dbDraft?.graph_message_id !== expectedGraphMessageId) {
      throw new Error("Generated draft does not match the stored thread draft; email was not sent");
    }
    const draft = expectedGraphMessageId
      ? await getMessage(sender, expectedGraphMessageId)
      : await resolveDraftForSend({
      sender,
      conversationId: thread.provider_thread_id,
      threadId,
      getLatestDraftMessageForThread:
        emailThreadService.getLatestDraftMessageForThread
    });

    if (!draft) {
      throw Object.assign(new Error("No Outlook draft found for this thread"), { status: 404 });
    }
     console.log('GRAPH message id');
    // console.log(expectedGraphMessageId);
    
    if (expectedGraphMessageId && (draft.id !== expectedGraphMessageId || !draft.isDraft)) {
      throw new Error("Generated message is no longer the expected Outlook draft; email was not sent");
    }
    if (!hasEmailContent({ subject: draft.subject, body: draft.body?.content || draft.bodyPreview })) {
      throw new Error("Cannot send an email with an empty subject or body");
    }

    const originalDraft = await emailThreadService.getOriginalDraftSnapshot(
      threadId,
      draft.id
    );
    let feedbackEvaluation = null;
    if (originalDraft) {
      try {
        feedbackEvaluation = await feedbackMemoryService.evaluateDraftChanges({
          original: originalDraft,
          finalVersion: draft,
          contentType: "email"
        });
      } catch (feedbackError) {
        // Feedback learning must never prevent a user-approved email from sending.
        console.error("[emailRoutes] Draft feedback evaluation failed:", feedbackError.message);
      }
    }

    // Final recipient-language content from Outlook (may include user edits).
    const finalSubject = draft.subject || dbDraft?.subject || "";
    const finalBodyHtml =
      draft.body?.content ||
      `<p>${draft.bodyPreview || ""}</p>`;

    await emailThreadService.updateDraftContent({
      graphMessageId: draft.id,
      subject: finalSubject,
      body: finalBodyHtml
    });

    console.log(draft.id);
console.log('till here');
    const quotationService = require("./quotationService");
    let quotationAttachment = null;
    try {
      quotationAttachment = await quotationService.prepareSendAttachment(threadId);
    } catch (quotationError) {
      quotationError.status = quotationError.status || 409;
      throw quotationError;
    }
    if (quotationAttachment?.attach) {
      await addAttachmentsToMessage(sender, draft.id, [quotationAttachment.attachment]);
    }

    const ccEmails = [...new Set((draft.ccRecipients || [])
      .map(recipient => extractEmailAddress(recipient)?.trim().toLowerCase())
      .filter(Boolean))];
    const sendResult = await sendDraftMessage(sender, draft.id, {
      conversationId:
        draft.conversationId || thread.provider_thread_id || null,
      internetMessageId:
        draft.internetMessageId || dbDraft?.internet_message_id || null,
      subject: finalSubject
    });

    const sentMessageId = sendResult?.graphMessageId || draft.id;
    const sentWebLink = sendResult?.webLink || null;

    await emailThreadService.persistSentMessageDetails({
      threadId,
      draftGraphMessageId: draft.id,
      sentGraphMessageId: sentMessageId,
      internetMessageId: sendResult?.internetMessageId || null,
      sentWebLink,
      ccEmails,
      subject: finalSubject || null
    });

    await emailThreadService.markThreadSent({
      threadId,
      draftGraphMessageId: draft.id,
      sentGraphMessageId: sentMessageId,
      sentWebLink
    });

    let hubspotEngagementId =
      dbDraft?.hubspot_engagement_id ||
      thread.hubspot_engagement_id ||
      null;

    // Preserve AI English translation separately; do not invent a new one after edits.
    const englishSubject = dbDraft?.english_subject || "";
    const englishBody = dbDraft?.english_body || "";
    const language = thread.language || "en";

    const ccContactIds = (await Promise.allSettled(
      ccEmails.map(async email => (await findContactByEmail(email))?.id)
    )).flatMap((result, index) => {
      if (result.status === "rejected") {
        console.error("[emailSend] HubSpot CC lookup failed:", ccEmails[index], result.reason.message);
        return [];
      }
      return result.value ? [result.value] : [];
    });

    if (thread.hubspot_contact_id || ccContactIds.length) {
      try {
        if (hubspotEngagementId) {
         // commented below code as we are no longer updating draft 
          await updateEmailEngagement({
            engagementId: hubspotEngagementId,
            contactId: thread.hubspot_contact_id,
            contactEmail: thread.contact_email,
            ccEmails,
            ccContactIds,
            subject: finalSubject,
            bodyHtml: finalBodyHtml, //commeneted  as attachmentts  were overwritten
            englishSubject: isEnglishLanguage(language) ? "" : englishSubject,
            englishBody: isEnglishLanguage(language) ? "" : englishBody,
            language,
            status: "SENT",
            assignedAgent: thread.assigned_agent || sender
          });
        } else {
          // Backward-compatible fallback for older drafts without an engagement ID.
          const engagement = await createEmailEngagement({
            contactId: thread.hubspot_contact_id,
            contactEmail: thread.contact_email,
            ccEmails,
            ccContactIds,
            subject: finalSubject,
            bodyHtml: finalBodyHtml,
            englishSubject: isEnglishLanguage(language) ? "" : englishSubject,
            englishBody: isEnglishLanguage(language) ? "" : englishBody,
            language,
            status: "SENT",
            assignedAgent: thread.assigned_agent || sender
          });
          hubspotEngagementId = engagement?.engagement?.id || null;
        }

        if (hubspotEngagementId) {
          await emailThreadService.updateMessageHubSpotEngagement({
            graphMessageId: sentMessageId,
            hubspotEngagementId,
            englishSubject: englishSubject || null,
            englishBody: englishBody || null
          });
          await emailThreadService.setThreadHubSpotEngagement(threadId, hubspotEngagementId);
        }

        const tracking = await Promise.allSettled(
          [...new Set([thread.hubspot_contact_id, ...ccContactIds].filter(Boolean).map(String))]
            .map(contactId => updateLastEmailDetails(contactId, {
              sentAt: sendResult?.sentDateTime || new Date().toISOString(),
              subject: finalSubject,
              messageId: sendResult?.internetMessageId || sentMessageId,
              webLink: sendResult?.webLink || "",
              threadId: thread.id
            }))
        );
        for (const result of tracking) {
          if (result.status === "rejected") {
            console.error("[emailSend] HubSpot last-email contact update failed:", result.reason.message);
          }
        }

        try {
          if (thread.hubspot_contact_id) {
            await leadReviewService.markLeadReviewSent(thread.hubspot_contact_id);
          }
        } catch (reviewError) {
          console.error(
            "[emailRoutes] HubSpot lead review status update failed:",
            reviewError.message
          );
        }
      } catch (hubspotError) {
        console.error(
          "[emailRoutes] HubSpot engagement create/update failed:",
          hubspotError.message
        );
      }
    }

    console.log({
      threadId,
      graphMessageId: sentMessageId || draft.id,
      draftGraphMessageId:expectedGraphMessageId,
      hubspotEngagementId,
      sentWebLink
    });

    
    if (feedbackEvaluation) {
      try {
        await feedbackMemoryService.recordFeedback({
          agent: thread.assigned_agent,
          contactId: thread.hubspot_contact_id,
          companyId: thread.hubspot_company_id,
          contentType: "email",
          evaluation: feedbackEvaluation
        });
      } catch (feedbackError) {
        console.error("[emailRoutes] Draft feedback persistence failed:", feedbackError.message);
      }
    }

    let quotationSent = null;
    if (quotationAttachment?.attach) {
      try {
        quotationSent = await quotationService.markQuotationSent({
          quotationId: quotationAttachment.quotation_id
        });
      } catch (quotationError) {
        console.error(
          "[emailSend] Quotation status update failed after a successful send:",
          quotationError.message
        );
        quotationSent = { updated: false, warning: quotationError.message };
      }
    }

    return {
      success: true,
      quotation: quotationSent,
      quotation_reference: quotationAttachment?.reference_code || null,
      quotation_pdf: quotationAttachment?.pdf_path || null,
      thread_id: Number(threadId),
      message_id: sentMessageId || draft.id,
      conversation_id: sendResult?.conversationId,
      internet_message_id: sendResult?.internetMessageId,
      web_link: sentWebLink,
      sent_web_link: sentWebLink,
      draft_web_link: draft.webLink || dbDraft?.draft_web_link || dbDraft?.web_link || null,
      graph_message_id: sentMessageId || draft.id,
      hubspot_engagement_id: hubspotEngagementId,
      status: "WAITING_REPLY"
    };
}

module.exports = { sendThreadDraft };
