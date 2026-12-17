const path = require("path");
const minimist = require("minimist");
equire("dotenv").config({  path: "/home/u4-xdegmmso7snz/www/mariog133.sg-host.com/pageo.env"});

const {
  refreshProductCatalog,
  catalogNeedsRefresh,
  readCatalogFromDisk,
  filterActiveProducts,
  CATALOG_PATH
} = require("../services/product-catalog.service");

function printUsage() {
  console.log(`
Usage:
  node pageo/scripts/sync-woo-catalog.js
  node pageo/scripts/sync-woo-catalog.js --force
  node pageo/scripts/sync-woo-catalog.js --if-stale

Options:
  --force      Always fetch from WooCommerce and rewrite the cache (default)
  --if-stale   Only refresh when the cache is older than 24h
  --help       Show this help

Writes:
  ${CATALOG_PATH}

Cron example (daily at 06:00):
  0 6 * * * cd /root/twilio && node pageo/scripts/sync-woo-catalog.js --force >> pageo/logs/woo-catalog-sync.log 2>&1
`);
}

async function main() {
  const argv = minimist(process.argv.slice(2), {
    boolean: ["help", "force", "if-stale"],
    alias: { h: "help", f: "force" },
    default: { force: true }
  });

  if (argv.help) {
    printUsage();
    process.exit(0);
  }

  const force = argv["if-stale"] ? false : Boolean(argv.force);

  if (!force && !catalogNeedsRefresh()) {
    const existing = readCatalogFromDisk();
    const active = filterActiveProducts(existing);
    console.log(
      JSON.stringify(
        {
          refreshed: false,
          reason: "cache_fresh",
          total: existing.length,
          active: active.length,
          path: CATALOG_PATH
        },
        null,
        2
      )
    );
    return;
  }

  console.log("[sync-woo-catalog] fetching WooCommerce products...");
  const result = await refreshProductCatalog({ force: true });
  console.log("[sync-woo-catalog] done:", result);
}

if (require.main === module) {
  main().catch((err) => {
    console.error("[sync-woo-catalog] failed:", err.message || err);
    process.exit(1);
  });
}

module.exports = { main };
