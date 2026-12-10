
const axios = require('axios');
require('dotenv').config({
  path: require('path').resolve(__dirname, '../.env')
});

const fs = require('fs');
const path = require('path');
const HS_BASE = 'https://api.hubapi.com';
const headers = {
  Authorization: `Bearer ${process.env.HUBSPOT_ACCESS_TOKEN}`,
  'Content-Type': 'application/json'
};
const Fuse = require("fuse.js");



// ── Merge helpers ──────────────────────────────────────────────────────────

function isUsableMultiSelectValue(value) {
  if (value == null) return false;
  if (typeof value === 'function') return false;
  const text = String(value).trim();
  if (!text) return false;
  // Guard against String.prototype.search / native methods leaking in
  if (text.includes('[native code]')) return false;
  return true;
}

function mergeMultiSelect(existing, toAdd, separator = ';') {
  const existingSet = new Set(
    String(existing || '')
      .split(separator)
      .map(v => String(v).trim())
      .filter(isUsableMultiSelectValue)
  );

  const additions = Array.isArray(toAdd) ? toAdd : [toAdd];
  additions.forEach(v => {
    if (!isUsableMultiSelectValue(v)) return;
    existingSet.add(String(v).trim());
  });

  return Array.from(existingSet).join(separator);
}

function upgradeStatus(existing, suggested, rankMap) {
  const currentRank = rankMap[existing] ?? -1;
  const suggestedRank = rankMap[suggested] ?? -1;
  return suggestedRank > currentRank ? suggested : null; // null = no change
}

// ── Main write function ────────────────────────────────────────────────────

async function writeToHubSpot(enriched, source, knownContactId = null, options = {}) {

  console.log("Writing to HubSpot for contact:", enriched.contact.email);
  // Find or create contact
  let contactId = knownContactId;
  let existing = null;
console.log(enriched.contact.email+"Email");
  if (!contactId && enriched.contact?.email) {
    existing = await findContactByEmail(enriched.contact.email);
    contactId = existing?.id;
// console.log(enriched);
    if(source === 'elevenlabs_call' && !contactId) {
      console.log("ensuring contact for email:", enriched.contact.email);
      contactId = await ensureHubSpotContact(enriched);
      return contactId; //a dd exists as no further processing is needed

    }

  } else if (contactId) {
    existing = await getContactById(contactId);
  }

  const ep = existing?.properties || {};
  const updates = {};
console.log('EXISTING PROPERTIES:', ep);
  // ── Contact standard fields (set if empty) ──────────────────
  if (!ep.jobtitle && (enriched.contact?.jobtitle || enriched.contact?.jobtitle))
    updates.jobtitle = enriched.contact.jobtitle || enriched.contact.jobtitle;
  if (enriched.contact?.phone)
    updates.phone = enriched.contact.phone;
  if (enriched.contact?.country)
    updates.country = enriched.contact.country;
if (enriched.contact?.hs_timezone) {
  updates.hs_timezone = enriched.contact.hs_timezone;
}
if (!ep.hs_linkedin_url && enriched.contact?.hs_linkedin_url) {
  updates.hs_linkedin_url = enriched.contact.hs_linkedin_url;
}
if (
  !ep.industry &&
  enriched.contact?.industry &&
  enriched.contact.industry !== "unknown"
) {
  updates.industry = enriched.contact.industry;
}
if (!ep.twitterhandle && enriched.contact?.twitterhandle) {
  updates.twitterhandle = enriched.contact.twitterhandle;
}
//console.log("updates latet:", updates);
//console.log(enriched);
updates.enrichment_score=enriched.contact?.enrichment_score;

  // if (!ep.company && enriched.contact?.company)
  //   updates.company = enriched.contact.company;
//console.log("ep:", ep);
  // ── Fonte di traffico (set if empty, use correct capitalisation) ─────────
  const fonteMap = {
    'Happierleads':    'HappierLeads',
    'elevenlabs_call': 'ElevenLabs',
    'email':           'Email',
    'backfill':        null,            // do not set fonte for backfill
    'manual':          'Aggiunta Manuale'
  };
  
  if (!ep.fonte_di_traffico_contatti && fonteMap[enriched.contact?.hs_object_source_detail_1])
    updates.fonte_di_traffico_contatti = fonteMap[enriched.contact?.hs_object_source_detail_1];

  // ── Lingua preferita (set if empty) ─────────────────────────
  if (!ep.hs_language && enriched.contact?.hs_language)
    updates.hs_language = enriched.contact.hs_language;

  // ── Agente assegnato (set if empty; force overwrite when requested) ─────────────────────────
  const resolvedAgent =
    enriched.outreach?.email_agente_assegnato_contatti ||
    enriched.outreach?.suggested_agent_formatted ||
    enriched.contact?.email_agente_assegnato_contatti;
  if (
    resolvedAgent &&
    (options.forceAgentUpdate ||
      !ep.email_agente_assegnato_contatti ||
      ep.email_agente_assegnato_contatti !== resolvedAgent)
  ) {
    updates.email_agente_assegnato_contatti = resolvedAgent;
  }

  // ── Stato lead (upgrade only, never downgrade) ────────────────
  const STATUS_RANK = {
  'UNQUALIFIED': 0,
  'BAD_TIMING': 0,
  'OPEN': 1,
  'NEW': 2,
  'ATTEMPTED_TO_CONTACT': 3,
  'CONNECTED': 4,
  'IN_PROGRESS': 5,
  'OPEN_DEAL': 6
};
  
  const newStatus = upgradeStatus(ep.hs_lead_status, enriched.scoring?.hs_lead_status, STATUS_RANK);
  if (newStatus) updates.hs_lead_status = newStatus;

  // ── Multi-select fields (merge, never replace) ───────────────
  const ms = enriched.classification || {};
  const merged_market = mergeMultiSelect(ep.market_areas_contatti, ms.market_areas_to_add);
  const merged_services = mergeMultiSelect(ep.services_contatti, ms.services_to_add);
  const merged_products = mergeMultiSelect(ep.prodotti_contatti, ms.products_to_add);

  if (merged_market !== (ep.market_areas_contatti || ''))
    updates.market_areas_contatti = merged_market;
  if (merged_services !== (ep.services_contatti || ''))
    updates.services_contatti = merged_services;
  if (merged_products !== (ep.prodotti_contatti || ''))
    updates.prodotti_contatti = merged_products;
updates.backfill_status = 'complete';

  const enrichmentScore = Number(enriched.contact?.enrichment_score);
  if (
    Number.isFinite(enrichmentScore) &&
    enrichmentScore >= 60 &&
    !ep.first_email_sent
  ) {
    updates.lead_review_status = 'PENDING_REVIEW';  // now we are directly sending  so it is set  to SENT instead of pending_review
  }

  // Forced properties for brand-new contacts only (e.g. alternate-contact create).
  // Applied last so they override upgrade / lead-review defaults.
  if (!contactId && options.forcePropertiesOnCreate && typeof options.forcePropertiesOnCreate === "object") {
    Object.assign(updates, options.forcePropertiesOnCreate);
  }

  for (const [key, value] of Object.entries(updates)) {
    if (value != null && typeof value === "object") {
      console.warn(`[hubspot] skipping non-scalar property ${key}`);
      delete updates[key];
    }
  }

console.log("updates:", updates);
  // ── Write to HubSpot ─────────────────────────────────────────
  if (Object.keys(updates).length > 0) {
    if (contactId) {
      await axios.patch(`${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
        { properties: updates }, { headers });
    } else {
      // Create new contact
      const baseProps = {
        email: enriched.contact?.email,
        firstname: enriched.contact?.firstname || enriched.contact?.full_name?.split(' ')[0] || '',
        lastname: enriched.contact?.lastname || enriched.contact?.full_name?.split(' ').slice(1).join(' ') || '',
        ...updates
      };
      const created = await axios.post(`${HS_BASE}/crm/v3/objects/contacts`,
        { properties: baseProps }, { headers });
      contactId = created.data.id;
    }
  }

  // ── Internal note ─────────────────────────────────────────────
  if (contactId) {
    await addNote(contactId, enriched, source);
    
    // HubSpot task for Mario on new hot leads
    if (enriched.scoring?.lead_score >= 70 && !knownContactId) {
      await createReviewTask(contactId, enriched);
    }
  }

  // ── Update associated company ─────────────────────────────────
  if (contactId && enriched.company) {
    await updateAssociatedCompany(contactId, enriched);
  }

  return contactId;
}

// ── Find or create contact by email ─────────────────────────────────────
async function ensureHubSpotContact(enriched) {

  if (!enriched?.contact?.email) return null;
  ///console.log("ensuring contact for email:", enriched.contact.email);

  let contact = await findContactByEmail(enriched.contact.email);
  //console.log("contact:", contact);
  if (contact?.id) return contact.id;

  const res = await axios.post(`${HS_BASE}/crm/v3/objects/contacts`, {
    properties: {
      email: enriched.contact.email,
      firstname: enriched.contact.firstname || '',
      lastname: enriched.contact.lastname || '',
      phone: enriched.contact.phone || '',
      country: enriched.contact.country || ''
    }
  }, { headers });
//console.log("res:", res);
  return res.data.id;
}

// ── Company update ─────────────────────────────────────────────────────────

const allowedKeywordsPath = path.join(__dirname, '../data/allowed_keywords.json');
let allowedKeywordMap = {};
try {
  allowedKeywordMap = JSON.parse(fs.readFileSync(allowedKeywordsPath, 'utf8'));
} catch (err) {
  console.warn('[hubspot] Could not load allowed_keywords.json:', err.message);
}

function mapToHubSpotKeywords(inputKeywords = []) {
  const result = new Set();
  const list = Array.isArray(inputKeywords) ? inputKeywords : [inputKeywords];

  list.forEach(keyword => {
    if (!keyword || typeof keyword !== 'string') return;

    const normalized = keyword.toLowerCase().trim();
    const mapped = allowedKeywordMap[normalized];
    if (typeof mapped === 'string' && mapped.trim()) {
      result.add(mapped.trim());
    }
  });

  return Array.from(result);
}

const HUBSPOT_INDUSTRIES = [
  "ACCOUNTING",
  "AIRLINES_AVIATION",
  "ALTERNATIVE_DISPUTE_RESOLUTION",
  "ALTERNATIVE_MEDICINE",
  "ANIMATION",
  "APPAREL_FASHION",
  "ARCHITECTURE_PLANNING",
  "ARTS_AND_CRAFTS",
  "AUTOMOTIVE",
  "AVIATION_AEROSPACE",
  "BANKING",
  "BIOTECHNOLOGY",
  "BROADCAST_MEDIA",
  "BUILDING_MATERIALS",
  "BUSINESS_SUPPLIES_AND_EQUIPMENT",
  "CAPITAL_MARKETS",
  "CHEMICALS",
  "CIVIC_SOCIAL_ORGANIZATION",
  "CIVIL_ENGINEERING",
  "COMMERCIAL_REAL_ESTATE",
  "COMPUTER_NETWORK_SECURITY",
  "COMPUTER_GAMES",
  "COMPUTER_HARDWARE",
  "COMPUTER_NETWORKING",
  "COMPUTER_SOFTWARE",
  "INTERNET",
  "CONSTRUCTION",
  "CONSUMER_ELECTRONICS",
  "CONSUMER_GOODS",
  "CONSUMER_SERVICES",
  "COSMETICS",
  "DAIRY",
  "DEFENSE_SPACE",
  "DESIGN",
  "EDUCATION_MANAGEMENT",
  "E_LEARNING",
  "ELECTRICAL_ELECTRONIC_MANUFACTURING",
  "ENTERTAINMENT",
  "ENVIRONMENTAL_SERVICES",
  "EVENTS_SERVICES",
  "EXECUTIVE_OFFICE",
  "FACILITIES_SERVICES",
  "FARMING",
  "FINANCIAL_SERVICES",
  "FINE_ART",
  "FISHERY",
  "FOOD_BEVERAGES",
  "FOOD_PRODUCTION",
  "FUND_RAISING",
  "FURNITURE",
  "GAMBLING_CASINOS",
  "GLASS_CERAMICS_CONCRETE",
  "GOVERNMENT_ADMINISTRATION",
  "GOVERNMENT_RELATIONS",
  "GRAPHIC_DESIGN",
  "HEALTH_WELLNESS_AND_FITNESS",
  "HIGHER_EDUCATION",
  "HOSPITAL_HEALTH_CARE",
  "HOSPITALITY",
  "HUMAN_RESOURCES",
  "IMPORT_AND_EXPORT",
  "INDIVIDUAL_FAMILY_SERVICES",
  "INDUSTRIAL_AUTOMATION",
  "INFORMATION_SERVICES",
  "INFORMATION_TECHNOLOGY_AND_SERVICES",
  "INSURANCE",
  "INTERNATIONAL_AFFAIRS",
  "INTERNATIONAL_TRADE_AND_DEVELOPMENT",
  "INVESTMENT_BANKING",
  "INVESTMENT_MANAGEMENT",
  "JUDICIARY",
  "LAW_ENFORCEMENT",
  "LAW_PRACTICE",
  "LEGAL_SERVICES",
  "LEGISLATIVE_OFFICE",
  "LEISURE_TRAVEL_TOURISM",
  "LIBRARIES",
  "LOGISTICS_AND_SUPPLY_CHAIN",
  "LUXURY_GOODS_JEWELRY",
  "MACHINERY",
  "MANAGEMENT_CONSULTING",
  "MARITIME",
  "MARKET_RESEARCH",
  "MARKETING_AND_ADVERTISING",
  "MECHANICAL_OR_INDUSTRIAL_ENGINEERING",
  "MEDIA_PRODUCTION",
  "MEDICAL_DEVICES",
  "MEDICAL_PRACTICE",
  "MENTAL_HEALTH_CARE",
  "MILITARY",
  "MINING_METALS",
  "MOTION_PICTURES_AND_FILM",
  "MUSEUMS_AND_INSTITUTIONS",
  "MUSIC",
  "NANOTECHNOLOGY",
  "NEWSPAPERS",
  "NON_PROFIT_ORGANIZATION_MANAGEMENT",
  "OIL_ENERGY",
  "ONLINE_MEDIA",
  "OUTSOURCING_OFFSHORING",
  "PACKAGE_FREIGHT_DELIVERY",
  "PACKAGING_AND_CONTAINERS",
  "PAPER_FOREST_PRODUCTS",
  "PERFORMING_ARTS",
  "PHARMACEUTICALS",
  "PHILANTHROPY",
  "PHOTOGRAPHY",
  "PLASTICS",
  "POLITICAL_ORGANIZATION",
  "PRIMARY_SECONDARY_EDUCATION",
  "PRINTING",
  "PROFESSIONAL_TRAINING_COACHING",
  "PROGRAM_DEVELOPMENT",
  "PUBLIC_POLICY",
  "PUBLIC_RELATIONS_AND_COMMUNICATIONS",
  "PUBLIC_SAFETY",
  "PUBLISHING",
  "RAILROAD_MANUFACTURE",
  "RANCHING",
  "REAL_ESTATE",
  "RECREATIONAL_FACILITIES_AND_SERVICES",
  "RELIGIOUS_INSTITUTIONS",
  "RENEWABLES_ENVIRONMENT",
  "RESEARCH",
  "RESTAURANTS",
  "RETAIL",
  "SECURITY_AND_INVESTIGATIONS",
  "SEMICONDUCTORS",
  "SHIPBUILDING",
  "SPORTING_GOODS",
  "SPORTS",
  "STAFFING_AND_RECRUITING",
  "SUPERMARKETS",
  "TELECOMMUNICATIONS",
  "TEXTILES",
  "THINK_TANKS",
  "TOBACCO",
  "TRANSLATION_AND_LOCALIZATION",
  "TRANSPORTATION_TRUCKING_RAILROAD",
  "UTILITIES",
  "VENTURE_CAPITAL_PRIVATE_EQUITY",
  "VETERINARY",
  "WAREHOUSING",
  "WHOLESALE",
  "WINE_AND_SPIRITS",
  "WIRELESS",
  "WRITING_AND_EDITING",
  "MOBILE_GAMES"
  ];
  const fuse = new Fuse(HUBSPOT_INDUSTRIES, {
    threshold: 0.3, // lower = stricter
  });
 function fuzzyMatchIndustry(input) {
    const result = fuse.search(input);
    return result.length ? result[0].item : null;
  }

  function normalize(text = "") {
    return text
      .toLowerCase()
      .trim()
      .replace(/[^\w\s]/g, "");
  }

  async function mapIndustrySmart(raw) {
    if (!raw) return null;
  
    const clean = normalize(raw);
  
    // 1. Exact match
    const exact = HUBSPOT_INDUSTRIES.find(
      i => normalize(i) === clean
    );
    if (exact) return exact;
  
    // 2. Fuzzy match
    const fuzzy = fuzzyMatchIndustry(clean);
    if (fuzzy) return fuzzy;
  
  }

async function updateAssociatedCompany(contactId, enriched) {
  
  const assocRes = await axios.get(
    `${HS_BASE}/crm/v3/objects/contacts/${contactId}/associations/companies`,
    { headers }
  );
  
  if (!assocRes.data.results?.length) return;
  const companyId = assocRes.data.results[0].id;
  
  const comp = await axios.get(
    `${HS_BASE}/crm/v3/objects/companies/${companyId}`,
    { params: { properties: 'name,country,industry,type,market_areas,services,marchi_di_interesse_aziende,hs_keywords' },
      headers }
  );
  const cp = comp.data.properties;
  const updates = {};
  updates.industry = await mapIndustrySmart(
    enriched.company?.industry
  );

 updates.description =
  enriched.company?.short_description ||
  enriched.company?.description;
  // Tipo: set if empty or 'Altro' and lead is qualified
  if (enriched.company?.type && (!cp.type || cp.type === 'Altro')) {
    updates.type = enriched.company.type;
  } else if (enriched.scoring?.lead_score >= 40 && (!cp.type || cp.type === 'Altro')) {
    updates.type = 'Prospect';
  }

  // Country: set if empty
  if (!cp.country && enriched.company?.country)
    updates.country = enriched.company.country;
  if (!cp.city && enriched.company?.city) {
  updates.city = enriched.company.city;
}
if (!cp.zip && enriched.company?.company_zip) {
  updates.zip = enriched.company.company_zip;
}
if (!cp.facebook_company_page && enriched.company?.company_facebook_company_page) {
  updates.facebook_company_page =
    enriched.company.company_facebook_company_page;
}
if (!cp.timezone && enriched.company?.timezone) {
  updates.timezone = enriched.company.timezone;
}
if (
  !cp.apollo_organisation_id &&
  enriched.company?.apollo_organisation_id
) {
  updates.apollo_organisation_id =
    enriched.company.apollo_organisation_id;
}

  // Multi-select merge
  const ms = enriched.classification || {};
  const m_areas  = mergeMultiSelect(cp.market_areas, ms.market_areas_to_add);
  const m_svc    = mergeMultiSelect(cp.services, ms.services_to_add);
  const m_prod   = mergeMultiSelect(cp.marchi_prodotti_di_interesse_aziende, ms.products_to_add);
  const m_kw     = mergeMultiSelect(cp.parole_chiave_azienda, mapToHubSpotKeywords(ms.parole_chiave_to_add));

  if (m_areas !== (cp.market_areas || '')) updates.market_areas = m_areas;
  if (m_svc   !== (cp.services || ''))     updates.services = m_svc;
  if (m_prod  !== (cp.marchi_di_interesse_aziende || ''))
    updates.marchi_di_interesse_aziende = m_prod;
  if (m_kw    !== (cp.hs_keywords || '')) updates.hs_keywords = m_kw;

  if (Object.keys(updates).length > 0) {
   
    await axios.patch(`${HS_BASE}/crm/v3/objects/companies/${companyId}`,
      { properties: updates }, { headers });
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

async function findContactByEmail(email) {
  const res = await axios.post(`${HS_BASE}/crm/v3/objects/contacts/search`, {
    filterGroups: [{ filters: [{ propertyName: 'email', operator: 'EQ', value: email }] }],
    properties: ['email','jobtitle','phone','country','hs_language',
                 'email_agente_assegnato_contatti','hs_lead_status',
                 'fonte_di_traffico_contatti','market_areas_contatti',
                 'services_contatti','prodotti_contatti'],
    limit: 1
  }, { headers });
  return res.data.total > 0 ? res.data.results[0] : null;
}

async function getCompanyNameById(companyId) {
  if (!companyId) return null;
  const res = await axios.get(
    `${HS_BASE}/crm/v3/objects/companies/${companyId}`,
    {
      params: { properties: 'name' },
      headers,
      timeout: 15000
    }
  );
  const name = res.data?.properties?.name;
  return name && String(name).trim() ? String(name).trim() : null;
}

async function getContactById(id) {
  const res = await axios.get(`${HS_BASE}/crm/v3/objects/contacts/${id}`, {
    params: {
      properties: [
        'email',
        'jobtitle',
        'phone',
        'country',
        'hs_language',
        'email_agente_assegnato_contatti',
        'hs_lead_status',
        'fonte_di_traffico_contatti',
        'market_areas_contatti',
        'services_contatti',
        'products_contatti',
        'first_email_sent_at',
        'news_updates_eligible_contatti',
        'news_updates_contacted_at'
      ].join(',')
    },
    headers
  });
  return res.data;
}

async function addNote(contactId, enriched, source) {
  const body = [
    `🤖 Claude Enrichment [${source}] — ${new Date().toISOString().split('T')[0]}`,
    `Score: ${enriched.scoring?.lead_score ?? '?'}/100 → ${enriched.scoring?.hs_lead_status ?? '?'}`,
    `Market Areas added: ${enriched.classification?.market_areas_to_add?.join(', ') || 'none'}`,
    `Services added: ${enriched.classification?.services_to_add?.join(', ') || 'none'}`,
    `Products added: ${enriched.classification?.products_to_add?.join(', ') || 'none'}`,
    `Pain point: ${enriched.outreach?.pain_point || '—'}`,
    `Rationale: ${enriched.scoring?.rationale || '—'}`
  ].join('\n');

  await axios.post(`${HS_BASE}/crm/v3/objects/notes`, {
    properties: { hs_note_body: body, hs_timestamp: Date.now() },
    associations: [{ to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 202 }] }]
  }, { headers });
}

async function createReviewTask(contactId, enriched) {
  await axios.post(`${HS_BASE}/crm/v3/objects/tasks`, {
    properties: {
      hs_task_subject: `🎯 Review hot lead: ${[enriched.contact?.firstname, enriched.contact?.lastname].filter(Boolean).join(' ') || enriched.contact?.full_name || enriched.contact?.email}`,
      hs_task_body: `Score: ${enriched.scoring?.lead_score}/100\nUrgency: ${enriched.outreach?.urgency}\nAgent suggested: ${enriched.outreach?.email_agente_assegnato_contatti || enriched.outreach?.suggested_agent_formatted}\nPain point: ${enriched.outreach?.pain_point}`,
      hs_task_status: 'NOT_STARTED',
      hs_timestamp: Date.now() + 86400000 // due in 24h
    },
    associations: [{ to: { id: contactId }, types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: 204 }] }]
  }, { headers });
}

async function findOrCreateContactByEmail(email, enriched) {
  if (!email) return null;

  let contact = await findContactByEmail(email);

  if (contact) return contact.id;

  // CREATE CONTACT if not exists
  const res = await axios.post(`${HS_BASE}/crm/v3/objects/contacts`, {
    properties: {
      email,
      firstname: enriched.contact?.firstname || '',
      lastname: enriched.contact?.lastname || enriched.contact?.full_name || '',
      phone: enriched.contact?.phone || '',
      country: enriched.contact?.country || ''
    }
  }, { headers });

  return res.data.id;
}

/**
 * Flag a lead that received a courtesy thank-you (shouldContact=false):
 * marked as contacted and eligible for periodic news / product updates.
 *
 * HubSpot contact properties (create in HubSpot if missing):
 * - news_updates_eligible_contatti (boolean / single checkbox) = true
 * - news_updates_contacted_at (date) = ISO date of thank-you outreach
 * - first_email_sent_at (text/date) = set if empty
 */
async function flagContactForNewsUpdates(contactId, {
  contactedAt = new Date().toISOString()
} = {}) {
  if (!contactId) {
    throw new Error("contactId required to flag news updates");
  }

  const existing = await getContactById(contactId);
  const ep = existing?.properties || {};
  const updates = {
    news_updates_eligible_contatti: "true",
    news_updates_contacted_at: contactedAt
  };

  if (!ep.first_email_sent_at) {
    updates.first_email_sent_at = contactedAt;
  }

  // Soft sales status: contacted but not actively pursued
  const STATUS_RANK = {
    UNQUALIFIED: 0,
    BAD_TIMING: 0,
    OPEN: 1,
    NEW: 2,
    ATTEMPTED_TO_CONTACT: 3,
    CONNECTED: 4,
    IN_PROGRESS: 5,
    OPEN_DEAL: 6
  };
  const upgraded = upgradeStatus(ep.hs_lead_status, "ATTEMPTED_TO_CONTACT", STATUS_RANK);
  if (upgraded) {
    updates.hs_lead_status = upgraded;
  }

  try {
    await axios.patch(
      `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
      { properties: updates },
      { headers }
    );
  } catch (err) {
    // Property may not exist yet in HubSpot — retry core flags only
    const message = err.response?.data?.message || err.message;
    console.warn("[hubspot] flagContactForNewsUpdates full patch failed:", message);

    const fallback = {
      first_email_sent_at: updates.first_email_sent_at || ep.first_email_sent_at
    };
    if (updates.hs_lead_status) {
      fallback.hs_lead_status = updates.hs_lead_status;
    }

    if (Object.keys(fallback).filter(k => fallback[k]).length) {
      await axios.patch(
        `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
        { properties: Object.fromEntries(Object.entries(fallback).filter(([, v]) => v)) },
        { headers }
      );
    }

    // Still try custom properties one-by-one so partial schema works
    for (const [key, value] of Object.entries({
      news_updates_eligible_contatti: "true",
      news_updates_contacted_at: contactedAt
    })) {
      try {
        await axios.patch(
          `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
          { properties: { [key]: value } },
          { headers }
        );
      } catch (propErr) {
        console.warn(
          `[hubspot] Could not set ${key} — create this contact property in HubSpot:`,
          propErr.response?.data?.message || propErr.message
        );
      }
    }
  }

  return updates;
}

async function updateLastEmailDetails(contactId, {
  sentAt = new Date().toISOString(),
  subject = "",
  messageId = "",
  webLink = "",
  threadId = "",
  sequenceStep = null,
  nextEmailDueAt = null,
  followUpDays = null
} = {}) {
  if (!contactId) {
    throw new Error("contactId required to update last email details");
  }

  let existing = null;
  try {
    const res = await axios.get(`${HS_BASE}/crm/v3/objects/contacts/${contactId}`, {
      params: {
        properties: [
          "first_email_sent_at",
          "email_sequence_step",
          "last_email_sent_at",
          "hs_lead_status"
        ].join(",")
      },
      headers
    });
    existing = res.data;
  } catch (err) {
    console.warn(
      "[hubspot] Could not load contact before last-email update:",
      err.response?.data?.message || err.message
    );
  }

  const ep = existing?.properties || {};
  const days =
    followUpDays != null
      ? Number(followUpDays)
      : Number(process.env.EMAIL_FOLLOW_UP_DAYS || 7);

  let resolvedStep = sequenceStep;
  if (resolvedStep === null || resolvedStep === undefined) {
    const currentStep = Number.parseInt(ep.email_sequence_step, 10);
    resolvedStep = Number.isFinite(currentStep) ? currentStep + 1 : 1;
  }

  let resolvedNextDue = nextEmailDueAt;
  if (!resolvedNextDue && Number.isFinite(days) && days > 0) {
    const due = new Date(sentAt);
    due.setUTCDate(due.getUTCDate() + days);
    resolvedNextDue = due.toISOString();
  }

  const properties = {
    last_email_sent_at: sentAt,
    last_email_subject: subject,
    last_email_message_id: messageId,
    last_email_web_link: webLink,
    last_email_thread_id: threadId != null ? String(threadId) : "",
    email_sequence_step: String(resolvedStep),
    next_email_due_at: resolvedNextDue
  };

  // Preserve first-touch timestamp for follow-up / cadence logic.
  if (!ep.first_email_sent_at) {
    properties.first_email_sent_at = sentAt;
  }

  const STATUS_RANK = {
    UNQUALIFIED: 0,
    BAD_TIMING: 0,
    OPEN: 1,
    NEW: 2,
    ATTEMPTED_TO_CONTACT: 3,
    CONNECTED: 4,
    IN_PROGRESS: 5,
    OPEN_DEAL: 6
  };
  const upgraded = upgradeStatus(ep.hs_lead_status, "ATTEMPTED_TO_CONTACT", STATUS_RANK);
  if (upgraded) {
    properties.hs_lead_status = upgraded;
  }

  const cleanProperties = Object.fromEntries(
    Object.entries(properties).filter(
      ([, value]) => value !== null && value !== undefined && value !== ""
    )
  );

  try {
    const response = await axios.patch(
      `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
      { properties: cleanProperties },
      { headers }
    );
    return response.data;
  } catch (err) {
    console.warn(
      "[hubspot] Bulk last-email update failed, retrying property-by-property:",
      err.response?.data?.message || err.message
    );

    const applied = {};
    for (const [key, value] of Object.entries(cleanProperties)) {
      try {
        await axios.patch(
          `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
          { properties: { [key]: value } },
          { headers }
        );
        applied[key] = value;
      } catch (propErr) {
        console.warn(
          `[hubspot] Could not set ${key} — create this contact property in HubSpot:`,
          propErr.response?.data?.message || propErr.message
        );
      }
    }

    return { id: contactId, properties: applied };
  }
}

/**
 * Mark a contact as not interested using existing HubSpot lead status.
 * Clears next_email_due_at so cadence-based follow-ups stop.
 * Does not invent new HubSpot properties.
 */
async function markContactNotInterested(contactId, {
  leadStatus = "UNQUALIFIED",
  clearNextEmailDue = true
} = {}) {
  if (!contactId) {
    throw new Error("contactId required to mark not interested");
  }

  const properties = {
    hs_lead_status: leadStatus
  };

  if (clearNextEmailDue) {
    properties.next_email_due_at = "";
  }

  try {
    await axios.patch(
      `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
      { properties },
      { headers }
    );
    return { success: true, properties };
  } catch (err) {
    const message = err.response?.data?.message || err.message;
    // If UNQUALIFIED is rejected by portal config, try BAD_TIMING once.
    if (leadStatus === "UNQUALIFIED") {
      try {
        const fallback = {
          hs_lead_status: "BAD_TIMING",
          ...(clearNextEmailDue ? { next_email_due_at: "" } : {})
        };
        await axios.patch(
          `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
          { properties: fallback },
          { headers }
        );
        return { success: true, properties: fallback, fallback: true };
      } catch (fallbackErr) {
        console.warn(
          "[hubspot] markContactNotInterested failed:",
          fallbackErr.response?.data?.message || fallbackErr.message
        );
        throw fallbackErr;
      }
    }
    console.warn("[hubspot] markContactNotInterested failed:", message);
    throw err;
  }
}

/**
 * Mark a contact as having left the company (alternate-contact handoff).
 * Sets hs_lead_status and lifecyclestage on the original referring contact.
 */
async function markContactLeftCompany(contactId) {
  if (!contactId) {
    throw new Error("contactId required to mark left company");
  }

  const properties = {
    hs_lead_status: "LEFT_COMPANY",
    lifecyclestage: "other"
   
  };

  await axios.patch(
    `${HS_BASE}/crm/v3/objects/contacts/${contactId}`,
    { properties },
    { headers }
  );

  return { success: true, properties };
}

module.exports = {
  writeToHubSpot,
  flagContactForNewsUpdates,
  updateLastEmailDetails,
  findContactByEmail,
  getCompanyNameById,
  markContactNotInterested,
  markContactLeftCompany
};