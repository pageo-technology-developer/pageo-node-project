-- Snapshot agent/language on messages so thread assignment changes
-- do not erase historical assignment context for older messages.

ALTER TABLE avr_email_messages
  ADD COLUMN assigned_agent VARCHAR(320) NULL AFTER recipient_email,
  ADD COLUMN language VARCHAR(64) NULL AFTER assigned_agent;

ALTER TABLE avr_email_messages
  ADD KEY idx_avr_email_messages_assigned_agent (assigned_agent);
