-- Quotation records for Draft Emails.
-- Additive only. Does not alter existing email status values.
-- Rollback: DROP TABLE avr_quotation_lines; DROP TABLE avr_quotations;
--           ALTER TABLE avr_email_messages DROP COLUMN quotation_requirement;

ALTER TABLE avr_email_messages
  ADD COLUMN quotation_requirement VARCHAR(32) NULL AFTER status;

CREATE TABLE IF NOT EXISTS avr_quotations (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  reference_code VARCHAR(64) NOT NULL,
  hubspot_contact_id BIGINT UNSIGNED NULL,
  hubspot_company_id BIGINT UNSIGNED NULL,
  thread_id BIGINT UNSIGNED NOT NULL,
  draft_message_id BIGINT UNSIGNED NOT NULL,
  sent_message_id BIGINT UNSIGNED NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
  customer_company VARCHAR(255) NULL,
  contact_name VARCHAR(255) NULL,
  customer_email VARCHAR(320) NULL,
  billing_details TEXT NULL,
  delivery_details TEXT NULL,
  currency CHAR(3) NULL,
  payment_terms VARCHAR(255) NULL,
  delivery_terms VARCHAR(255) NULL,
  incoterms VARCHAR(64) NULL,
  offer_validity VARCHAR(255) NULL,
  warranty VARCHAR(255) NULL,
  notes TEXT NULL,
  shipping_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
  subtotal DECIMAL(14,2) NOT NULL DEFAULT 0,
  discount_total DECIMAL(14,2) NOT NULL DEFAULT 0,
  tax_total DECIMAL(14,2) NOT NULL DEFAULT 0,
  grand_total DECIMAL(14,2) NOT NULL DEFAULT 0,
  pdf_path VARCHAR(512) NULL,
  pdf_generated_at DATETIME NULL,
  sent_at DATETIME NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_avr_quotations_reference (reference_code),
  UNIQUE KEY uq_avr_quotations_draft_message (draft_message_id),
  KEY idx_avr_quotations_thread (thread_id),
  CONSTRAINT fk_avr_quotations_thread
    FOREIGN KEY (thread_id) REFERENCES avr_email_threads (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS avr_quotation_lines (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  quotation_id BIGINT UNSIGNED NOT NULL,
  sort_order INT UNSIGNED NOT NULL DEFAULT 0,
  product_slug VARCHAR(191) NULL,
  product_name VARCHAR(255) NOT NULL,
  sku VARCHAR(64) NULL,
  quantity DECIMAL(12,3) NOT NULL,
  unit_of_measure VARCHAR(32) NULL,
  unit_price DECIMAL(14,4) NOT NULL,
  discount_percent DECIMAL(6,2) NOT NULL DEFAULT 0,
  tax_rate DECIMAL(6,2) NOT NULL DEFAULT 0,
  line_subtotal DECIMAL(14,2) NOT NULL DEFAULT 0,
  line_discount DECIMAL(14,2) NOT NULL DEFAULT 0,
  line_tax DECIMAL(14,2) NOT NULL DEFAULT 0,
  line_total DECIMAL(14,2) NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY idx_avr_quotation_lines_quotation (quotation_id),
  CONSTRAINT fk_avr_quotation_lines_quotation
    FOREIGN KEY (quotation_id) REFERENCES avr_quotations (id)
    ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
