-- Store HubSpot engagement per draft message to avoid duplicate engagements on send.
-- Also keep the AI English translation for non-English drafts.

ALTER TABLE avr_email_messages
  ADD COLUMN hubspot_engagement_id BIGINT UNSIGNED NULL AFTER web_link,
  ADD COLUMN english_subject VARCHAR(998) NULL AFTER hubspot_engagement_id,
  ADD COLUMN english_body MEDIUMTEXT NULL AFTER english_subject;

ALTER TABLE avr_email_messages
  ADD KEY idx_avr_email_messages_hubspot_engagement (hubspot_engagement_id);
