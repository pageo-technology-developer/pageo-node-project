const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
const axios = require('axios');
const {sendQuoteViaGraph}= require('../services/send-quote-pdf');
const { FIELD_MAP } = require('../data/field-map');

const HS_BASE = 'https://api.hubapi.com';
const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;
const CONTACT_PROPERTIES = Object.keys(FIELD_MAP.contact || {});


const headers = { Authorization: `Bearer ${HUBSPOT_TOKEN}` };
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function getCompletedContacts(limit = 10) {
  const all = [];
  let after;

  try {
    do {
      const res = await axios.post(
        `${HS_BASE}/crm/v3/objects/contacts/search`,
        {
          filterGroups: [
            {
              filters: [
                {
                  propertyName: "backfill_status",
                  operator: "EQ",
                  value: "complete"
                }
              ]
            }
          ],
          // ✅ MUST be outside filterGroups
          sorts: [
            {
              propertyName: "createdate",
              direction: "DESCENDING"
            } 
          ],
          properties: CONTACT_PROPERTIES,
          limit: Math.min(limit - all.length, 100),
          after
        },
        {
          headers: { 
            ...headers,
            "Content-Type": "application/json"
          }
        }
      );

      all.push(...(res.data.results || []));

      after = res.data.paging?.next?.after;

    } while (after && all.length < limit);

    return all.slice(0, limit);

  } catch (err) {
    console.error(
      "Error fetching contacts:",
      err.response?.data || err.message
    );
    return [];
  }
}

async function createDraftsForCompletedContacts(limit = 10) {
  const contacts = await getCompletedContacts(limit);
  
  console.log(`Found ${contacts.length} completed contacts. Generating drafts...`);

  let ok = 0, failed = 0;

  for (const contact of contacts) {
    try {
      const email = contact.properties.email;
      console.log(email);
      if (!email) {
        throw new Error(`Contact ${contact.id} has no email`);
      }

      await sendQuoteViaGraph({
        email,
        sender: contact.properties.email_agente_assegnato_contatti,
        language: contact.properties.hs_language
      });
      ok++;

      process.stdout.write(`\r[${ok + failed}/${contacts.length}] OK: ${ok} | Failed: ${failed}`);
    } catch (err) {
      failed++;
      console.error(`\nFailed: ${contact.properties.email}`);
      console.error(err.stack);
    }
    // Rate limiting: HubSpot Free = 100 req/10s API limit, Claude = billed per call
    // 6 seconds between contacts = 10/min = safe for both
    await sleep(6000);
  }

  console.log(`\n\nDraft generation complete. OK: ${ok} | Failed: ${failed}`);
}

createDraftsForCompletedContacts().catch(console.error);
