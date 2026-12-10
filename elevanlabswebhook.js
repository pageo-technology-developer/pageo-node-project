const express = require("express");
console.log("EMAIL WEBHOOK ROUTER LOADED");
const { checkEmailAndOrders, fetchOrdersByOrderNumberOrDate } = require("./email-check-service");
const { writeToHubSpot } = require("./pageo/hubspot/writer");
const router = express.Router();
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_CANDIDATES = 3;

const STRUCTURAL_TOKEN_MAP = {
  at: "@",
  dot: ".",
  period: ".",
  underscore: "_",
  dash: "-",
  hyphen: "-",
};

const PHONETIC_TOKEN_OPTIONS = {
  bee: ["b"],
  be: ["b"],
  sea: ["c"],
  see: ["c"],
  cue: ["q"],
  queue: ["q"],
  why: ["y"],
  you: ["u"],
  jay: ["j"],
  kay: ["k"],
  oh: ["o", "0"],
  zero: ["0", "o"],
  one: ["1"],
  won: ["1"],
  two: ["2"],
  to: ["2"],
  too: ["2"],
  three: ["3"],
  four: ["4"],
  for: ["4"],
  five: ["5"],
  six: ["6"],
  seven: ["7"],
  eight: ["8"],
  ate: ["8"],
  nine: ["9"],
 };

function normalizeEmail(input) {
  return (input || "")
    .toLowerCase()
    .trim()
    .replace(/ at direct/g, " at ")
    .replace(/ at /g, "@")
    .replace(/ dot /g, ".")
    .replace(/ underscore /g, "_")
    .replace(/ dash /g, "-")
    .replace(/\s+/g, "")
    .replace(/atdirectgmail\./g, "@gmail.");
}

function expandTokenOptions(rawInput) {
  const tokens = (rawInput || "")
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) return [];

  return tokens.map((token) => {
    if (STRUCTURAL_TOKEN_MAP[token]) {
      return [STRUCTURAL_TOKEN_MAP[token]];
    }
    if (PHONETIC_TOKEN_OPTIONS[token]) {
      return [token, ...PHONETIC_TOKEN_OPTIONS[token]];
    }
    return [token];
  });
}

function buildCandidateCombinations(tokenOptions, maxCandidates) {
  const candidates = [];

  function backtrack(index, current) {
    if (candidates.length >= maxCandidates) return;
    if (index === tokenOptions.length) {
      candidates.push(current.join(""));
      return;
    }

    for (const option of tokenOptions[index]) {
      if (candidates.length >= maxCandidates) break;
      current.push(option);
      backtrack(index + 1, current);
      current.pop();
    }
  }

  backtrack(0, []);
  return candidates;
}

function generateEmailCandidates(rawInput, maxCandidates = MAX_CANDIDATES) {
  const normalized = normalizeEmail(rawInput);
  const tokenOptions = expandTokenOptions(rawInput);
  const combinationCandidates = buildCandidateCombinations(tokenOptions, maxCandidates * 4);
  const merged = [normalized, ...combinationCandidates];

  const uniqueValid = [];
  for (const candidate of merged) {
    if (!candidate) continue;
    if (!EMAIL_REGEX.test(candidate)) continue;
    if (uniqueValid.includes(candidate)) continue;
    uniqueValid.push(candidate);
    if (uniqueValid.length >= maxCandidates) break;
  }

  return uniqueValid;
}

function buildFallbackEmails(email, maxCount = 2) {
  const unique = [];
  const pushIfValid = (candidate) => {
    if (!candidate) return;
    if (!EMAIL_REGEX.test(candidate)) return;
    if (unique.includes(candidate)) return;
    unique.push(candidate);
  };

  pushIfValid(email);
  if (unique.length >= maxCount) return unique;

  const [localPart, domain] = `${email}`.split("@");
  if (!localPart || !domain) return unique;

  // Conservative ambiguity fallback for common "c/s" confusion in spoken names.
  if (localPart.includes("c")) {
    pushIfValid(`${localPart.replace("c", "s")}@${domain}`);
  } else if (localPart.includes("s")) {
    pushIfValid(`${localPart.replace("s", "c")}@${domain}`);
  }

  return unique.slice(0, maxCount);
}

function shouldLogInbound() {
  const v = process.env.LOG_CHECK_EMAIL;
  if (v === "false" || v === "0" || v === "no") return false;
  return true;
}

function getRequestRouteLabel(req) {
  const rawPath = req.path || (req.originalUrl && req.originalUrl.split("?")[0]);
  return String(rawPath || "unknown").replace(/^\//, "") || "unknown";
}

function logInboundRequest(req, body) {
  if (!shouldLogInbound()) return;
  const payload = {
    ts: req._checkEmailLogTs,
    route: getRequestRouteLabel(req),
    direction: "ElevenLabs→API",
    ip: req.ip || req.socket?.remoteAddress || "unknown",
    userAgent: req.headers["user-agent"] || "",
    contentType: req.headers["content-type"] || "",
    body,
  };
  if (!req.body || typeof req.body !== "object") {
    payload.bodyRawType = typeof req.body;
  }
  console.log("[webhook]", JSON.stringify(payload));
}

function sendResponse(res, payload) {
  if (shouldLogInbound()) {
    const req = res.req;
    console.log(
      "[webhook]",
      JSON.stringify({
        ts: (req && req._checkEmailLogTs) || new Date().toISOString(),
        route: getRequestRouteLabel(req),
        direction: "API→ElevenLabs",
        message: payload.message || "",
      })
    );
  }
  return res.json({
    message: payload.message || "",
  });
}

// ElevenLabs prompt format:
// The webhook returns one single pipe-separated message string.
// Format: FLOW=<flow>|<user-facing-text>|key1=value1|key2=value2
// Example: FLOW=VALID_EMAIL|Validated email test@example.com.|email=test@example.com|next=CALL_FETCH_ORDERS
function flowMessage(flow, text, meta = {}) {
  const metaParts = Object.entries(meta)
    .filter(([, value]) => value !== undefined && value !== null && `${value}`.length > 0)
    .map(([key, value]) => `${key}=${value}`);
  console.log(`FLOW=${flow}|${text}${metaParts.length ? `|${metaParts.join("|")}` : ""}`);
  return `FLOW=${flow}|${text}${metaParts.length ? `|${metaParts.join("|")}` : ""}`;
}

const ORDER_NUMBER_REGEX = /^[A-Za-z0-9_-]+$/;
const DATE_YYYY_MM_DD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateYyyyMmDd(value) {
  if (!DATE_YYYY_MM_DD_REGEX.test(value)) return false;
  const [year, month, day] = value.split("-").map((part) => Number.parseInt(part, 10));
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function pickEmailFromBody(body) {
  const rawEmailInput = body.email || "";
  const candidates = generateEmailCandidates(rawEmailInput);
  if (candidates.length === 0) {
    return {
      ok: false,
      response: {
        message: flowMessage(
          "INVALID_EMAIL",
          "Invalid email format. Please provide a valid email address.",
          { next: "ASK_EMAIL_AGAIN" }
        ),
      },
    };
  }

  if (candidates.length > 1) {
    const selectedOption = Number.parseInt(`${body.selectedOption || ""}`, 10);
    if (!Number.isInteger(selectedOption) || selectedOption < 1 || selectedOption > candidates.length) {
      const optionsText = candidates.map((email, index) => `option${index + 1}:${email}`).join(", ");
      return {
        ok: false,
        response: {
          message: flowMessage(
            "NEEDS_SELECTION",
            `I found multiple possible emails. Please select option 1 to ${candidates.length}. ${optionsText}`,
            { next: "SEND_SELECTED_OPTION" }
          ),
        },
      };
    }

    return {
      ok: true,
      email: candidates[selectedOption - 1],
      selectedOption,
    };
  }

  return {
    ok: true,
    email: candidates[0],
    selectedOption: null,
  };
}

// POST /validate-email
router.post("/validate-email", async (req, res) => {
  try {
    req._checkEmailLogTs = new Date().toISOString();
    const body = req.body && typeof req.body === "object" ? req.body : {};
    logInboundRequest(req, body);
    const picked = pickEmailFromBody(body);
    if (!picked.ok) return sendResponse(res, picked.response);
    return sendResponse(res, {
      message: flowMessage("VALID_EMAIL", `Validated email ${picked.email}.`, {
        email: picked.email,
        selectedOption: picked.selectedOption ?? undefined,
        next: "CALL_FETCH_ORDERS",
      }),
    });
  } catch (err) {
    console.error(err.message);
    return sendResponse(res, {
      message: flowMessage(
        "ERROR",
        "Error validating email." + err.message,
        { next: "RETRY_OR_TRANSFER" }
      ),
    });
  }
});

async function handleFetchOrders(req, res) {
  try {
    req._checkEmailLogTs = new Date().toISOString();
    const body = req.body && typeof req.body === "object" ? req.body : {};
    logInboundRequest(req, body);

    const picked = pickEmailFromBody(body);
    if (!picked.ok) return sendResponse(res, picked.response);

    const fallbackEmails = buildFallbackEmails(picked.email);
    const result = await checkEmailAndOrders(fallbackEmails);
    return sendResponse(res, {
      message: flowMessage("RESULT", result.message, {
        email: picked.email,
        selectedOption: picked.selectedOption ?? undefined,
        attempted: fallbackEmails.join(","),
        deprecatedRoute: req._deprecatedRoute ? "check-email" : undefined,
      }),
    });
  } catch (err) {
    console.error(err.message);
    return sendResponse(res, {
      message: flowMessage(
        "ERROR",
        "Error fetching orders." + err.message,
        { next: "RETRY_OR_TRANSFER" }
      ),
    });
  }
}

// POST /fetch-orders
router.post("/fetch-orders", handleFetchOrders);

// Backward compatibility for existing integrations
router.post("/check-email", (req, res) => {
  req._deprecatedRoute = true;
  return handleFetchOrders(req, res);
});
function getBillingName(order) {
  if (!order || typeof order !== "object") return "";

  const billing = order.billing;
  if (billing && typeof billing === "object") {
    const firstName = billing.first_name ? String(billing.first_name).trim() : "";
    const lastName = billing.last_name ? String(billing.last_name).trim() : "";
    const company = billing.company ? String(billing.company).trim() : "";
    const email = billing.email ? String(billing.email).trim() : "";

    const fullName = [firstName, lastName].filter(Boolean).join(" ");
    if (fullName) return fullName;
    if (company) return company;
    if (email) return email;
  }

  return "";
}

function getOrderTitle(order) {
  if (!order || typeof order !== "object") return "";

  if (Array.isArray(order.line_items) && order.line_items.length > 0) {
    const names = order.line_items
      .map(item => {
        if (!item?.name) return "";
        return String(item.name)
          .replace(/\|/g, "-")   // 🔥 replace pipe
          .replace(/\s+/g, " ")  // clean spaces
          .trim();
      })
      .filter(Boolean);

    if (names.length > 0) {
      return names.join(", ");
    }
  }

  return "";
}

// POST /fetch-order
router.post("/fetch-order", async (req, res) => {
  try {
    const body = req.body && typeof req.body === "object" ? req.body : {};

    const orderNumber = `${body.orderNumber || body.order_number || ""}`.trim();
    const date = `${body.date || ""}`.trim();

    if (!orderNumber && !date) {
      return res.json({
        message: flowMessage(
          "ASK_DATE",
          "Please provide a date (YYYY-MM-DD) to look up orders when no order number is available.",
          { next: "PROVIDE_DATE" }
        ),
      });
    }

    if (orderNumber && !ORDER_NUMBER_REGEX.test(orderNumber)) {
      return res.status(400).json({
        message: flowMessage(
          "INVALID_ORDER_NUMBER",
          "Invalid orderNumber. Use only letters, numbers, dash, or underscore.",
          { orderNumber }
        ),
      });
    }

    if (date && !isValidDateYyyyMmDd(date)) {
      return res.status(400).json({
        message: flowMessage(
          "INVALID_DATE",
          "Invalid date. Use a real calendar date in YYYY-MM-DD format.",
          { date }
        ),
      });
    }

    console.log("[fetch-order] using orderNumber=", orderNumber || "<none>", "date=", date || "<none>");

    const orders = await fetchOrdersByOrderNumberOrDate({ orderNumber, date });
console.log("orders", orders);
    // ---------------------------
    // ORDER LOOKUP BY NUMBER
    // ---------------------------
    if (orderNumber) {
      if (orders.length === 0) {
        return res.json({
          message: flowMessage("NO_ORDER", `No orders found for order number ${orderNumber}.`, {
            orderNumber,
          }),
        });
      }

      const order = orders[0];
      const created = order.date_created ? String(order.date_created).slice(0, 10) : "unknown";
      const billingName = getBillingName(order) || "unknown";

      const response = {
        message: flowMessage(
          "ORDER_FOUND",
          `Found ${orders.length} order(s) for ${orderNumber}. Order date: ${created}. Billing name: ${billingName}.`,
          {
            orderNumber,
            orderDate: created,
            billingName,
          }
        ),
      };

      // ✅ NON-BLOCKING HUBSPOT SYNC
      setImmediate(() => {
        if (orders.length > 0) {
         
          const email = order?.billing?.email;
        
          const enriched = {
            contact: {
              email: email,
              firstname: order?.billing?.first_name || billingName.split(" ")[0] || "",
              lastname: order?.billing?.last_name || billingName.split(" ").slice(1).join(" ") || "",
              phone: order?.billing?.phone || "",
              country: order?.billing?.country || ""
            },
            company: {},
            scoring: {},
            classification: {},
            outreach: {}
          };
        console.log("enriched", enriched);
          // 🔥 DO NOT await (important)
          writeToHubSpot(enriched, "elevenlabs_call")
            .catch(err => console.error("HubSpot sync error:", err.message));
        }
      });

      return res.json(response);
    }

    // ---------------------------
    // ORDER LOOKUP BY DATE
    // ---------------------------
    if (orders.length === 0) {
      return res.json({
        message: flowMessage(
          "NO_ORDER_DATE",
          `No orders found for date ${date}. Transferring to agent.`,
          {
            date,
            next: "TRANSFER",
            agentId: process.env.ELEVEN_AGENT_ID_1,
          }
        ),
      });
    }

    if (orders.length === 1) {
      const order = orders[0];
      const created = order.date_created ? String(order.date_created).slice(0, 10) : "unknown";
      const billingName = getBillingName(order) || "unknown";

      const response = {
        message: flowMessage(
          "ORDER_FOUND",
          `Found 1 order on ${date}. Order date: ${created}. Billing name: ${billingName}.`,
          {
            orderDate: created,
            billingName,
          }
        ),
      };

      // ✅ NON-BLOCKING HUBSPOT SYNC
      setImmediate(() => {
        if (!body.email) return;

        writeToHubSpot(
          {
            contact: {
              email: body.email,
              firstname: billingName.split(" ")[0] || "",
              lastname: billingName.split(" ").slice(1).join(" ") || "",
            },
            company: {},
            scoring: {},
            classification: {},
            outreach: {},
          },
          "elevenlabs_call"
        ).catch((err) => {
          console.error("HubSpot sync error:", err.message);
        });
      });

      return res.json(response);
    }

    // ---------------------------
    // MULTIPLE ORDERS
    // ---------------------------
    return res.json({
      message: flowMessage(
        "MULTIPLE_ORDERS",
        `Found ${orders.length} orders on ${date}. Order numbers: ${orders
          .map((order) => order.number || order.id || "unknown")
          .join(", ")}.`,
        { date }
      ),
    });

  } catch (err) {
    console.error(err.message);

    return res.status(500).json({
      message: flowMessage("ERROR", "Error fetching order.", {
        error: err.message,
      }),
    });
  }
});


module.exports = router;