const test = require("node:test");
const assert = require("node:assert/strict");
const { calculateLine, calculateTotals } = require("../pageo/services/quotationMoney");
const {
  requirementFromClassification
} = require("../pageo/services/quotationRequirement");
const { buildQuotationMergeData } = require("../pageo/services/template.service");

test("quotation line totals use decimal rounding", () => {
  const line = calculateLine({
    quantity: "2",
    unit_price: "10.5",
    discount_percent: "10",
    tax_rate: "20"
  });
  assert.equal(line.line_subtotal, "21");
  assert.equal(line.line_discount, "2.1");
  assert.equal(line.line_tax, "3.78");
  assert.equal(line.line_total, "22.68");
  const totals = calculateTotals([line], "1.5");
  assert.equal(totals.grand_total, "24.18");
});

test("pricing intent marks a quotation required without creating one", () => {
  assert.equal(
    requirementFromClassification({
      intent: "pricing_request",
      intents: ["pricing_request"],
      confidence: 0.9
    }),
    "REQUIRED"
  );
  assert.equal(
    requirementFromClassification({
      intent: "product_technical_query",
      intents: ["product_technical_query", "pricing_request"],
      confidence: 0.8
    }, { needs_quotation: true, needs_datasheet: true }),
    "REQUIRED"
  );
  assert.equal(
    requirementFromClassification({
      intent: "product_technical_query",
      intents: ["product_technical_query"],
      confidence: 0.9
    }),
    "NOT_REQUIRED"
  );
  assert.equal(
    requirementFromClassification({
      intent: "manual_review",
      intents: ["manual_review"],
      confidence: 0.3
    }),
    "REVIEW"
  );
});

test("persisted quotation values are rendered into the PDF template data", () => {
  const merged = buildQuotationMergeData({
    quotation: {
      title: "Quotation",
      reference_code: "PAGEO-Q-00001",
      date: "2026-10-09",
      currency: "EUR",
      line_items: [
        {
          product_name: "Sensor",
          sku: "AR006",
          quantity: "2",
          unit_price: "10.50",
          discount_percent: "0",
          tax_rate: "0",
          line_total: "21"
        }
      ],
      subtotal: "21",
      discount_total: "0",
      tax_total: "0",
      shipping_amount: "0",
      grand_total: "21",
      payment_terms: "30 days"
    },
    customer: { company: "Aviorace", firstname: "Mario" }
  });
  assert.match(merged.sections.products, /PAGEO-Q-00001/);
  assert.match(merged.sections.products, /Sensor/);
  assert.match(merged.sections.products, /EUR 21/);
  assert.match(merged.sections.commercial, /30 days/);
});
