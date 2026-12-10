-- Distilled, reusable feedback learned from edits to AI-generated content.
-- Raw drafts/diffs must never be written to these tables.

-- Temporary comparison source; these values are cleared immediately after send.
ALTER TABLE avr_email_messages
  ADD COLUMN original_ai_subject VARCHAR(998) NULL AFTER subject,
  ADD COLUMN original_ai_body MEDIUMTEXT NULL AFTER original_ai_subject;

CREATE TABLE IF NOT EXISTS avr_agent_memories (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  type VARCHAR(64) NOT NULL DEFAULT 'writing_preference',
  content_type VARCHAR(64) NOT NULL DEFAULT 'email',
  agent VARCHAR(320) NOT NULL,
  contact_id BIGINT UNSIGNED NULL,
  company_id BIGINT UNSIGNED NULL,
  scope_key VARCHAR(768) NOT NULL,
  summary VARCHAR(512) NOT NULL,
  preference_hash CHAR(64) NOT NULL,
  times_observed INT UNSIGNED NOT NULL DEFAULT 1,
  confidence DECIMAL(5,4) NOT NULL DEFAULT 0.6000,
  active TINYINT(1) NOT NULL DEFAULT 1,
  last_observed_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_avr_agent_memory_scope_preference (scope_key, content_type, preference_hash),
  KEY idx_avr_agent_memory_contact (contact_id, active, confidence),
  KEY idx_avr_agent_memory_company (company_id, active, confidence),
  KEY idx_avr_agent_memory_agent (agent, active, confidence)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avr_agent_feedback_analytics (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  agent VARCHAR(320) NOT NULL,
  contact_id BIGINT UNSIGNED NULL,
  company_id BIGINT UNSIGNED NULL,
  content_type VARCHAR(64) NOT NULL DEFAULT 'email',
  scope_key VARCHAR(768) NOT NULL,
  accepted_without_changes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  edited_drafts BIGINT UNSIGNED NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_avr_feedback_analytics_scope (scope_key, content_type)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
