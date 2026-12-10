/**
 * Fixed-scale decimal arithmetic for quotation totals.
 * Values stay as decimal strings; no IEEE floating-point money math.
 */

function assertDecimal(value, label) {
  const text = String(value ?? "").trim();
  if (!/^-?\d+(\.\d+)?$/.test(text)) {
    throw new Error(`${label} must be a decimal number`);
  }
  return text;
}

function toScaled(value, scale, label) {
  const text = assertDecimal(value, label);
  const negative = text.startsWith("-");
  const [whole, frac = ""] = text.replace("-", "").split(".");
  if (frac.length > scale) {
    throw new Error(`${label} supports at most ${scale} decimal places`);
  }
  const padded = (frac + "0".repeat(scale)).slice(0, scale);
  const scaled =
    BigInt(whole || "0") * 10n ** BigInt(scale) + BigInt(padded || "0");
  return negative ? -scaled : scaled;
}

function fromScaled(scaled, scale) {
  const negative = scaled < 0n;
  const abs = negative ? -scaled : scaled;
  const base = 10n ** BigInt(scale);
  const whole = abs / base;
  const frac = (abs % base).toString().padStart(scale, "0");
  const trimmed = frac.replace(/0+$/, "");
  const body = trimmed ? `${whole}.${trimmed}` : String(whole);
  return negative ? `-${body}` : body;
}

function roundHalfUp(scaled, fromScale, toScale) {
  if (toScale > fromScale) {
    return scaled * 10n ** BigInt(toScale - fromScale);
  }
  if (toScale === fromScale) return scaled;
  const drop = fromScale - toScale;
  const factor = 10n ** BigInt(drop);
  const sign = scaled < 0n ? -1n : 1n;
  const abs = scaled < 0n ? -scaled : scaled;
  const quotient = abs / factor;
  const remainder = abs % factor;
  const half = factor / 2n;
  const rounded = remainder >= half ? quotient + 1n : quotient;
  return sign * rounded;
}

function money(scaledHigh, highScale = 8) {
  return fromScaled(roundHalfUp(scaledHigh, highScale, 2), 2);
}

/**
 * Line: qty * unit_price, then percent discount, then tax on the net amount.
 * qty scale 3, price scale 4, rates scale 2.
 */
function calculateLine(input = {}) {
  const quantity = toScaled(input.quantity, 3, "quantity");
  if (quantity <= 0n) {
    throw new Error("quantity must be greater than zero");
  }
  const unitPrice = toScaled(input.unit_price, 4, "unit_price");
  if (unitPrice < 0n) {
    throw new Error("unit_price cannot be negative");
  }
  const discountPercent = toScaled(input.discount_percent ?? "0", 2, "discount_percent");
  const taxRate = toScaled(input.tax_rate ?? "0", 2, "tax_rate");
  if (discountPercent < 0n || discountPercent > 10000n) {
    throw new Error("discount_percent must be between 0 and 100");
  }
  if (taxRate < 0n || taxRate > 10000n) {
    throw new Error("tax_rate must be between 0 and 100");
  }

  // qty(3) * price(4) => scale 7
  const gross = quantity * unitPrice;
  // discount percent scale 2; divide by 10000 (100 * 100 for the extra rate scale... )
  // percent 12.50 is scaled 1250 at scale 2. gross * 1250 / 10000 keeps scale 7? 
  // 100% = 10000 at scale 2. divide by 100 * 10^2 = 10000.
  const discount = (gross * discountPercent) / 10000n;
  const net = gross - discount;
  const tax = (net * taxRate) / 10000n;
  const total = net + tax;

  return {
    quantity: fromScaled(quantity, 3),
    unit_price: fromScaled(unitPrice, 4),
    discount_percent: fromScaled(discountPercent, 2),
    tax_rate: fromScaled(taxRate, 2),
    line_subtotal: money(gross, 7),
    line_discount: money(discount, 7),
    line_tax: money(tax, 7),
    line_total: money(total, 7)
  };
}

function addMoney(a, b) {
  return fromScaled(toScaled(a, 2, "amount") + toScaled(b, 2, "amount"), 2);
}

function calculateTotals(lines = [], shippingAmount = "0") {
  let subtotal = "0";
  let discountTotal = "0";
  let taxTotal = "0";
  for (const line of lines) {
    subtotal = addMoney(subtotal, line.line_subtotal);
    discountTotal = addMoney(discountTotal, line.line_discount);
    taxTotal = addMoney(taxTotal, line.line_tax);
  }
  const shipping = fromScaled(toScaled(shippingAmount || "0", 2, "shipping_amount"), 2);
  if (toScaled(shipping, 2, "shipping_amount") < 0n) {
    throw new Error("shipping_amount cannot be negative");
  }
  const net = addMoney(subtotal, `-${discountTotal}`);
  const grand = addMoney(addMoney(net, taxTotal), shipping);
  return {
    subtotal,
    discount_total: discountTotal,
    tax_total: taxTotal,
    shipping_amount: shipping,
    grand_total: grand
  };
}

module.exports = {
  toScaled,
  fromScaled,
  calculateLine,
  calculateTotals,
  addMoney
};
