const fs = require("fs");
const moment = require("moment-timezone");

// FULL official IANA timezone list (~597)
const zones = moment.tz.names();

const output = zones.map(tz => {
  const now = moment.tz(tz);
  const offset = now.format("Z");

  return {
    value: tz,
    label: `(UTC${offset}) ${tz}`
  };
});

// sort by region for UI friendliness
output.sort((a, b) => a.value.localeCompare(b.value));

fs.writeFileSync(
  "timezones.full.json",
  JSON.stringify(output, null, 2)
);

console.log("✅ Total timezones generated:", output.length);