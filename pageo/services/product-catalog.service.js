const fs = require("fs");
const path = require("path");
const axios = require("axios");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });

const CATALOG_PATH = path.join(__dirname, "../data/woo-product-catalog.json");
const REVALIDATE_MS = 24 * 60 * 60 * 1000;
const EXCLUDED_TYPES = new Set(["discontinued"]);

const baseUrl = process.env.WORDPRESS_BASE_URL;
const consumerKey = process.env.WORDPRESS_CK;
const consumerSecret = process.env.WORDPRESS_CS;

let catalogListeners = [];
let scheduled = false;

function onCatalogUpdated(listener) {
  if (typeof listener === "function") {
    catalogListeners.push(listener);
  }
}

function notifyCatalogUpdated(products) {
  for (const listener of catalogListeners) {
    try {
      listener(products);
    } catch (err) {
      console.warn("[product-catalog] listener failed:", err.message);
    }
  }
}

function isExcludedProduct(product = {}) {
  const productType = String(product.type || "").toLowerCase().trim();
  const stockStatus = String(product.stock_status || "").toLowerCase().trim();
  const slug = String(product.slug || "").toLowerCase().trim();

  if (EXCLUDED_TYPES.has(productType) || EXCLUDED_TYPES.has(stockStatus)) {
    return true;
  }

  // Explicit test / blocked SKUs
  // if (slug === "too-complicated" || slug.includes("too-complicated")) {
  //   return true;
  // }

  return false;
}

function filterActiveProducts(products = []) {
  return (Array.isArray(products) ? products : []).filter(
    (product) => !isExcludedProduct(product)
  );
}

function catalogNeedsRefresh(filePath = CATALOG_PATH) {
  try {
    const stats = fs.statSync(filePath);
    return Date.now() - stats.mtimeMs > REVALIDATE_MS;
  } catch (_) {
    return true;
  }
}

function readCatalogFromDisk() {
  if (!fs.existsSync(CATALOG_PATH)) {
    return [];
  }

  try {
    const raw = fs.readFileSync(CATALOG_PATH, "utf8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    console.warn("[product-catalog] unable to read catalog:", err.message);
    return [];
  }
}

function writeCatalogToDisk(products) {
  fs.mkdirSync(path.dirname(CATALOG_PATH), { recursive: true });
  fs.writeFileSync(CATALOG_PATH, JSON.stringify(products, null, 2), "utf8");
}

async function fetchAllWooProducts() {
  if (!baseUrl || !consumerKey || !consumerSecret) {
    throw new Error(
      "WooCommerce catalog sync requires WORDPRESS_BASE_URL, WORDPRESS_CK, WORDPRESS_CS"
    );
  }

  const products = [];
  let page = 1;

  while (true) {
    const response = await axios.get(`${baseUrl.replace(/\/$/, "")}/products`, {
      timeout: 30000,
      params: {
        consumer_key: consumerKey,
        consumer_secret: consumerSecret,
        per_page: 100,
        page,
       // status: "publish"
      }
    });

    const pageProducts = Array.isArray(response.data) ? response.data : [];
    if (!pageProducts.length) break;

    products.push(...pageProducts);
    if (pageProducts.length < 100) break;
    page += 1;
  }

  return products;
}

/**
 * Refresh woo-product-catalog.json from WooCommerce.
 * Intended for daily cron / manual runs.
 */
async function refreshProductCatalog({ force = true } = {}) {
  if (!force && !catalogNeedsRefresh()) {
    const existing = readCatalogFromDisk();
    return {
      refreshed: false,
      total: existing.length,
      active: filterActiveProducts(existing).length,
      path: CATALOG_PATH
    };
  }

  const products = await fetchAllWooProducts();
  writeCatalogToDisk(products);
  notifyCatalogUpdated(products);

  const active = filterActiveProducts(products);
  return {
    refreshed: true,
    total: products.length,
    active: active.length,
    excluded: products.length - active.length,
    path: CATALOG_PATH
  };
}

async function loadProductCatalog({ forceRefresh = false } = {}) {
  if (forceRefresh || catalogNeedsRefresh()) {
    try {
      await refreshProductCatalog({ force: true });
    } catch (err) {
      console.warn(
        "[product-catalog] refresh failed, falling back to disk cache:",
        err.message
      );
    }
  }

  return readCatalogFromDisk();
}

function getMsUntilHour(hour = 6, minute = 0) {
  const now = new Date();
  const next = new Date(now);
  next.setHours(hour, minute, 0, 0);
  if (next <= now) {
    next.setDate(next.getDate() + 1);
  }
  return next.getTime() - now.getTime();
}

/**
 * Schedule a daily catalog refresh (default 06:00 local time).
 * Safe to call once from the long-running server.
 */
function scheduleDailyCatalogRefresh({ hour = 6, minute = 0 } = {}) {
  refreshProductCatalog({ force: true })
  if (scheduled) return;
  scheduled = true;

  const refresh = () => {
    refreshProductCatalog({ force: true })
      .then((result) => {
        console.log("[product-catalog] daily refresh complete:", result);
      })
      .catch((err) => {
        console.warn("[product-catalog] daily refresh failed:", err.message);
      });
  };

  const initialDelay = getMsUntilHour(hour, minute);
  setTimeout(() => {
    refresh();
    setInterval(refresh, REVALIDATE_MS);
  }, initialDelay);

  console.log(
    `[product-catalog] next refresh in ${Math.round(initialDelay / 60000)} min`
  );
}

module.exports = {
  CATALOG_PATH,
  REVALIDATE_MS,
  isExcludedProduct,
  filterActiveProducts,
  catalogNeedsRefresh,
  readCatalogFromDisk,
  refreshProductCatalog,
  loadProductCatalog,
  scheduleDailyCatalogRefresh,
  onCatalogUpdated
};
