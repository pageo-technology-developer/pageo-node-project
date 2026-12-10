-- Email thread management schema (WordPress MySQL)
-- Tables use avr_ prefix. Run once if columns are missing.

CREATE TABLE IF NOT EXISTS avr_email_threads (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  provider VARCHAR(32) NOT NULL DEFAULT 'GRAPH',
  provider_thread_id VARCHAR(512) NOT NULL,
  hubspot_contact_id BIGINT UNSIGNED NULL,
  hubspot_company_id BIGINT UNSIGNED NULL,
  hubspot_engagement_id BIGINT UNSIGNED NULL,
  contact_email VARCHAR(320) NULL,
  company_name VARCHAR(255) NULL,
  assigned_agent VARCHAR(320) NULL,
  language VARCHAR(16) NOT NULL DEFAULT 'en',
  subject VARCHAR(998) NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
  last_activity DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_avr_email_threads_provider_thread (provider, provider_thread_id),
  KEY idx_avr_email_threads_status (status),
  KEY idx_avr_email_threads_assigned_agent (assigned_agent),
  KEY idx_avr_email_threads_contact_email (contact_email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avr_email_messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  thread_id BIGINT UNSIGNED NOT NULL,
  graph_message_id VARCHAR(512) NOT NULL,
  internet_message_id VARCHAR(512) NULL,
  direction ENUM('OUTGOING', 'INCOMING') NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
  sender_email VARCHAR(320) NULL,
  recipient_email VARCHAR(320) NULL,
  subject VARCHAR(998) NULL,
  created_datetime DATETIME NULL,
  web_link TEXT NULL,
  raw_json JSON NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_avr_email_messages_graph_id (graph_message_id),
  KEY idx_avr_email_messages_thread_id (thread_id),
  KEY idx_avr_email_messages_internet_id (internet_message_id),
  CONSTRAINT fk_avr_email_messages_thread
    FOREIGN KEY (thread_id) REFERENCES avr_email_threads (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avr_thread_memory (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  thread_id BIGINT UNSIGNED NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  summary TEXT NULL,
  open_questions TEXT NULL,
  next_action VARCHAR(512) NULL,
  updated_by VARCHAR(64) NOT NULL DEFAULT 'AI',
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_avr_thread_memory_thread_version (thread_id, version),
  CONSTRAINT fk_avr_thread_memory_thread
    FOREIGN KEY (thread_id) REFERENCES avr_email_threads (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
