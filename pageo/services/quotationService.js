const fs = require("fs");
const path = require("path");
const axios = require("axios");
const db = require("../../config/database");
const { calculateLine, calculateTotals } = require("./quotationMoney");
const {
  REQUIREMENT,
  requirementFromClassification
} = require("./quotationRequirement");
const { generateQuotation } = require("./generateattachements/quotation.service");

const PDF_DIR = path.join(__dirname, "../storage/quotations");
const HS_BASE = "https://api.hubapi.com";

let schemaReady = null;

function httpError(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

async function ensureSchema() {
  if (!schemaReady) {
    schemaReady = applySchema().catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  return schemaReady;
}

async function applySchema() {
  const [columns] = await db.execute(
    "SHOW COLUMNS FROM avr_email_messages LIKE 'quotation_requirement'"
  );
  if (!columns.length) {
    await db.execute(
      "ALTER TABLE avr_email_messages ADD COLUMN quotation_requirement VARCHAR(32) NULL AFTER status"
    );
  }

  await db.execute(`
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
      vat VARCHAR(255) NULL,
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
      KEY idx_avr_quotations_thread (thread_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  const [vatColumns] = await db.execute("SHOW COLUMNS FROM avr_quotations LIKE 'vat'");
  if (!vatColumns.length) {
    try {
      await db.execute("ALTER TABLE avr_quotations ADD COLUMN vat VARCHAR(255) NULL");
    } catch (err) {
      if (err.code !== "ER_DUP_FIELDNAME") throw err;
    }
  }

  await db.execute(`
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
      KEY idx_avr_quotation_lines_quotation (quotation_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);
}

async function getThread(threadId) {
  const [rows] = await db.execute(
    `SELECT * FROM avr_email_threads WHERE id = ? LIMIT 1`,
    [threadId]
  );
  return rows[0] || null;
}

async function getLatestDraftMessage(threadId) {
  const [rows] = await db.execute(
    `
    SELECT *
    FROM avr_email_messages
    WHERE thread_id = ?
      AND direction = 'OUTGOING'
      AND status = 'DRAFT'
    ORDER BY id DESC
    LIMIT 1
    `,
    [threadId]
  );
  return rows[0] || null;
}

async function getLines(quotationId) {
  const [rows] = await db.execute(
    `
    SELECT *
    FROM avr_quotation_lines
    WHERE quotation_id = ?
    ORDER BY sort_order ASC, id ASC
    `,
    [quotationId]
  );
  return rows.map(normalizeLine);
}

function decimalString(value) {
  if (value == null || value === "") return null;
  return String(value);
}

function normalizeLine(row) {
  return {
    id: row.id,
    sort_order: row.sort_order,
    product_slug: row.product_slug || null,
    product_name: row.product_name,
    sku: row.sku || "",
    quantity: decimalString(row.quantity),
    unit_of_measure: row.unit_of_measure || "",
    unit_price: decimalString(row.unit_price),
    discount_percent: decimalString(row.discount_percent),
    tax_rate: decimalString(row.tax_rate),
    line_subtotal: decimalString(row.line_subtotal),
    line_discount: decimalString(row.line_discount),
    line_tax: decimalString(row.line_tax),
    line_total: decimalString(row.line_total)
  };
}

function presentQuotation(row, lines) {
  console.log('inside presentQuotation');
  if (!row) return null;
  return {
    id: row.id,
    reference_code: row.reference_code,
    hubspot_contact_id: row.hubspot_contact_id,
    hubspot_company_id: row.hubspot_company_id,
    thread_id: row.thread_id,
    draft_message_id: row.draft_message_id,
    sent_message_id: row.sent_message_id,
    status: row.status,
    customer_company: row.customer_company || "",
    contact_name: row.contact_name || "",
    customer_email: row.customer_email || "",
    billing_details: row.billing_details || "",
    vat:row.vat || "",
    delivery_details: row.delivery_details || "",
    currency: row.currency || "",
    payment_terms: row.payment_terms || "",
    delivery_terms: row.delivery_terms || "",
    incoterms: row.incoterms || "",
    offer_validity: row.offer_validity || "",
    warranty: row.warranty || "",
    notes: row.notes || "",
    shipping_amount: decimalString(row.shipping_amount) || "0",
    subtotal: decimalString(row.subtotal) || "0",
    discount_total: decimalString(row.discount_total) || "0",
    tax_total: decimalString(row.tax_total) || "0",
    grand_total: decimalString(row.grand_total) || "0",
    pdf_path: row.pdf_path || null,
    pdf_generated_at: row.pdf_generated_at || null,
    sent_at: row.sent_at || null,
    version: row.version,
    created_at: row.created_at,
    updated_at: row.updated_at,
    lines
  };
}

async function loadQuotationByDraft(draftMessageId) {
  const [rows] = await db.execute(
    `SELECT * FROM avr_quotations WHERE draft_message_id = ? LIMIT 1`,
    [draftMessageId]
  );
  if (!rows[0]) return null;
  const lines = await getLines(rows[0].id);
  return presentQuotation(rows[0], lines);
}

async function getDraftQuotationState(threadId) {
  await ensureSchema();
  const thread = await getThread(threadId);
  if (!thread) {
    throw httpError(404, "Thread not found");
  }
  const draft = await getLatestDraftMessage(threadId);
  const requirement = draft?.quotation_requirement || REQUIREMENT.NOT_REQUIRED;
  const quotation = draft ? await loadQuotationByDraft(draft.id) : null;
  return {
    thread_id: Number(threadId),
    draft_message_id: draft?.id || null,
    draft_status: draft?.status || null,
    quotation_requirement: requirement,
    quotation,
    editor_path: `/email/drafts/${threadId}/quotation`,
    can_create: requirement === REQUIREMENT.REQUIRED && !quotation && Boolean(draft),
    can_edit: Boolean(quotation) && quotation.status !== "SENT",
    send_blocked:
      requirement === REQUIREMENT.REQUIRED && validateReady(quotation).length > 0
  };
}

async function recordDraftRequirement({ messageId, classification, modularPlan }) {
  if (!messageId) return { updated: false };
  await ensureSchema();
  const requirement = requirementFromClassification(classification, modularPlan);
  await db.execute(
    `UPDATE avr_email_messages SET quotation_requirement = ? WHERE id = ? AND quotation_requirement IS NULL`,
    [requirement, messageId]
  );
  return { updated: true, quotation_requirement: requirement };
}

async function setRequirement(threadId, requirement) {
  await ensureSchema();
  if (!Object.values(REQUIREMENT).includes(requirement)) {
    throw httpError(400, "quotation_requirement must be NOT_REQUIRED, REQUIRED, or REVIEW");
  }
  const draft = await getLatestDraftMessage(threadId);
  if (!draft) {
    throw httpError(404, "No draft message found for this thread");
  }
  await db.execute(
    `UPDATE avr_email_messages SET quotation_requirement = ? WHERE id = ?`,
    [requirement, draft.id]
  );
  return getDraftQuotationState(threadId);
}

async function fetchHubSpotContact(email) {
  if (!email || !process.env.HUBSPOT_ACCESS_TOKEN) return null;

  const headers = {
    Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}`,
    "Content-Type": "application/json"
  };

  try {
    // 1. Find the contact by email
    const response = await axios.post(
      `${HS_BASE}/crm/v3/objects/contacts/search`,
      {
        filterGroups: [
          {
            filters: [
              { propertyName: "email", operator: "EQ", value: email }
            ]
          }
        ],
        properties: [
          "email",
          "firstname",
          "lastname",
          "company",
          "prodotti_contatti"
        ],
        limit: 1
      },
      { headers, timeout: 20000 }
    );

    const contact = response.data.results?.[0];
    if (!contact) return null;

    // 2. Retrieve the contact's associated company IDs
    const associationResponse = await axios.get(
      `${HS_BASE}/crm/v4/objects/contacts/${contact.id}/associations/companies`,
      { headers, timeout: 20000 }
    );

    const companyId = associationResponse.data.results?.[0]?.toObjectId;

    if (!companyId) {
      return {
        ...contact,
        companyAddress: null,
        companyAddressMessage: "No associated company found"
      };
    }

    // 3. Fetch the associated company's address
    const companyResponse = await axios.get(
      `${HS_BASE}/crm/v3/objects/companies/${companyId}`,
      {
        headers,
        params: {
          properties: [
            "name",
            "address",
            "address2",
            "city",
            "state",
            "zip",
            "country"
          ].join(",")
        },
        timeout: 20000
      }
    );

    const company = companyResponse.data;
    const properties = company.properties || {};

    return {
      ...contact,
      companyId: company.id,
      companyName: properties.name || contact.properties?.company || "",
      companyAddress: {
        address: properties.address || "",
        address2: properties.address2 || "",
        city: properties.city || "",
        state: properties.state || "",
        zip: properties.zip || "",
        country: properties.country || ""
      }
    };
  } catch (err) {
    console.warn(
      "[quotation] HubSpot contact/company lookup failed:",
      err.response?.data || err.message
    );
    return null;
  }
}

function catalogPrice(product) {
  const raw = product?.price;
  if (raw == null || String(raw).trim() === "") return null;
  if (!/^\d+(\.\d{1,4})?$/.test(String(raw).trim())) return null;
  return String(raw).trim();
}

async function suggestLines(contact) {
  const interest = String(contact?.properties?.prodotti_contatti || "")
    .split(/[;,]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  if (!interest.length) return [];

  let products = [];
  try {
    const catalog = require("./product-catalog.service");
    products = await catalog.loadProductCatalog();
  } catch (err) {
    console.warn("[quotation] Product catalog unavailable:", err.message);
    return [];
  }

  const lines = [];
  for (const token of interest) {
    const match = products.find((product) => {
      const name = String(product.name || "").toLowerCase();
      const slug = String(product.slug || "").toLowerCase();
      const sku = String(product.sku || "").toLowerCase();
      return name === token || slug === token || sku === token || name.includes(token);
    });
    if (!match) continue;
    const price = catalogPrice(match);
    if (!price) continue;
    lines.push({
      product_slug: match.slug || null,
      product_name: match.name,
      sku: match.sku || "",
      quantity: "1",
      unit_of_measure: "",
      unit_price: price,
      discount_percent: "0",
      tax_rate: "0"
    });
    if (lines.length >= 8) break;
  }
  return lines;
}

function normalizeIncomingLines(lines) {
  if (!Array.isArray(lines) || !lines.length) {
    throw httpError(400, "At least one quotation line is required");
  }
  return lines.map((line, index) => {
    const productName = String(line.product_name || "").trim();
    if (!productName) {
      throw httpError(400, `Line ${index + 1} is missing a product name`);
    }
    if (line.unit_price == null || String(line.unit_price).trim() === "") {
      throw httpError(
        400,
        `Line ${index + 1} has no catalog or entered unit price. Enter a price before saving.`
      );
    }
    let priced;
    try {
      priced = calculateLine({
        quantity: line.quantity,
        unit_price: line.unit_price,
        discount_percent: line.discount_percent || "0",
        tax_rate: line.tax_rate || "0"
      });
    } catch (err) {
      throw httpError(400, `Line ${index + 1}: ${err.message}`);
    }
    return {
      sort_order: index,
      product_slug: line.product_slug ? String(line.product_slug).slice(0, 191) : null,
      product_name: productName.slice(0, 255),
      sku: String(line.sku || "").slice(0, 64),
      unit_of_measure: String(line.unit_of_measure || "").slice(0, 32),
      ...priced
    };
  });
}

function cleanText(value, max) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  return text.slice(0, max);
}

function cleanCurrency(value) {
  const text = String(value || "").trim().toUpperCase();
  if (!text) return null;
  if (!/^[A-Z]{3}$/.test(text)) {
    throw httpError(400, "currency must be a 3-letter code");
  }
  return text;
}

async function insertLines(conn, quotationId, lines) {
  for (const line of lines) {
    await conn.execute(
      `
      INSERT INTO avr_quotation_lines (
        quotation_id, sort_order, product_slug, product_name, sku,
        quantity, unit_of_measure, unit_price, discount_percent, tax_rate,
        line_subtotal, line_discount, line_tax, line_total
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        quotationId,
        line.sort_order,
        line.product_slug,
        line.product_name,
        line.sku || null,
        line.quantity,
        line.unit_of_measure || null,
        line.unit_price,
        line.discount_percent,
        line.tax_rate,
        line.line_subtotal,
        line.line_discount,
        line.line_tax,
        line.line_total
      ]
    );
  }
}


function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

async function createForDraft(threadId) {
  await ensureSchema();
  const thread = await getThread(threadId);
  if (!thread) throw httpError(404, "Thread not found");
  const draft = await getLatestDraftMessage(threadId);
  if (!draft) throw httpError(404, "No draft message found for this thread");

  const existing = await loadQuotationByDraft(draft.id);
  if (existing) return { created: false, ...await getDraftQuotationState(threadId) };

  if (
    draft.quotation_requirement !== REQUIREMENT.REQUIRED &&
    draft.quotation_requirement !== REQUIREMENT.REVIEW
  ) {
    throw httpError(400, "This draft is not marked as requiring a quotation");
  }

  const contact = await fetchHubSpotContact(thread.contact_email);
  const props = contact?.properties || {};
  const contactName = [props.firstname, props.lastname].filter(Boolean).join(" ").trim();
  const billingAddress = `
    <strong>${escapeHtml(contact?.companyName || props.company || thread.company_name || "")}</strong><br>
    ${escapeHtml(contactName || "")}<br>
    ${escapeHtml(contact?.companyAddress?.address || "")}<br>
    ${escapeHtml(contact?.companyAddress?.address2 || "")}<br>
    ${escapeHtml(contact?.companyAddress?.city || "")}<br>
    ${escapeHtml(contact?.companyAddress?.state || "")}
    ${escapeHtml(contact?.companyAddress?.zip || "")}<br>
    ${escapeHtml(contact?.companyAddress?.country || "")}<br>
    ${props.vat_number
        ? `VAT Number: ${escapeHtml(props.vat_number)}`
        : ""}
`.trim();

  const suggested = (await suggestLines(contact)).map((line) => ({
    ...line,
    quantity: ""
  }));
  const totals = {
    subtotal: "0",
    discount_total: "0",
    tax_total: "0",
    shipping_amount: "0",
    grand_total: "0"
  };

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [locked] = await conn.execute(
      `SELECT id FROM avr_quotations WHERE draft_message_id = ? FOR UPDATE`,
      [draft.id]
    );
    if (locked[0]) {
      await conn.commit();
      return { created: false, ...await getDraftQuotationState(threadId) };
    }

    const placeholder = `PAGEO-Q-TMP-${draft.id}-${Date.now()}`;
    const [inserted] = await conn.execute(
      `
      INSERT INTO avr_quotations (
        reference_code, hubspot_contact_id, hubspot_company_id, thread_id,
        draft_message_id, status, customer_company, contact_name, customer_email,
        shipping_amount, subtotal, discount_total, tax_total, grand_total, billing_details
      ) VALUES (?, ?, ?, ?, ?, 'DRAFT', ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      [
        placeholder,
        thread.hubspot_contact_id || contact?.id || null,
        thread.hubspot_company_id || contact?.companyId || props.associatedcompanyid || null,
        thread.id,
        draft.id,
        props.company || thread.company_name || null,
        contactName || null,
        props.email || thread.contact_email || null,
        totals.shipping_amount,
        totals.subtotal,
        totals.discount_total,
        totals.tax_total,
        totals.grand_total,
        billingAddress
      ]
    );
    const quotationId = inserted.insertId;
    const reference = `PAGEO-Q-${String(quotationId).padStart(5, "0")}`;
    await conn.execute(
      `UPDATE avr_quotations SET reference_code = ? WHERE id = ?`,
      [reference, quotationId]
    );
    await conn.execute(
      `UPDATE avr_email_messages SET quotation_requirement = 'REQUIRED' WHERE id = ?`,
      [draft.id]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    if (err.code === "ER_DUP_ENTRY") {
      return { created: false, ...await getDraftQuotationState(threadId) };
    }
    throw err;
  } finally {
    conn.release();
  }

  return {
    created: true,
    suggested_products: suggested,
    ...await getDraftQuotationState(threadId)
  };
}

async function updateForDraft(threadId, body = {}) {
  await ensureSchema();
  const draft = await getLatestDraftMessage(threadId);
  if (!draft) throw httpError(404, "No draft message found for this thread");
  const existing = await loadQuotationByDraft(draft.id);
  if (!existing) throw httpError(404, "Create a quotation before saving changes");
  if (existing.status === "SENT") {
    throw httpError(409, "This quotation was already sent and can no longer be edited");
  }
  if (Number(existing.thread_id) !== Number(threadId)) {
    throw httpError(403, "Quotation does not belong to this draft");
  }

  const lines = normalizeIncomingLines(body.lines);
  let totals;
  try {
    totals = calculateTotals(lines, body.shipping_amount || "0");
  } catch (err) {
    throw httpError(400, err.message);
  }
  const currency = cleanCurrency(body.currency);

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [locked] = await conn.execute(
      `SELECT id, status, thread_id, version FROM avr_quotations WHERE id = ? FOR UPDATE`,
      [existing.id]
    );
    if (!locked[0] || Number(locked[0].thread_id) !== Number(threadId)) {
      throw httpError(403, "Quotation does not belong to this draft");
    }
    if (locked[0].status === "SENT") {
      throw httpError(409, "This quotation was already sent and can no longer be edited");
    }
    await conn.execute(`DELETE FROM avr_quotation_lines WHERE quotation_id = ?`, [existing.id]);
    await insertLines(conn, existing.id, lines);
    await conn.execute(
      `
      UPDATE avr_quotations
      SET customer_company = ?,
          contact_name = ?,
          customer_email = ?,
          billing_details = ?,
          vat=?,
          delivery_details = ?,
          currency = ?,          
          payment_terms = ?,
          delivery_terms = ?,
          incoterms = ?,
          offer_validity = ?,
          warranty = ?,
          notes = ?,
          shipping_amount = ?,
          subtotal = ?,
          discount_total = ?,
          tax_total = ?,
          grand_total = ?,
          pdf_path = NULL,
          pdf_generated_at = NULL,
          status = 'DRAFT',
          version = version + 1
      WHERE id = ?
      `,
      [
        cleanText(body.customer_company, 255),
        cleanText(body.contact_name, 255),
        cleanText(body.customer_email, 320),
        cleanText(body.billing_details, 4000),
        cleanText(body.vat, 255),
        cleanText(body.delivery_details, 4000),
        currency,
        cleanText(body.payment_terms, 255),
        cleanText(body.delivery_terms, 255),
        cleanText(body.incoterms, 64),
        cleanText(body.offer_validity, 255),
        cleanText(body.warranty, 255),
        cleanText(body.notes, 8000),
        totals.shipping_amount,
        totals.subtotal,
        totals.discount_total,
        totals.tax_total,
        totals.grand_total,
        existing.id
      ]
    );
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return getDraftQuotationState(threadId);
}

function validateReady(quotation) {
  const errors = [];
  if (!quotation) {
    errors.push("Create the quotation before sending.");
    return errors;
  }
  if (!quotation.customer_company && !quotation.contact_name) {
    errors.push("Enter the customer or contact name.");
  }
  if (!quotation.currency) {
    errors.push("Enter the quotation currency.");
  }
  if (!quotation.lines?.length) {
    errors.push("Add at least one quotation line with a price.");
  }
  return errors;
}

async function generatePdfForQuotation(quotation) {
  const file = await generateQuotation(
    {
      filename: `${quotation.reference_code}.pdf`,
      quotation: {
        title: "Quotation",
        reference_code: quotation.reference_code,
        version: quotation.version,
        date: new Date().toISOString().slice(0, 10),
        currency: quotation.currency,
        line_items: quotation.lines,
        vat:quotation.vat,
        payment_terms: quotation.payment_terms,
        delivery_terms: quotation.delivery_terms,
        incoterms: quotation.incoterms,
        offer_validity: quotation.offer_validity,
        warranty: quotation.warranty,
        notes: quotation.notes,
        billing_details: quotation.billing_details,
        delivery_details: quotation.delivery_details,
        shipping_amount: quotation.shipping_amount,
        subtotal: quotation.subtotal,
        discount_total: quotation.discount_total,
        tax_total: quotation.tax_total,
        grand_total: quotation.grand_total
      }
    },
    {
      customer: {
        company: quotation.customer_company,
        firstname: quotation.contact_name,
        email: quotation.customer_email,
        billing_details: quotation.billing_details,
        delivery_details: quotation.delivery_details
      }
    }
  );

  fs.mkdirSync(PDF_DIR, { recursive: true });
  const storedName = `${quotation.reference_code}.pdf`;
  const fullPath = path.join(PDF_DIR, storedName);
  fs.writeFileSync(fullPath, file.buffer);
  await db.execute(
    `
    UPDATE avr_quotations
    SET pdf_path = ?, pdf_generated_at = NOW(), status = 'PDF_READY'
    WHERE id = ? AND status <> 'SENT'
    `,
    [fullPath, quotation.id]
  );
  return {
    filename: file.filename,
    mimeType: "application/pdf",
    buffer: file.buffer,
    path: fullPath
  };
}

async function prepareSendAttachment(threadId) {
  await ensureSchema();
  const draft = await getLatestDraftMessage(threadId);
  if (!draft) return { attach: false };
  const requirement = draft.quotation_requirement || REQUIREMENT.NOT_REQUIRED;
  if (requirement !== REQUIREMENT.REQUIRED) {
    return { attach: false, quotation_requirement: requirement };
  }

  const quotation = await loadQuotationByDraft(draft.id);
  const errors = validateReady(quotation);
  if (errors.length) {
    throw httpError(409, errors.join(" "), { errors });
  }
  if (quotation.status === "SENT") {
    throw httpError(409, "This quotation was already sent.");
  }

  const pdf = await generatePdfForQuotation(quotation);
  return {
    attach: true,
    quotation_id: quotation.id,
    reference_code: quotation.reference_code,
    pdf_path: pdf.path,
    attachment: {
      filename: pdf.filename,
      mimeType: pdf.mimeType,
      buffer: pdf.buffer
    }
  };
}

async function markQuotationSent({ quotationId }) {
  await ensureSchema();
  if (!quotationId) return { updated: false };
  const [result] = await db.execute(
    `
    UPDATE avr_quotations
    SET status = 'SENT',
        sent_at = NOW(),
        sent_message_id = draft_message_id
    WHERE id = ?
      AND status <> 'SENT'
    `,
    [quotationId]
  );
  return { updated: result.affectedRows > 0, quotation_id: quotationId };
}

async function annotateDraftRows(rows) {
  if (!rows?.length) return rows;
  try {
    await ensureSchema();
  } catch (err) {
    console.warn("[quotation] schema unavailable:", err.message);
    return rows;
  }
  const ids = rows.map((row) => row.message_id).filter(Boolean);
  if (!ids.length) return rows;
  const placeholders = ids.map(() => "?").join(",");
  const [quotes] = await db.execute(
    `
    SELECT
      m.id AS message_id,
      m.quotation_requirement,
      q.id AS quotation_id,
      q.reference_code,
      q.status AS quotation_status
    FROM avr_email_messages m
    LEFT JOIN avr_quotations q ON q.draft_message_id = m.id
    WHERE m.id IN (${placeholders})
    `,
    ids
  );
  const byMessage = new Map(quotes.map((row) => [Number(row.message_id), row]));
  for (const row of rows) {
    const match = byMessage.get(Number(row.message_id));
    row.quotation_requirement = match?.quotation_requirement || null;
    row.quotation_id = match?.quotation_id || null;
    row.quotation_reference = match?.reference_code || null;
    row.quotation_status = match?.quotation_status || null;
  }
  return rows;
}

async function searchCatalog(query) {
  const q = String(query || "").trim().toLowerCase();
  if (q.length < 2) return [];
  const catalog = require("./product-catalog.service");
  const products = await catalog.loadProductCatalog();
  return products
    .filter((product) => {
      const blob = `${product.name || ""} ${product.sku || ""} ${product.slug || ""}`.toLowerCase();
      return blob.includes(q);
    })
    .slice(0, 20)
    .map((product) => ({
      slug: product.slug || null,
      product_name: product.name || "",
      sku: product.sku || "",
      unit_price: catalogPrice(product)
    }));
}

module.exports = {
  REQUIREMENT,
  ensureSchema,
  getDraftQuotationState,
  recordDraftRequirement,
  setRequirement,
  createForDraft,
  updateForDraft,
  prepareSendAttachment,
  markQuotationSent,
  annotateDraftRows,
  searchCatalog,
  validateReady
};
