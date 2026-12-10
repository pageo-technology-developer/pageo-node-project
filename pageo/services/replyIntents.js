const REPLY_INTENTS = {
  FOLLOW_UP: "follow_up",
  ALTERNATE_CONTACT: "alternate_contact",
  MEETING_REQUEST: "meeting_request",
  NOT_INTERESTED: "not_interested",
  PRODUCT_TECHNICAL_QUERY: "product_technical_query",
  PRICING_REQUEST: "pricing_request",
  MANUAL_REVIEW: "manual_review"
};

function normalizeIntent(value) {
  const raw = String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

  const aliases = {
    followup: REPLY_INTENTS.FOLLOW_UP,
    next_available_date: REPLY_INTENTS.FOLLOW_UP,
    next_available: REPLY_INTENTS.FOLLOW_UP,
    alternate: REPLY_INTENTS.ALTERNATE_CONTACT,
    alternative_contact: REPLY_INTENTS.ALTERNATE_CONTACT,
    meeting: REPLY_INTENTS.MEETING_REQUEST,
    meeting_requested: REPLY_INTENTS.MEETING_REQUEST,
    notinterested: REPLY_INTENTS.NOT_INTERESTED,
    no_interest: REPLY_INTENTS.NOT_INTERESTED,
    technical_query: REPLY_INTENTS.PRODUCT_TECHNICAL_QUERY,
    product_query: REPLY_INTENTS.PRODUCT_TECHNICAL_QUERY,
    technical: REPLY_INTENTS.PRODUCT_TECHNICAL_QUERY,
    pricing: REPLY_INTENTS.PRICING_REQUEST,
    price_request: REPLY_INTENTS.PRICING_REQUEST,
    quotation_request: REPLY_INTENTS.PRICING_REQUEST,
    quote_request: REPLY_INTENTS.PRICING_REQUEST,
    unknown: REPLY_INTENTS.MANUAL_REVIEW,
    unclear: REPLY_INTENTS.MANUAL_REVIEW
  };

  if (Object.values(REPLY_INTENTS).includes(raw)) {
    return raw;
  }
  return aliases[raw] || REPLY_INTENTS.MANUAL_REVIEW;
}

function normalizeIntents(result = {}) {
  const fromArray = Array.isArray(result.intents)
    ? result.intents.map(normalizeIntent)
    : [];
  const fromSingle = result.intent ? [normalizeIntent(result.intent)] : [];
  const merged = [...new Set([...fromArray, ...fromSingle].filter(Boolean))];

  if (!merged.length) {
    return [REPLY_INTENTS.MANUAL_REVIEW];
  }

  // Drop manual_review when any concrete intent is present.
  const concrete = merged.filter((intent) => intent !== REPLY_INTENTS.MANUAL_REVIEW);
  return concrete.length ? concrete : [REPLY_INTENTS.MANUAL_REVIEW];
}

module.exports = { REPLY_INTENTS, normalizeIntent, normalizeIntents };
