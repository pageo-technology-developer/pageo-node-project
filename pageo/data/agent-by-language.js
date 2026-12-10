const AGENT_BY_LANGUAGE_PREFIX = {
  // Italian
  it: 'Dario Bianchi - dario.bianchi@pageotech.com',
  ja: 'Ren Sato - ren.sato@pageotech.com',
  nb: 'Sander Olsen - sander.olsen@pageotech.com',
  // German
  de: 'Mathis Schmidt - mathis.schmidt@pageotech.com',

  // French
  fr: 'Solène Martin - solene.martin@pageotech.com',

  // Spanish
  es: 'Iago García - iago.garcia@pageotech.com',

  // Dutch
  nl: 'Fenna de Jong - fenna.dejong@pageotech.com',

  // Polish
  pl: 'Kinga Wiśniewska - kinga.wisniewska@pageotech.com',

  // Portuguese
  pt: 'Diogo Silva - diogo.silva@pageotech.com',
  'pt-br': 'Thais Santos - thais.santos@pageotech.com',
  // Swedish
  sv: 'Tuva Johansson - tuva.johansson@pageotech.com',

  // Romanian
  ro: 'Cosmin Popescu - cosmin.popescu@pageotech.com',

  // Thai
  th: 'Prasoet Wongsuwan - prasoet.wongsuwan@pageotech.com',
  ms: 'Cosmin Popescu - cosmin.popescu@pageotech.com',
  //Danish
  da: 'Freja Hansen - freja.hansen@pageotech.com',
  //Finnish
  fi: 'Elina virtanen - elina.virtanen@pageotech.com',
  //Norway
  no: 'Sander Olsen - sander.olsen@pageotech.com',
  //
  'zh-chs': 'Sining Ling - sining.ling@pageotech.com',
  'zh-cht': 'Chenghan Lu - chenghan.lu@pageotech.com',
  // English
  en: 'Alistair Vance - alistair.vance@pageotech.com',
  'en-in': 'Devika Iyer - devika.iyer@pageotech.com',
  'en-us': 'Harper Davis - harper.davis@pageotech.com',
  'en-gb': 'Callum Jones - callum.jones@pageotech.com',
  //default: 'Callum Jones - callum.jones@pageotech.com'
};

function getAgentByLanguage(linguaPreferita) {
  if (!linguaPreferita) {
    return AGENT_BY_LANGUAGE_PREFIX.default;
  }
 // console.log(linguaPreferita);
  // Handles: en, en-US, de-CH, pt-BR, etc.
  // const language = linguaPreferita
  //   .trim()
  //   .toLowerCase()
  //   .split('-')[0];
  //   console.log(language + "new lan");
  return (
    AGENT_BY_LANGUAGE_PREFIX[linguaPreferita] ||
    AGENT_BY_LANGUAGE_PREFIX.default
  );
}

// Map by Twilio Country Code
// const AGENT_BY_COUNTRY_CODE = {
//   // Italian
//   IT: 'Dario Bianchi - dario.bianchi@pageotech.com',

//   // German / DACH
//   DE: 'Mathis Schmidt - mathis.schmidt@pageotech.com',
//   AT: 'Mathis Schmidt - mathis.schmidt@pageotech.com',
//   CH: 'Mathis Schmidt - mathis.schmidt@pageotech.com',
//   LI: 'Mathis Schmidt - mathis.schmidt@pageotech.com',
//   //danish
//   DK: 'Freja Hansen - freja.hansen@pageotech.com',
//   //Finnish
//   FI: 'Elina virtanen - elina.virtanen@pageotech.com',
//   //Norway
//   NO: 'Sander Olsen - sander.olsen@pageotech.com',
//   // French
//   FR: 'Solène Martin - solene.martin@pageotech.com',
//   MC: 'Solène Martin - solene.martin@pageotech.com',
//   LU: 'Fenna de Jong - fenna.dejong@pageotech.com',

//   // Spanish / Portuguese   
//   ES: 'Iago García - iago.garcia@pageotech.com',

//   AR:  'Iago García - iago.garcia@pageotech.com', 
//   BO: 'Iago García - iago.garcia@pageotech.com',
//   CL: 'Iago García - iago.garcia@pageotech.com',
//   CO: 'Iago García - iago.garcia@pageotech.com',
//   CR: 'Iago García - iago.garcia@pageotech.com',
//   CU: 'Iago García - iago.garcia@pageotech.com',
//   DO: 'Iago García - iago.garcia@pageotech.com',
//   EC: 'Iago García - iago.garcia@pageotech.com',
//   SV: 'Iago García - iago.garcia@pageotech.com',
//   GQ: 'Iago García - iago.garcia@pageotech.com',
//   GT: 'Iago García - iago.garcia@pageotech.com',
//   HN: 'Iago García - iago.garcia@pageotech.com',
//   MX: 'Iago García - iago.garcia@pageotech.com',
//   NI: 'Iago García - iago.garcia@pageotech.com',
//   PA: 'Iago García - iago.garcia@pageotech.com',
//   PY: 'Iago García - iago.garcia@pageotech.com',
//   PE: 'Iago García - iago.garcia@pageotech.com',
//   UY: 'Iago García - iago.garcia@pageotech.com',
//   VE: 'Iago García - iago.garcia@pageotech.com',

//   PT: 'Diogo Silva - diogo.silva@pageotech.com', //BR, CV, GW, MZ, ST, TL
//   AO: 'Diogo Silva - diogo.silva@pageotech.com',
//   CV: 'Diogo Silva - diogo.silva@pageotech.com',
//   GW: 'Diogo Silva - diogo.silva@pageotech.com',
//   MZ: 'Diogo Silva - diogo.silva@pageotech.com',
//   ST: 'Diogo Silva - diogo.silva@pageotech.com',
//   TL: 'Diogo Silva - diogo.silva@pageotech.com',

//   BR: 'Thais Santos - thais.santos@pageotech.com',
//   ZA: 'Alistair Vance - alistair.vance@pageotech.com',
//   SG: 'Alistair Vance - alistair.vance@pageotech.com',
//   SM: 'Dario Bianchi - dario.bianchi@pageotech.com',
//   VA: 'Dario Bianchi - dario.bianchi@pageotech.com',
//   // Dutch
//   NL: 'Fenna de Jong - fenna.dejong@pageotech.com',
//   BE: 'Fenna de Jong - fenna.dejong@pageotech.com',
//   SR: 'Fenna de Jong - fenna.dejong@pageotech.com',
//   // Polish / Romanian / Swedish
//   PL: 'Kinga Wiśniewska - kinga.wisniewska@pageotech.com',
//   RO: 'Cosmin Popescu - cosmin.popescu@pageotech.com',
//   MD: 'Cosmin Popescu - cosmin.popescu@pageotech.com',
//   SE: 'Tuva Johansson - tuva.johansson@pageotech.com',

//   // Thai
//   TH: 'Prasoet Wongsuwan - prasoet.wongsuwan@pageotech.com',

//   // Japan
//   JP: 'Ren Sato - ren.sato@pageotech.com',

//   // India
//   IN: 'Devika Iyer - devika.iyer@pageotech.com',

//   // English-speaking markets
//   GB: 'Callum Jones - callum.jones@pageotech.com',
//   IE: 'Callum Jones - callum.jones@pageotech.com',

//   US: 'Harper Davis - harper.davis@pageotech.com',
//   CA: 'Alistair Vance - alistair.vance@pageotech.com',

//   // Oceania
//   AU: 'Alistair Vance - alistair.vance@pageotech.com',
//   NZ: 'Alistair Vance - alistair.vance@pageotech.com',
//   //MY: 'Cosmin Popescu - cosmin.popescu@pageotech.com',//wrong assigned

//   CN: 'Sining Ling - sining.ling@pageotech.com',
//   HK: 'Sining Ling - sining.ling@pageotech.com',
//   TW: 'Chenghan Lu - chenghan.lu@pageotech.com',
//   EE: 'Helin Saar - helin.saar@pageotech.com',
//   // Default (Rest of the World)
//   DEFAULT: 'Alistair Vance - alistair.vance@pageotech.com'
// };
let agentByCountryCodeCache = null;
async function loadAgentByCountryCode() {
  if (agentByCountryCodeCache) {
    return agentByCountryCodeCache;
  }

  const db = require("../../config/database");

  const [rows] = await db.execute(`
    SELECT display_name, agent_email, country
    FROM avr_pageo_agents
    WHERE country IS NOT NULL
      AND country != ''
  `);

  const agentByCountryCode = {};

  for (const row of rows) {
    const countries = String(row.country || '')
      .split(',')
      .map(code => code.trim().toUpperCase())
      .filter(Boolean);

    const agent = `${row.display_name} - ${row.agent_email}`;

    for (const countryCode of countries) {
      agentByCountryCode[countryCode] = agent;
    }
  }

  // Default agent
  agentByCountryCode.DEFAULT =
    'Alistair Vance - alistair.vance@pageotech.com';

  agentByCountryCodeCache = agentByCountryCode;

  return agentByCountryCode;
}
async function getAgentByCountryCode(country) {
  const agentByCountryCode = await loadAgentByCountryCode();
console.log(agentByCountryCode);
  const code = resolveCountryCode(country);

  if (!code) {
    return agentByCountryCode.DEFAULT;
  }

  return (
    agentByCountryCode[code] ||
    agentByCountryCode.DEFAULT
  );
}
//const AGENT_BY_COUNTRY_CODE = await getAgentByCountryCode();


const COUNTRY_NAME_TO_CODE = Object.fromEntries(
  Object.entries(require('./countryCodes.json')).map(([name, code]) => [
    name.toLowerCase(),
    code
  ])
);



const COUNTRY_ALIASES = {
  UK: 'GB',
  USA: 'US',
  AMERICA: 'US',
  HOLLAND: 'NL',
  CZECHIA: 'CZ'
};

function resolveCountryCode(country) {
  if (!country || typeof country !== 'string') return null;

  const trimmed = country.trim();
  if (!trimmed) return null;

  const upper = trimmed.toUpperCase();
  console.log(upper+"UPPER");
  if (COUNTRY_ALIASES[upper]) return COUNTRY_ALIASES[upper];
  if (/^[A-Z]{2}$/.test(upper)) return upper;

  return COUNTRY_NAME_TO_CODE[trimmed.toLowerCase()] || null;
}

// function getAgentByCountryCode(countryCode) {
//   const code = resolveCountryCode(countryCode);
//   if (!code) {
//     return AGENT_BY_COUNTRY_CODE.DEFAULT;
//   }

//   return (
//     AGENT_BY_COUNTRY_CODE[code] ||
//     AGENT_BY_COUNTRY_CODE.DEFAULT
//   );
// }


const COUNTRY_LANGUAGE_FALLBACK = {
  BE: ['nl', 'fr'],
  CH: ['de', 'fr', 'it']
};

module.exports = {
  getAgentByLanguage,
  getAgentByCountryCode,
  resolveCountryCode
};