const path = require("path");
const fs = require("fs");
require("dotenv").config({  path: "/home/u4-xdegmmso7snz/www/mariog133.sg-host.com/pageo.env"});

const axios = require("axios");
const minimist = require("minimist");
const { processLeadPipeline } = require("../claude/enrichment");
const { writeToHubSpot } = require("../hubspot/writer");
const { sendQuoteViaGraph } = require("../services/send-quote-pdf");
const { FIELD_MAP } = require("../data/field-map");
const {calculateLanguageAgentUpdates}=require('../scripts/update-contact-language-agent');
const { exit } = require("process");

const HS_BASE = "https://api.hubapi.com";
const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;
const CONTACT_PROPERTIES = Object.keys(FIELD_MAP.contact || {});
const COMPANY_PROPERTIES = Object.keys(FIELD_MAP.company || {});

const headers = { Authorization: `Bearer ${HUBSPOT_TOKEN}` };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// After a contact finishes, only wait long enough to keep HubSpot/API pacing.
// Email already burns wall-clock time, so we don't add a fixed 6s on top.
const DEFAULT_MIN_GAP_MS = Number(process.env.BACKFILL_MIN_GAP_MS || 2000);
const DEFAULT_EMAIL_TIMEOUT_MS = Number(
  process.env.BACKFILL_EMAIL_TIMEOUT_MS || 15 * 60 * 1000
);

const LOG_DIR = path.resolve(__dirname, "../logs");
const runStamp = new Date().toISOString().replace(/[:.]/g, "-");
const LOG_FILE = path.join(LOG_DIR, `backfill-${runStamp}.log`);

function ensureLogDir() {
  if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
}

function ts() {
  return new Date().toISOString();
}

function log(level, message, meta) {
  const line =
    meta === undefined
      ? `[${ts()}] [${level}] ${message}`
      : `[${ts()}] [${level}] ${message} ${typeof meta === "string" ? meta : JSON.stringify(meta)}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_FILE, line + "\n");
  } catch (_) {
    // never break the run because of logging
  }
}

 const info = (m, meta) => log("INFO", m, meta);
 const warn = (m, meta) => log("WARN", m, meta);
const error = (m, meta) => log("ERROR", m, meta);

function formatErr(err) {
  if (!err) return "unknown error";
  const hubspot = err.response?.data;
  return {
    message: err.message,
    code: err.code,
    stack: err.stack,
    hubspot: hubspot || undefined
  };
}

/**
 * Reject if `promise` does not settle within `ms`.
 * Does not cancel the underlying work, but unblocks the loop safely.
 */
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`));
    }, ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Default backfill queue: contacts that still need enrichment
 * (market_areas empty AND backfill_status empty).
 * Do not change this filter behavior.
 */
async function getAllContacts(limit = 10) {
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
                  propertyName: "market_areas_contatti",
                  operator: "NOT_HAS_PROPERTY"
                },
                // {
                //   propertyName: "hs_object_source_label",
                //   operator: "EQ",
                //   value: "INTEGRATION"
                // },
                {
                  propertyName: "backfill_status",
                  operator: "NOT_HAS_PROPERTY"
                }
            
              ]

      //         filters: [
                
      //   {
      //     propertyName: "backfill_status",
      //     operator: "EQ",
      //     value: "complete"
      //   },
       
      //    {
      //     propertyName: "first_email_sent",
      //      operator: "NOT_HAS_PROPERTY"
      //   },
      //    {
      //     propertyName: "country",
      //      operator: "NOT_HAS_PROPERTY"
      //   }
       
      // ]

              // filters: [
              //     {
              //       propertyName: "email",
              //       operator: "EQ",
              //       value: "birac@umich.edu"
              //     }
              //   ] 


      //          filters: [
      //   {
      //     propertyName: "backfill_status",
      //     operator: "EQ",
      //     value: "complete"
      //   },
      //   // {
      //   //   propertyName: "enrichment_score",
      //   //   operator: "GTE",
      //   //   value: "60"
      //   // },
      //   {
      //     propertyName: "jobtitle",
      //     operator: "NOT_HAS_PROPERTY"
      //   },
      //   {
      //     propertyName: "first_email_sent",
      //     operator: "EQ",
      //     value: "done"
      //   }
      // ]
            }
          ],
          sorts: [
            {
              propertyName: "createdate",
              direction: "DESCENDING"
            }
          ],
          properties: [
            ...new Set([
              ...CONTACT_PROPERTIES,
              "backfill_status",
              "first_email_sent",
              "hs_country_region_code"
            ])
          ],
          limit: Math.min(limit - all.length, 100),
          after
        },
        {
          headers: {
            ...headers,
            "Content-Type": "application/json"
          },
          timeout: 60000
        }
      );

      all.push(...(res.data.results || []));
      after = res.data.paging?.next?.after;
    } while (after && all.length < limit);

    return all.slice(0, limit);
  } catch (err) {
    error("Error fetching contacts", formatErr(err));
    return [];
  }
}

/**
 * Re-run queue: contacts already marked backfill_status=complete.
 * Optionally skip contacts that already have first_email_sent=yes.
 */
async function getCompleteContacts(limit = 10, { skipFirstMailSent = true } = {}) {
  const all = [];
  let after;



  try {
  

  const filterGroups = [
    {
      filters: [
        {
          propertyName: "backfill_status",
          operator: "EQ",
          value: "complete"
        },
        {
          propertyName: "enrichment_score",
          operator: "GTE",
          value: "60"
        }, 
         {
          propertyName: "first_email_sent",
          //operator: "NOT_HAS_PROPERTY"
             operator: "EQ",
           value: "no"
        },
        {
          propertyName: "lead_review_status",
          //operator: "NOT_HAS_PROPERTY"
             operator: "EQ",
           value: "PENDING_REVIEW"
        },
        
      ]
//'satheesh@sankar.com','dineshk@gail.co.in','sb@uceindia.com','srivatsa@rapido.bike'
// wagner.kramer@ngi.com.br mrocha@mpsc.mp.br daniela.soares@stella.com.br 
      // filters: [
      //             {
      //               propertyName: "email",
      //               operator: "EQ",
      //               value: "bganong@ganong.com"
      //             }
      //           ] 
    } 
  ]; 

    do { 
      const res = await axios.post(
        `${HS_BASE}/crm/v3/objects/contacts/search`,
        {
          filterGroups,
          sorts: [
            {
              propertyName: "createdate",
              direction: "DESCENDING"
            }
          ],
          properties: [
            ...new Set([
              ...CONTACT_PROPERTIES,
              "backfill_status",
              "first_email_sent",
              "hs_country_region_code"
            ])
          ],
          limit: Math.min(limit - all.length, 100),
          after
        },
        {
          headers: {
            ...headers,
            "Content-Type": "application/json"
          },
          timeout: 60000
        }
      );

      all.push(...(res.data.results || []));
      after = res.data.paging?.next?.after;
    } while (after && all.length < limit);

    return all.slice(0, limit);
  } catch (err) {
    error("Error fetching complete contacts", formatErr(err));
    return [];
  }
}

async function getCompanyContext(contactId) {
  try {
    const assoc = await axios.get(
      `${HS_BASE}/crm/v3/objects/contacts/${contactId}/associations/companies`,
      { headers, timeout: 30000 }
    );
    if (!assoc.data.results?.length) return {};
    const cid = assoc.data.results[0].id;
    const comp = await axios.get(
      `${HS_BASE}/crm/v3/objects/companies/${cid}`,
      {
        params: { properties: COMPANY_PROPERTIES.join(",") },
        headers,
        timeout: 30000
      }
    );
    return comp.data.properties;
  } catch (err) {
    warn(`Company context missing for contact ${contactId}`, formatErr(err));
    return {};
  }
}

function isFirstMailAlreadySent(contactOrProps) {
  const props = contactOrProps?.properties || contactOrProps || {};
  const value = String(props.first_email_sent || "")
    .trim()
    .toLowerCase();
  return value === "done" || value === "yes";
}

async function markFirstMailSent(contactId) {
  if (!contactId) return;
  await axios.patch(
    `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
    { properties: { first_email_sent: "done" } },
    {
      headers: {
        ...headers,
        "Content-Type": "application/json"
      },
      timeout: 30000
    }
  );
}

async function markFirstMailNotSent(contactId) {
  if (!contactId) return;
  await axios.patch(
    `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
    { properties: { first_email_sent: "no" } },
    {
      headers: {
        ...headers,
        "Content-Type": "application/json"
      },
      timeout: 30000
    }
  );
}

function isEligibleForFirstEmail(enriched) {
  return (
    Number(enriched?.contact?.enrichment_score) >= 60 &&
    !!enriched?.contact?.email_agente_assegnato_contatti &&
    !!enriched?.contact?.hs_language &&
    !!enriched?.contact?.email
  );
}

async function sendFirstEmail(enriched, emailTimeoutMs) {
  const email = enriched.contact.email;
  if (!isEligibleForFirstEmail(enriched)) {
    return {
      sent: false,
      reason: "eligibility",
      detail: {
        score: enriched?.contact?.enrichment_score,
        agent: enriched?.contact?.email_agente_assegnato_contatti || null,
        language: enriched?.contact?.hs_language || null
      }
    };
  }

  info(`EMAIL_START ${email}`, {
    timeoutMs: emailTimeoutMs,
    agent: enriched.contact.email_agente_assegnato_contatti
  });
  const started = Date.now();

  const result = await withTimeout(
    sendQuoteViaGraph({
      email,
      templateName: "first_outreach",
      sender: enriched.contact.email_agente_assegnato_contatti
    }),
    emailTimeoutMs,
    `first email for ${email}`
  );

  console.log(result);
  if (!result?.sent) {
    throw new Error("First email draft was created but the message was not sent");
  }

  info(`EMAIL_DONE ${email}`, { ms: Date.now() - started });
  return { sent: true, result, ms: Date.now() - started };
}

async function processOneContact(contact, index, total, opts) {
  const {
    isCompleteRerun,
    emailTimeoutMs
  } = opts;

  const email = contact.properties?.email || contact.id;
  const label = `[${index + 1}/${total}] ${email}`;
  const started = Date.now();
  const stages = {};
//return null;

  info(`${label} CONTACT_START`);

  let stageStart = Date.now();
  const companyCtx = await getCompanyContext(contact.id);
  stages.companyMs = Date.now() - stageStart;
  info(`${label} COMPANY_OK`, { ms: stages.companyMs });

  const rawData = {
    source: "backfill",
    contact: contact.properties,
    company: companyCtx
  };
  //uncomment below code if mode =empty
  let enriched={};
if(!isCompleteRerun){
 stageStart = Date.now();
  info(`${label} ENRICH_SKIPPED`);
  enriched= await processLeadPipeline(rawData, contact);
  stages.enrichMs = Date.now() - stageStart;
  info(`${label} ENRICH_SKIPPED`, {
    ms: stages.enrichMs,
    score: enriched?.contact?.enrichment_score,
    agent: enriched?.contact?.email_agente_assegnato_contatti || null,
    language: enriched?.contact?.hs_language || null
  });
}
else{
    
  enriched=rawData; // commented above to skip when enrichment using claude
  /*  comment when new record enriched  */
  //console.log(enriched);
  const country_lang_update = await calculateLanguageAgentUpdates(enriched.contact);
  
  if (
    country_lang_update?.agent ||
    country_lang_update?.effectiveLanguage
  ) {
    enriched.contact.email_agente_assegnato_contatti = country_lang_update.agent;
    enriched.contact.hs_language = country_lang_update.effectiveLanguage;
   //  console.log(country_lang_update);
 // console.log(country_lang_update.hs_language + "Language"); 
  }


}
//  console.log(enriched)
//  console.log('----?');

 
// console.log(enriched);
// return;
 

  stageStart = Date.now();
  info(`${label} HUBSPOT_WRITE_START`);
  await writeToHubSpot(enriched, "backfill", contact.id, {
    forceAgentUpdate: isCompleteRerun
  });
  stages.hubspotMs = Date.now() - stageStart;
  info(`${label} HUBSPOT_WRITE_DONE`, { ms: stages.hubspotMs });

  let emailResult = { sent: false, reason: "not_attempted" };

  // Never send first mail if HubSpot already has first_email_sent=yes
   if (isFirstMailAlreadySent(contact) || isFirstMailAlreadySent(enriched?.contact)) {
    emailResult = {
      sent: false,
      reason: "already_sent",
      detail: {
        first_email_sent:
          contact.properties?.first_email_sent ||
          enriched?.contact?.first_email_sent
      }
    };
    info(`${label} EMAIL_SKIPPED_ALREADY_SENT`, emailResult);
 //} else if (isEligibleForFirstEmail(enriched) && contact.properties?.lead_review_status == 'APPROVED') {
} else if (isEligibleForFirstEmail(enriched) ) {
    stageStart = Date.now();
    try { 
      emailResult = await sendFirstEmail(enriched, emailTimeoutMs);
      stages.emailMs = Date.now() - stageStart;

      if (emailResult.sent) {
        stageStart = Date.now();
        await markFirstMailSent(contact.id);
        stages.markSentMs = Date.now() - stageStart;
        info(`${label} first_email_sent_FLAGGED`, {
          ms: stages.markSentMs,
          field: "first_email_sent",
          value: "done"
        });
      } else {
        stageStart = Date.now();
        await markFirstMailNotSent(contact.id);
       
        warn(`${label} EMAIL_SKIPPED`, emailResult);
      }
    } catch (mailErr) {
      stages.emailMs = Date.now() - stageStart;
      await markFirstMailNotSent(contact.id);
      error(`${label} EMAIL_FAILED`, formatErr(mailErr));
      emailResult = {
        sent: false,
        reason: "error",
        error: mailErr.message
      };
      // Enrichment already saved — continue to next contact.
    }
  } else {
    emailResult = {
      sent: false,
      reason: "eligibility",
      detail: {
        score: enriched?.contact?.enrichment_score,
        agent: enriched?.contact?.email_agente_assegnato_contatti || null,
        language: enriched?.contact?.hs_language || null
      }
    };
    await markFirstMailNotSent(contact.id);
    warn(`${label} EMAIL_SKIPPED`, emailResult);
  }

  const totalMs = Date.now() - started;
  //info(`${label} CONTACT_DONE`, { totalMs, stages, email: emailResult });
  info(`${label} CONTACT_DONE`, { totalMs, stages});

  return {
    ok: true,
    emailed: !!emailResult.sent,
    emailResult,
    totalMs
  };
}

async function runBackfill({
  mode = "empty",
  limit = 10,
  skipFirstMailSent = true,
  minGapMs = DEFAULT_MIN_GAP_MS,
  emailTimeoutMs = DEFAULT_EMAIL_TIMEOUT_MS
} = {}) {
  ensureLogDir();
  let activeMode = mode;
  let isCompleteRerun = activeMode === "complete";

  info("RUN_START", {
    mode: activeMode,
    limit,
    skipFirstMailSent,
    minGapMs,
    emailTimeoutMs,
    logFile: LOG_FILE
  });

  let contacts = [];
  if (isCompleteRerun) {
    contacts = await getCompleteContacts(limit, { skipFirstMailSent });
    info(`Complete-mode queue: ${contacts.length} contacts`);
    // if (!contacts.length) {
    //   warn("No complete records found — falling back to empty backfill_status queue");
    //   activeMode = "empty";
    //   isCompleteRerun = false;
    //   contacts = await getAllContacts(limit);
    // }
  } else {
    contacts = await getAllContacts(limit);
  }

  info(`Found ${contacts.length} contacts`, { mode: activeMode });

  let ok = 0;
  let failed = 0;
  let emailed = 0;
  let currentContact = null;

  const onFatal = (kind, err) => {
    error(`PROCESS_${kind}`, {
      currentContact,
      ...formatErr(err)
    });
  };
  process.on("unhandledRejection", (err) => onFatal("UNHANDLED_REJECTION", err));
  process.on("uncaughtException", (err) => onFatal("UNCAUGHT_EXCEPTION", err));
  process.on("SIGINT", () => {
    error("SIGINT received — stopping after current contact finishes", {
      currentContact
    });
  });

  // console.log(contacts);
  // return;
  for (let i = 0; i < contacts.length; i++) {
    const contact = contacts[i];
    currentContact = {
      id: contact.id,
      email: contact.properties?.email || null,
      index: i + 1,
      total: contacts.length
    };
//console.log('single Contact...');
//console.log(contact) ;
    const contactStarted = Date.now();
    try {
      const result = await processOneContact(contact, i, contacts.length, {
        isCompleteRerun,
        emailTimeoutMs
      });
      ok++;
      if (result.emailed) emailed++;
    } catch (err) {
      failed++;
      error(
        `[${i + 1}/${contacts.length}] CONTACT_FAILED ${contact.properties?.email || contact.id}`,
        formatErr(err)
      );
    }

    // Adaptive pacing: only wait the leftover gap after work finished.
    // Long email sends already provide enough spacing — no extra fixed 6s.
    const elapsed = Date.now() - contactStarted;
    const waitMs = Math.max(0, minGapMs - elapsed);
    if (waitMs > 0 && i < contacts.length - 1) {
      info(`RATE_LIMIT_WAIT ${waitMs}ms before next contact`);
      await sleep(waitMs);
    } else if (i < contacts.length - 1) {
      info(`RATE_LIMIT_SKIP (elapsed ${elapsed}ms >= gap ${minGapMs}ms)`);
    }
  }

  const summary = {
    requestedMode: mode,
    mode: activeMode,
    ok,
    failed,
    emailed,
    total: contacts.length,
    logFile: LOG_FILE
  };
  info("RUN_COMPLETE", summary);
  console.log(
    `\nBackfill complete (${activeMode}). OK: ${ok} | Failed: ${failed} | Emailed: ${emailed}`
  );
  console.log(`Log file: ${LOG_FILE}`);
  return summary;
}

function printUsage() {
  console.log(`
Usage:
  # Default — empty backfill_status + missing market_areas (unchanged)
  node pageo/scripts/backfills.js
  node pageo/scripts/backfills.js --mode=empty --limit=10

  # Re-run Apollo+Claude for backfill_status=complete.
  # If none found, automatically enrich new records (empty backfill_status).
  # First mail is sent only when first_email_sent is not yes.
  node pageo/scripts/backfills.js --mode=complete --limit=10

  # Also fetch contacts that already have first_email_sent=yes
  # (mail still will NOT be sent again — guarded in code)
  node pageo/scripts/backfills.js --mode=complete --limit=10 --include-sent

  # Tune pacing / email timeout
  node pageo/scripts/backfills.js --mode=complete --limit=10 --min-gap-ms=2000 --email-timeout-ms=900000

Logs:
  pageo/logs/backfill-<timestamp>.log
`);
}

if (require.main === module) {
  const argv = minimist(process.argv.slice(2), {
    boolean: ["help", "include-sent"],
    default: {
      mode: "empty",
      limit: 10,
      "min-gap-ms": DEFAULT_MIN_GAP_MS,
      "email-timeout-ms": DEFAULT_EMAIL_TIMEOUT_MS
    }
  });

  if (argv.help || argv.h) {
    printUsage();
    process.exit(0);
  }

  const mode = String(argv.mode || "empty").toLowerCase();
  if (!["empty", "complete"].includes(mode)) {
    console.error(`Unknown mode: ${mode}`);
    printUsage();
    process.exit(1);
  }

  runBackfill({
    mode,
    limit: Number(argv.limit) || 10,
    skipFirstMailSent: !argv["include-sent"],
    minGapMs: Number(argv["min-gap-ms"]) || DEFAULT_MIN_GAP_MS,
    emailTimeoutMs: Number(argv["email-timeout-ms"]) || DEFAULT_EMAIL_TIMEOUT_MS
  }).then(() => {
    process.exit(0);
  }).catch((err) => {
    error("RUN_CRASHED", formatErr(err));
    process.exit(1);
  });
}

module.exports = { runBackfill, getAllContacts, getCompleteContacts };
