-- Reply intent classification + confirmed reply-action workflows.
-- Additive only: does not alter existing thread/message status semantics.

ALTER TABLE avr_email_messages
  ADD COLUMN reply_intent VARCHAR(64) NULL AFTER status,
  ADD COLUMN reply_extracted_json JSON NULL AFTER reply_intent,
  ADD COLUMN reply_intent_confidence DECIMAL(4,3) NULL AFTER reply_extracted_json;

CREATE TABLE IF NOT EXISTS avr_reply_actions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  thread_id BIGINT UNSIGNED NOT NULL,
  message_id BIGINT UNSIGNED NULL,
  action_type VARCHAR(64) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'manual_review',
  scheduled_at DATETIME NULL,
  confirmed_at DATETIME NULL,
  completed_at DATETIME NULL,
  hubspot_contact_id BIGINT UNSIGNED NULL,
  hubspot_company_id BIGINT UNSIGNED NULL,
  outlook_reminder_id VARCHAR(512) NULL,
  outlook_graph_message_id VARCHAR(512) NULL,
  pageo_thread_id BIGINT UNSIGNED NULL,
  pageo_message_id BIGINT UNSIGNED NULL,
  hubspot_engagement_id BIGINT UNSIGNED NULL,
  hubspot_sync_status VARCHAR(32) NULL,
  source_thread_id BIGINT UNSIGNED NULL,
  extracted_json JSON NULL,
  error_message TEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_avr_reply_actions_due (action_type, status, scheduled_at),
  KEY idx_avr_reply_actions_thread (thread_id),
  KEY idx_avr_reply_actions_status (status),
  CONSTRAINT fk_avr_reply_actions_thread
    FOREIGN KEY (thread_id) REFERENCES avr_email_threads (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
