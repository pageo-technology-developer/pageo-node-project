/**
 * Modular response planning for subsequent (non-first) PAGEO emails.
 * First-mail generation continues to use the standard prompt path unchanged.
 */

const { REPLY_INTENTS, normalizeIntents } = require("./replyIntents");

const RESPONSE_MODULES = {
  TECHNICAL: "technical",
  PRICING: "pricing",
  GENERAL: "general"
};

function hasIntent(intents, target) {
  return normalizeIntents({ intents }).includes(target);
}

/**
 * Resolve which response modules to generate from multi-label intents.
 */
function resolveResponseModules(classification = {}) {
  const intents = normalizeIntents(classification);
  const modules = [];

  if (hasIntent(intents, REPLY_INTENTS.PRODUCT_TECHNICAL_QUERY)) {
    modules.push(RESPONSE_MODULES.TECHNICAL);
  }
  if (hasIntent(intents, REPLY_INTENTS.PRICING_REQUEST)) {
    modules.push(RESPONSE_MODULES.PRICING);
  }

  if (!modules.length) {
    modules.push(RESPONSE_MODULES.GENERAL);
  }

  return {
    intents,
    modules,
    multi_intent: modules.length > 1,
    needs_datasheet: modules.includes(RESPONSE_MODULES.TECHNICAL),
    needs_quotation: modules.includes(RESPONSE_MODULES.PRICING)
  };
}

/**
 * Prompt fragment appended only for subsequent emails (initial_outreach=false).
 */
function buildModularResponsePromptSection(plan = {}) {
  const modules = Array.isArray(plan.modules) ? plan.modules : [RESPONSE_MODULES.GENERAL];
  const intents = Array.isArray(plan.intents) ? plan.intents : [];
  const multi = modules.length > 1;

  return `
==========================
MULTI-INTENT / MODULAR RESPONSE (SUBSEQUENT EMAIL ONLY)
==========================

This is NOT the first outreach email. Use modular response generation.
Classified reply intents (multi-label): ${JSON.stringify(intents)}
Active response modules: ${JSON.stringify(modules)}

Rules:
- Address EVERY active module in one cohesive email. Do not drop a module because another is present.
- Do NOT rewrite this as a first-contact outreach email.
- Keep the email concise; put detailed technical tables and commercial detail into documents.

${
  modules.includes(RESPONSE_MODULES.TECHNICAL)
    ? `
TECHNICAL MODULE (product_technical_query):
- Answer the customer's technical / specification questions using ONLY product_rag_context / wordpress_products.
- Prefer attaching a Product Datasheet (type "datasheet") for the primary matched product.
- In the email body, give a short accurate technical answer; do not dump full specification tables.
`
    : ""
}

${
  modules.includes(RESPONSE_MODULES.PRICING)
    ? `
PRICING / QUOTATION MODULE (pricing_request):
- Generate a Quotation document (type "quotation") using the PAGEO quotation template fields.
- Use catalog product.price / sku / name from wordpress_products when available.
- NEVER invent prices. If a catalog price is missing, leave price blank and state in pricing_note that commercial confirmation is required.
- Quotation document fields (inside documents[]):
  {
    "type": "quotation",
    "filename": "",
    "quotation": {
      "title": "",
      "introduction": "",
      "recommended_products": [
        { "name": "", "sku": "", "slug": "", "price": "", "notes": "" }
      ],
      "notes": "",
      "pricing_note": "",
      "disclaimer": ""
    }
  }
- Do not say a quotation PDF is already attached. Mario prepares the formal quotation from the draft afterwards. Acknowledge that pricing will be confirmed in that quotation.
`
    : ""
}

${
  multi
    ? `
COMBINED TECHNICAL + PRICING:
- Structure the email so technical points and commercial/quotation points are both covered.
- Attach BOTH a datasheet and a quotation when both modules are active (max 2 documents: datasheet + quotation).
- Prefer datasheet + quotation over presentation when pricing is requested.
`
    : ""
}

Document priority for this reply:
1. quotation when pricing module is active
2. datasheet when technical module is active
3. presentation only if neither quotation nor datasheet applies and it is clearly useful

Populate response_modules in the JSON output as ${JSON.stringify(modules)}.
`
}

/**
 * Ensure AI document list includes required modules for subsequent multi-intent replies.
 */
function ensureModularDocuments(aiEmail = {}, plan = {}, options = {}) {
  if (!plan || (!plan.needs_quotation && !plan.needs_datasheet)) {
    return Array.isArray(aiEmail.documents) ? aiEmail.documents : [];
  }

  const documents = Array.isArray(aiEmail.documents)
    ? [...aiEmail.documents]
    : [];
  const primarySlug =
    aiEmail.primaryProductSlug ||
    options.primaryProductSlug ||
    documents.find((d) => d.productSlug)?.productSlug ||
    options.wordpressProducts?.[0]?.slug ||
    null;

  if (plan.needs_datasheet && !documents.some((d) => d.type === "datasheet")) {
    documents.push({
      type: "datasheet",
      productSlug: primarySlug,
      filename: null,
      datasheet: {
        personalized_intro: "",
        customer_benefits: [],
        recommended_products: [],
        productTranslation: aiEmail.productTranslation || {},
        cta: ""
      }
    });
  }

  if (plan.needs_quotation && !documents.some((d) => d.type === "quotation")) {
    const products = options.wordpressProducts || aiEmail.wordpressProducts || [];
    const matched =
      products.find((p) => p.slug === primarySlug) || products[0] || null;
    documents.push({
      type: "quotation",
      filename: null,
      quotation: {
        title: "PAGEO Quotation",
        introduction: "",
        recommended_products: matched
          ? [
              {
                name: matched.title || matched.name || "",
                sku: matched.sku || "",
                slug: matched.slug || "",
                price: matched.price || "",
                notes: ""
              }
            ]
          : [],
        notes: "",
        pricing_note:
          "Prices are indicative catalog values where available and subject to confirmation.",
        disclaimer:
          "This quotation is provided for discussion purposes. Final commercial terms require PAGEO confirmation."
      }
    });
  }

  return documents;
}

/**
 * Prefer quotation + datasheet for multi-intent over presentation.
 */
function selectModularDocuments(documents = [], plan = {}, max = 2) {
  if (!Array.isArray(documents)) return [];

  const priority = {
    quotation: plan.needs_quotation ? 1 : 50,
    datasheet: plan.needs_datasheet ? 2 : 40,
    presentation: 30
  };

  return [...documents]
    .filter((doc) => doc && priority[doc.type] != null)
    .sort((a, b) => (priority[a.type] || 99) - (priority[b.type] || 99))
    .slice(0, max);
}

module.exports = {
  RESPONSE_MODULES,
  resolveResponseModules,
  buildModularResponsePromptSection,
  ensureModularDocuments,
  selectModularDocuments
};
