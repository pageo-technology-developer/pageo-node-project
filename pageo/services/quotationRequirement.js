const REQUIREMENT = {
  NOT_REQUIRED: "NOT_REQUIRED",
  REQUIRED: "REQUIRED",
  REVIEW: "REVIEW"
};

/**
 * Uses the existing reply classification. Does not call a second classifier.
 * pricing_request => REQUIRED.
 * Low confidence or manual_review with no pricing label => REVIEW.
 */
function requirementFromClassification(classification = null, modularPlan = null) {
  const intents = Array.isArray(classification?.intents)
    ? classification.intents
    : classification?.intent
      ? [classification.intent]
      : [];
  const scores = classification?.intent_scores || {};
  const hasPricing =
    Boolean(modularPlan?.needs_quotation) || intents.includes("pricing_request");

  if (hasPricing) {
    const score = Number(
      scores.pricing_request != null
        ? scores.pricing_request
        : classification?.confidence
    );
    if (Number.isFinite(score) && score > 0 && score < 0.45 && !modularPlan?.needs_quotation) {
      return REQUIREMENT.REVIEW;
    }
    return REQUIREMENT.REQUIRED;
  }

  const confidence = Number(classification?.confidence);
  if (
    classification &&
    (classification.intent === "manual_review" ||
      (Number.isFinite(confidence) && confidence > 0 && confidence < 0.4))
  ) {
    return REQUIREMENT.REVIEW;
  }

  return REQUIREMENT.NOT_REQUIRED;
}

module.exports = {
  REQUIREMENT,
  requirementFromClassification
};
