// /pageo/services/process-contact.js

const { enrichContact } = require('../claude/enrichment');
const { writeToHubSpot } = require('../hubspot/writer');

async function processContact(rawData, source = 'manual') {
  // Step 1: Enrich using Claude
  const enriched = await enrichContact({
    source,
    contact: rawData,
    company: rawData.company || {}
  });
  
  // Step 2: Write to HubSpot
  const contactId = await writeToHubSpot(enriched, source);

  return contactId;
}

module.exports = { processContact };