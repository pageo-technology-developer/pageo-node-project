const path = require('path');
const {
  getAgentByCountryCode,
  getAgentByLanguage
} = require('../data/agent-by-language');
const COUNTRY_CODES = require('../data/countryCodes.json');

const COUNTRY_CODE_BY_NAME = Object.keys(COUNTRY_CODES).reduce((result, countryName) => {
  result[countryName.toLowerCase()] = COUNTRY_CODES[countryName].toUpperCase();
  return result;
}, {});
const VALID_COUNTRY_CODES = new Set(Object.keys(COUNTRY_CODES).map(countryName =>
  COUNTRY_CODES[countryName].toUpperCase()
));

const HS_BASE = 'https://api.hubapi.com';
const DEFAULT_AGENT = 'Alistair Vance - alistair.vance@pageotech.com';
const CONTACT_PROPERTIES = [
  'email',
  'country',
  'hs_country_region_code',
  'hs_language',
  'email_agente_assegnato_contatti'
];

// The first item is the preferred language for countries with multiple languages.
const COUNTRY_LANGUAGE_FALLBACK = {
  AT: ['de-at'], BE: ['nl-be', 'fr-be'], BG: ['bg-bg'], CH: ['de-ch', 'fr-ch', 'it-ch'],
  CZ: ['cs-cz'], DE: ['de-de'], DK: ['da-dk'], EE: ['et-ee'], ES: ['es-es'],
  FI: ['fi-fi', 'sv-fi'], FR: ['fr-fr'], GB: ['en-gb'], GR: ['el-gr'], HR: ['hr-hr'],
  HU: ['hu-hu'], IE: ['en-ie', 'ga-ie'], IS: ['is-is'], IT: ['it-it'], LI: ['de-li'],
  LT: ['lt-lt'], LU: ['fr-lu', 'de-lu'], LV: ['lv-lv'], MK: ['mk-mk'],
  MT: ['en-mt', 'mt-mt'], NL: ['nl-nl'], NO: ['no-no'], PL: ['pl-pl'], PT: ['pt-pt'],
  RO: ['ro-ro'], RS: ['sr-rs'], SE: ['sv-se'], SI: ['sl-si'], SK: ['sk-sk'],
  UA: ['uk-ua'], BY: ['be-by'], CA: ['en-ca', 'fr-ca'], US: ['en-us', 'es-us'],
  MX: ['es-mx'], AR: ['es-ar'], BO: ['es-bo'], BR: ['pt-br'], CL: ['es-cl'],
  CO: ['es-co'], CR: ['es-cr'], CU: ['es-cu'], DO: ['es-do'], EC: ['es-ec'],
  GT: ['es-gt'], HN: ['es-hn'], NI: ['es-ni'], PA: ['es-pa'], PE: ['es-pe'],
  PR: ['es-pr'], PY: ['es-py'], SV: ['es-sv'], UY: ['es-uy'], VE: ['es-ve'],
  CN: ['zh-cn'], HK: ['zh-hk', 'en-hk'], MO: ['zh-mo'], TW: ['zh-tw'],
  SG: ['en-sg', 'zh-sg'], MY: ['ms-my', 'en-my'], BN: ['ms-bn'],
  IN: ['en-in', 'hi-in'], JP: ['ja-jp'], KR: ['ko-kr'], TH: ['th-th'], VN: ['vi-vn'],
  MM: ['my-mm'], ID: ['id-id'], IL: ['he-il'], AE: ['ar-ae'], BH: ['ar-bh'],
  EG: ['ar-eg'], IQ: ['ar-iq'], JO: ['ar-jo'], KW: ['ar-kw'], LB: ['ar-lb'],
  LY: ['ar-ly'], MA: ['ar-ma'], OM: ['ar-om'], QA: ['ar-qa'], SA: ['ar-sa'],
  SD: ['ar-sd'], SY: ['ar-sy'], TN: ['ar-tn'], YE: ['ar-ye'], AU: ['en-au'],
  NZ: ['en-nz'], ZA: ['en-za'], ZW: ['en-zw']
};

// Exact locale overrides that the shared helper currently reduces to the base language.
const AGENT_BY_EXACT_LANGUAGE = {
  'en-us': 'Harper Davis - harper.davis@pageotech.com',
  'en-gb': 'Harper Davis - harper.davis@pageotech.com',
  'pt-br': 'Thais Santos - thais.santos@pageotech.com'
};
const AGENT_LANGUAGE_PREFIXES = new Set([
  'it', 'de', 'fr', 'es', 'nl', 'pl', 'pt', 'sv', 'ro', 'th', 'ms', 'da', 'fi', 'no', 'en'
]);

function clean(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function isEnglish(language) {
  const value = clean(language).toLowerCase().replace('_', '-');
  return value === 'english' || value === 'inglese' || value === 'en' || value.startsWith('en-');
}

function getCountryCode(properties) {
 
  const regionValue = clean(properties.hs_country_region_code);
  const countryValue = clean(properties.country);
console.log(regionValue+"  "+countryValue);
  for (const value of [regionValue, countryValue]) {
    if (!value) continue;

    const normalizedCode = value.toUpperCase();
    if (VALID_COUNTRY_CODES.has(normalizedCode)) return normalizedCode;

    const codeFromCountryName = COUNTRY_CODE_BY_NAME[value.toLowerCase()];
    if (codeFromCountryName) return codeFromCountryName;
  }

  return '';
}

function getPreferredLanguage(countryCode) {
  const languages = COUNTRY_LANGUAGE_FALLBACK[countryCode];
  return languages && languages[0] || '';
}

function getAgentForLanguage(language) {
  const normalized = clean(language).toLowerCase().replace('_', '-');
  if (AGENT_BY_EXACT_LANGUAGE[normalized]) return AGENT_BY_EXACT_LANGUAGE[normalized];
  if (!AGENT_LANGUAGE_PREFIXES.has(normalized.split('-')[0])) return '';
  return getAgentByLanguage(normalized);
}

/**
 * Calculates changes without calling HubSpot. This is useful for tests and reuse.
 */
async function calculateLanguageAgentUpdates(properties,extracted={}) {
  // const currentLanguage = clean(properties.hs_language);
  // const countryCode = getCountryCode(properties);

 const currentLanguage =
  clean(extracted?.hs_language) ||
  clean(properties?.hs_language);
  //console.log("current lang"+currentLanguage);
  const mergedProperties = {
    ...properties,
    ...extracted
  };
  //console.log(mergedProperties);
  const countryCode = getCountryCode(mergedProperties);
  console.log(countryCode+"Country");
 // commnted as it was fetching  lanhguage from country code when no language suggested and  we have now  language attached with  agent  so thus is no longer needed
  const shouldInferLanguage = !currentLanguage || isEnglish(currentLanguage);
  const inferredLanguage = shouldInferLanguage ? getPreferredLanguage(countryCode) : '';
  const effectiveLanguage = inferredLanguage || currentLanguage || 'en';

  // A language inferred in this run takes priority. Otherwise use country, then language.
  let agent;
  console.log(inferredLanguage+"infererd");
  // console.log(getAgentForLanguage(inferredLanguage));
  if (inferredLanguage) {
    agent = getAgentForLanguage(inferredLanguage)
      || (countryCode && await getAgentByCountryCode(countryCode))
      || DEFAULT_AGENT;
  } else if (countryCode) {
    agent = await getAgentByCountryCode(countryCode);
  } else if (currentLanguage) {
    agent = getAgentForLanguage(currentLanguage) || DEFAULT_AGENT;
  } else {
    agent = DEFAULT_AGENT;
  }

   // Ensure English is assigned whenever the default agent is selected
  // and no language was provided or inferred.
  const finalLanguage =
    (!currentLanguage && agent === DEFAULT_AGENT)
      ? 'en'
      : effectiveLanguage;

  console.log("Effective language: " + finalLanguage);
  console.log("Assigned agent: " + agent);
  const updates = {};
  if (finalLanguage !== currentLanguage) {
    updates.hs_language = finalLanguage;
  }
  
  if (agent !== clean(mergedProperties.email_agente_assegnato_contatti)
  ) {
    updates.email_agente_assegnato_contatti = agent;
  }

  return { updates, countryCode, effectiveLanguage, agent };
}

function createHubSpotClient(token = process.env.HUBSPOT_ACCESS_TOKEN) {
  try {
    require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
  } catch (error) {
    throw new Error('Dependencies are missing. Run npm install before this script.');
  }
  token = token || process.env.HUBSPOT_ACCESS_TOKEN;
  if (!token) throw new Error('HUBSPOT_ACCESS_TOKEN is missing from .env');
  const axios = require('axios');
  return axios.create({
    baseURL: HS_BASE,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
  });
}

async function fetchContacts(client, { limit = Infinity, contactId } = {}) {
  if (contactId) {
    const response = await client.get(`/crm/v3/objects/contacts/${contactId}`, {
      params: { properties: CONTACT_PROPERTIES.join(',') }
    });
    return [response.data];
  }

  const contacts = [];
  let after;
  
  do {
    const pageSize = Math.min(100, limit - contacts.length);
  
    const response = await client.post('/crm/v3/objects/contacts/search', {
      filterGroups: [
        {
          filters: [
            {
              propertyName: 'backfill_status',
              operator: 'EQ',
              value: 'complete'
            },
            // {
            //   propertyName: 'country',
            //   operator: 'EQ',
            //   value: 'China'
            // }
          ]
        }
      ],
      properties: CONTACT_PROPERTIES,
      limit: pageSize,
      ...(after ? { after } : {})
    });
  
    contacts.push(...(response.data.results || []));
  
    after = response.data.paging?.next?.after;
  } while (after && contacts.length < limit);
  

  return contacts.slice(0, limit);
}

/**
 * Standalone job. It is a dry run unless apply=true is explicitly supplied.
 */
async function updateContactLanguagesAndAgents({ apply = false, limit = Infinity, contactId } = {}) {
  const client = createHubSpotClient();
  const contacts = await fetchContacts(client, { limit, contactId });
  const summary = { fetched: contacts.length, changed: 0, updated: 0, skipped: 0, failed: 0 };

  for (const contact of contacts) {
    console.log(contact);
    const result = await calculateLanguageAgentUpdates(contact.properties || {});
    if (!Object.keys(result.updates).length) {
      summary.skipped++;
      continue;
    }

    summary.changed++;
    const label = contact.properties && contact.properties.email || contact.id;
    console.log(`${apply ? 'UPDATE' : 'DRY RUN'} ${label}  ${contact.properties.country}`, result.updates);

    if (apply) {
      try {
        await client.patch(`/crm/v3/objects/contacts/${contact.id}`, { properties: result.updates });
        summary.updated++;
      } catch (error) {
        summary.failed++;
        console.error(`FAILED ${label}:`, error.response && error.response.data || error.message);
      }
    }
  }

  console.log('Summary:', summary);
  return summary;
}

function parseCliArgs(args) {
  const valueAfter = flag => {
    const index = args.indexOf(flag);
    return index >= 0 ? args[index + 1] : undefined;
  };
  const rawLimit = valueAfter('--limit');
  const limit = rawLimit === undefined ? Infinity : Number(rawLimit);
  if (!Number.isInteger(limit) && limit !== Infinity || limit <= 0) {
    throw new Error('--limit must be a positive integer');
  }
  return { apply: args.includes('--apply'), limit, contactId: valueAfter('--contact-id') };
}

if (require.main === module) {
  updateContactLanguagesAndAgents(parseCliArgs(process.argv.slice(2))).catch(error => {
    console.error(error.response && error.response.data || error.stack || error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  COUNTRY_LANGUAGE_FALLBACK,
  calculateLanguageAgentUpdates,
  fetchContacts,
  updateContactLanguagesAndAgents
};
