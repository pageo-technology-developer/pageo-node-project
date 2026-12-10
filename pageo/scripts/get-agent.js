const minimist = require("minimist");
const {
  resolveCountryCode
} = require("../data/agent-by-language");
getAgentByCountryCode,

function printUsage() {
  console.log(`
Usage:
  node pageo/scripts/get-agent.js --country=Germany
  node pageo/scripts/get-agent.js --country=DE
  node pageo/scripts/get-agent.js Germany
  node pageo/scripts/get-agent.js DE
`);
}

function main() {
  const argv = minimist(process.argv.slice(2), {
    boolean: ["help"],
    string: ["country"],
    alias: { c: "country", h: "help" }
  });

  if (argv.help) {
    printUsage();
    process.exit(0);
  }

  const country = argv.country || argv._.join(" ").trim();
  if (!country) {
    console.error("Country is required.");
    printUsage();
    process.exit(1);
  }

  const code = resolveCountryCode(country);
  const agent = getAgentByCountryCode(country);

  console.log(`Country: ${country}${code ? ` (${code})` : ""}`);
  console.log(`Agent: ${agent}`);
}

if (require.main === module) {
  main();
}

module.exports = { main };
