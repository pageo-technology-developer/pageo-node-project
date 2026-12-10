const axios = require("axios");

const BASE_URL = process.env.WORDPRESS_BASE_URL;
const CK = process.env.WORDPRESS_CK;
const CS = process.env.WORDPRESS_CS;

/**
 * List orders via REST and keep only those whose billing email matches exactly.
 * Uses GET /orders (search narrows results; we still filter for accuracy).
 */
function getBillingEmail(order) {
  if (!order || typeof order !== "object") return "";
  const billing = order.billing;
  if (!billing || typeof billing !== "object") return "";
  const raw = billing.email;
  return raw ? String(raw).toLowerCase().trim() : "";
}

async function fetchOrdersByEmail(email) {
  const orderRes = await axios.get(`${BASE_URL}/orders`, {
    params: {
      billing_email: email,
      consumer_key: CK,
      consumer_secret: CS,
      per_page: 100,
    },
  });

  const list = Array.isArray(orderRes.data) ? orderRes.data : [];
  const normalized = email.toLowerCase().trim();
  return list.filter((order) => getBillingEmail(order) === normalized);
}

async function checkEmailAndOrders(emailOrEmails) {
  const emails = Array.isArray(emailOrEmails) ? emailOrEmails : [emailOrEmails];
  const uniqueEmails = emails.filter(Boolean).filter((email, index, list) => list.indexOf(email) === index);

  if (uniqueEmails.length === 0) {
    return { message: "Please provide an email." };
  }

  for (const email of uniqueEmails) {
    const orders = await fetchOrdersByEmail(email);
   // console.log("orders", orders);
    if (orders.length > 0) {
      let summary = `Found ${orders.length} orders. `;
      orders.slice(0, 2).forEach((order, i) => {
        const total = order && order.total != null ? order.total : "unknown";
        const status = order && order.status != null ? order.status : "unknown";
        summary += `Order ${i + 1}: total ${total} rupees, status ${status}. `;
      });

      return { message: summary };
    }
  }

  return { message: `No orders found for email ${uniqueEmails[0]}.` };
}

function normalizeOrderNumber(value) {
  if (value === undefined || value === null) return "";
  return String(value).trim();
}

function normalizeDateInput(value) {
  if (!value) return "";
  return String(value).trim();
}

async function fetchOrdersByOrderNumberOrDate({ orderNumber, date }) {
  const normalizedOrderNumber = normalizeOrderNumber(orderNumber);
  const normalizedDate = normalizeDateInput(date);
  const requestParams = {
    consumer_key: CK,
    consumer_secret: CS,
    per_page: 100,
  };

  if (normalizedDate) {
    const dayStart = new Date(`${normalizedDate}T00:00:00.000Z`);
    const dayEnd = new Date(`${normalizedDate}T23:59:59.999Z`);
    if (Number.isNaN(dayStart.getTime()) || Number.isNaN(dayEnd.getTime())) {
      throw new Error("Invalid date format. Use YYYY-MM-DD.");
    }
    requestParams.after = dayStart.toISOString();
    requestParams.before = dayEnd.toISOString();
  } else if (normalizedOrderNumber) {
    requestParams.search = normalizedOrderNumber;
  } else {
    throw new Error("Either orderNumber or date must be provided.");
  }

  const orderRes = await axios.get(`${BASE_URL}/orders`, {
    params: requestParams,
  });

  const list = Array.isArray(orderRes.data) ? orderRes.data : [];
  return list.filter((order) => {
    const orderId = order && order.id != null ? String(order.id).trim() : "";
    const orderNo = order && order.number != null ? String(order.number).trim() : "";
    const createdDate = order && order.date_created ? String(order.date_created).slice(0, 10) : "";

    if (normalizedOrderNumber) {
      return orderNo === normalizedOrderNumber || orderId === normalizedOrderNumber;
    } else if (normalizedDate) {
      return createdDate === normalizedDate;
    }
    return false;
  });
}

module.exports = {
  checkEmailAndOrders,
  fetchOrdersByOrderNumberOrDate,
};
