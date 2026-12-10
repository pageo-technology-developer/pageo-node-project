require('dotenv').config();
const Anthropic = require('@anthropic-ai/sdk');
const axios = require("axios");
const fs = require('fs');
const path = require('path');
const { getAgentByLanguage, getAgentByCountryCode } = require('../data/agent-by-language');
const nodeFetch = require('node-fetch');
const { exit } = require('process');
const fetch = globalThis.fetch || nodeFetch;
const countryCodesArray = require('../data/countryCodes.json');
const {calculateLanguageAgentUpdates}=require('../scripts/update-contact-language-agent');

let FormDataPolyfill;
try {
  ({ FormData: FormDataPolyfill } = require('formdata-node'));
} catch (_) {
  FormDataPolyfill = require('form-data');
}

// Node 16 compatibility for SDKs expecting WHATWG fetch globals.
if (!globalThis.fetch) globalThis.fetch = fetch;
if (!globalThis.Headers) globalThis.Headers = nodeFetch.Headers;
if (!globalThis.Request) globalThis.Request = nodeFetch.Request;
if (!globalThis.Response) globalThis.Response = nodeFetch.Response;
if (!globalThis.FormData) globalThis.FormData = FormDataPolyfill;

let client;
function getAnthropicClient() {
  if (client) return client;
  const anthropicApiKey = process.env.ANTHROPIC_API_KEY;
  if (!anthropicApiKey) {
    throw new Error('Missing ANTHROPIC_API_KEY in environment');
  }
  client = new Anthropic({
    apiKey: anthropicApiKey,
    fetch
  });
  return client;
}


const EXTRACTION_PROMPT = FALLBACK_PROMPT = `You extract structured data from B2B lead input.

Return ONLY valid JSON.

Schema:
{
  "first_name": "",
  "last_name": "",
  "email": "",
  "jobtitle": "",
  "seniority_level": "unknown",
  "country": "",
  "hs_country_region_code": "",
  "city": "",
  "state": "",
  "timezone": "",
  "photo_url": "",
  "headline": "",
  "postal_code": "",
  "phone": "",
  "linkedin_url": "",
  "zip": "",
  "hs_object_source_detail_1": "",
  "twitterhandle": "",

  "company_name": "",
  "website": "",
  "company_phone": "",
  "company_city": "",
  "company_country": "",
  "company_description": "",
  "company_timezone": "",
  "company_zip": "",
  "company_facebook_company_page": "",
  "twitterbio": "",
  "web_technologies": "",

  "hs_language": "",
  "industry_raw": "",
  "industry_hint": "unknown",
  "keywords": [],

  "lead_score": 0,
  "confidence_score": 0
}

STRICT OUTPUT RULES
- Return ONLY raw JSON.
- No markdown.
- No explanations.
- No code fences.
- The output MUST be valid JSON and parse with JSON.parse().
- No trailing commas.
- Never return undefined.
- Never return null unless the schema explicitly allows it.
- Missing strings MUST be "".
- Missing arrays MUST be [].
- Missing numeric values MUST be 0.
- Missing enums MUST be "unknown".
- Do NOT invent information.
- Use ONLY information explicitly present in the input.
OUTPUT SIZE RULES
- Return compact JSON.
- Do not pretty-print the JSON.
- Do not add whitespace or unnecessary formatting.
- Keep strings concise.
- Never add explanations.

INPUT FORMAT

{
  "contact": {...},
  "company": {...},
  "source": {...},
  "scoring": {...}
}

Use BOTH contact and company sections when available.

==================================================
CONTACT FIELDS
==================================================

first_name
- Prefer contact.firstname.
- Otherwise extract from explicitly provided contact information.
- Never invent.

last_name
- Prefer contact.lastname.
- Never invent.

email
- Prefer contact.email.
- Never invent an email address.

jobtitle
- Prefer contact.jobtitle.
- Normalize spacing.
- Preserve the original meaning.
- Do not invent a title.

seniority_level

Allowed values:
[
  "c_level",
  "vp",
  "director",
  "mid",
  "unknown"
]

Mapping:

c_level:
ceo, cto, cfo, coo, cmo, cio,
chief, founder, co-founder,
owner, president, managing director

vp:
vp, vice president, svp, avp

director:
director, head, principal, lead

mid:
manager, supervisor, coordinator

If the title does not clearly match one of these categories:
"unknown"

country
- Use contact.country when explicitly provided.
- If company country is provided, it may be used only when clearly describing the contact's country.
- Do not assume the contact works in the company's country.

hs_country_region_code
- If an ISO country code is explicitly provided, use it.
- If the country name is explicitly provided and the mapping is unambiguous, convert it to the standard 2-letter ISO 3166-1 alpha-2 code.
- Examples:
  United States -> US
  United Kingdom -> GB
  Germany -> DE
  France -> FR
  Italy -> IT
  Spain -> ES
  Netherlands -> NL
  Belgium -> BE
  Switzerland -> CH
  Austria -> AT
  Denmark -> DK
  Finland -> FI
  Norway -> NO
  Sweden -> SE
- If uncertain -> ""

city
- Prefer contact.city.
- Never infer from company location.

state
- Prefer contact.state.

timezone
- Use explicitly provided contact timezone/time zone.
- Do not infer a timezone only from country.

photo_url
- Use explicitly provided profile/photo URL.

headline
- Use explicitly provided contact headline.

postal_code
- Use explicitly provided contact postal code.

phone
- Use explicitly provided contact phone/mobile number.
- Do not fabricate or modify the number.

linkedin_url
- Use explicitly provided LinkedIn URL.
- Do not fabricate.

zip
- Use explicitly provided contact postal/ZIP code.
- If postal_code is already known from the same contact data, it may be repeated here.

hs_object_source_detail_1
- Preserve contact.hs_object_source_detail_1 exactly when available.

twitterhandle
- If contact.twitter_url or equivalent is explicitly provided, remove:
  https://twitter.com/
  http://twitter.com/
  https://www.twitter.com/
  http://www.twitter.com/
  https://x.com/
  http://x.com/
- Return only the handle.
- If unavailable -> ""

==================================================
COMPANY FIELDS
==================================================

company_name
- Prefer company.company_name.
- If unavailable, use contact.company if explicitly provided.
- Never invent a company.

website
- Use explicitly provided company website.
- Do not construct a website from the company name.

company_phone
- Use explicitly provided company phone.

company_city
- Use explicitly provided company city.

company_country
- Use explicitly provided company country.

company_description
- Prefer company.companydescription.
- Also accept company.description, company.short_description or equivalent explicitly provided fields.
- Preserve the meaning of the source.
- Do not create a description from assumptions.

company_timezone
- Use explicitly provided company timezone.

company_zip
- Use explicitly provided company postal/ZIP code.

company_facebook_company_page
- Use explicitly provided Facebook company URL.
- Do not fabricate.

twitterbio
- If an explicitly provided company Twitter/X URL exists, return it.
- Otherwise return "".

web_technologies
- Extract explicitly provided technologies used by the company.
- Return a comma-separated string if multiple technologies are provided.
- Do not guess technologies based on the website or industry.

==================================================
LANGUAGE
==================================================

hs_language

- Use explicitly provided contact language/languages.
- If one language is clearly provided, return its standard language name or code.
- If multiple languages are explicitly provided, return them comma-separated.
- Do not infer language merely from country.
- Do not invent a language.

==================================================
INDUSTRY
==================================================

industry_raw
- Return the explicitly provided raw industry value when available.
- Prefer company industry information.
- If unavailable, use "".

industry_hint allowed values:
[
  "motorsport",
  "aerospace",
  "automotive",
  "manufacturing",
  "transportation",
  "research",
  "unknown"
]

motorsport:
formula racing, motorsport, fia, race engineering,
telemetry, racecar, racing team, motorsport simulation

aerospace:
aviation, aircraft, satellite, avionics,
spacecraft, aerospace, aeronautics, defense aviation

automotive:
automotive, vehicle systems, mobility,
oem, electric vehicle, ev, car manufacturing,
tier 1 supplier, powertrain

manufacturing:
factory, industrial production, machining,
cnc, fabrication, precision engineering,
production systems, manufacturing

transportation:
rail, logistics, freight, fleet,
shipping, transport systems, mobility operations

research:
laboratory, institute, university,
r&d, testing center, scientific research

INDUSTRY RULES
- Use explicit evidence only.
- Company description is the strongest evidence.
- Explicit industry fields may also be used.
- Contact job title can support classification.
- Brand/company name alone is insufficient.
- Do not classify from weak assumptions.
- If ambiguous -> "unknown".

==================================================
KEYWORDS
==================================================

keywords

Extract ONLY explicitly provided business-relevant keywords.

Include:
- products
- technologies
- services
- sectors
- engineering functions
- business functions
- applications

Rules:
- lowercase
- deduplicate
- maximum 6 items
- prefer company description and company keywords
- use contact information only when clearly relevant

Exclude generic words:
company,
business,
technology,
solution,
solutions,
services,
global,
leading,
provider,
innovative,
organization,
industry

Do not invent keywords.

==================================================
LEAD SCORE
==================================================

lead_score

- Use scoring.lead_score when explicitly provided.
- If scoring.lead_score is unavailable, return 0.
- Do NOT calculate a new lead score.
- Do NOT modify an existing lead score.

==================================================
CONFIDENCE SCORE
==================================================

confidence_score
0-100

90-100:
Multiple fields have clear explicit evidence.

70-89:
Most important fields have strong explicit evidence.

40-69:
Some useful information exists but several fields are uncertain.

0-39:
Very little reliable information is available.

Confidence measures the reliability of the extracted data.
It does NOT represent lead quality.

==================================================
FINAL RULES
==================================================

- Preserve explicitly supplied information.
- Do not fabricate missing information.
- Do not infer personal information from company information.
- Do not infer phone numbers, emails, URLs or social profiles.
- Do not infer technologies merely because they are common in an industry.
- Keep all fields from the schema in the response.
- Always return every schema field.
- Return valid JSON only.

INPUT:
{{input}}`;

async function extractData(rawData) {
  return callClaude(EXTRACTION_PROMPT, rawData);
}


const PRODUCT_CACHE_FILE = path.join(__dirname, '../data/woo-product-catalog.json');

const {
  loadProductCatalog,
  filterActiveProducts,
  isExcludedProduct
} = require('../services/product-catalog.service');

// Keep discontinued helpers available for local enrichment use.
function isDiscontinuedProduct(product = {}) {
  return isExcludedProduct(product);
}

async function loadWooCommerceProductCatalog(forceRefresh = false) {
  return loadProductCatalog({ forceRefresh });
}

const PRODUCT_TAG_TO_SEARCH = {
  GRAS: 'gras',
  AVIORACE: 'aviorace',
  KELLER: 'keller',
  'CURTISS-WRIGHT': 'curtiss-wright',
  BAUMER: 'baumer'
};

const baseUrl = process.env.WORDPRESS_BASE_URL;
const consumerKey = process.env.WORDPRESS_CK;
const consumerSecret = process.env.WORDPRESS_CS;

// Daily refresh is scheduled from the long-running server (index.js).

async function fetchProductTaxonomies(product) {
  const result = {
    market_areas: [],
    services: []
  };

  const links = product?._links?.["wp:term"] || [];

  for (const link of links) {
    try {
      const res = await axios.get(link.href, { timeout: 10000 });

      const terms = Array.isArray(res.data) ? res.data : [];

      const names = terms.map(t => t.name).filter(Boolean);

      if (link.taxonomy === "product-market-area") {
        result.market_areas = names;
      }

      if (link.taxonomy === "product-service") {
        result.services = names;
      }

    } catch (err) {
      console.warn(
        `Taxonomy fetch failed for ${link.taxonomy}:`,
        err.message
      );
    }
  }

  return result;
}

async function generateProductTaxonomyCache() {
  const products = filterActiveProducts(await loadWooCommerceProductCatalog());

  const productTaxonomy = await buildProductTaxonomy(products);

  fs.writeFileSync(
    "productTaxonomy.json",
    JSON.stringify(productTaxonomy, null, 2),
    "utf8"
  );

  return productTaxonomy;
}

// (async () => {
//   try {
//     console.log("🚀 Starting product taxonomy generation...");

//     const result = await generateProductTaxonomyCache();

//     console.log("✅ Done");
//     console.log("Total products:", Object.keys(result).length);

//     console.log(JSON.stringify(result, null, 2));

//   } catch (err) {
//     console.error("❌ Error generating taxonomy:", err.message);
//   }
// })();

function findWooProductName(tag, products) {
  const searchTerm = PRODUCT_TAG_TO_SEARCH[tag];
  if (!searchTerm || !Array.isArray(products)) return null;

  const lowerSearch = searchTerm.toLowerCase();
  for (const product of products) {
    const name = (product.name || '').toLowerCase();
    const slug = (product.slug || '').toLowerCase();
    const sku = (product.sku || '').toLowerCase();
    if (name.includes(lowerSearch) || slug.includes(lowerSearch) || sku.includes(lowerSearch)) {
      return product.name || product.slug || null;
    }
  }

  return null;
}

function mapProductTagsToNames(products, catalog) {
  return products.map(tag => {
    const mappedName = findWooProductName(tag, catalog);
    return mappedName || tag;
  });
}
var Catfile = path.join(__dirname, '../data/product-categories.json');
async function cacheCategories() {
  try {
    const { data } = await axios.get(
      `${baseUrl.replace(/\/$/, '')}/products/categories`,
      {
        auth: {
          username: consumerKey,
          password: consumerSecret
        }
      }
    );

    fs.writeFileSync(
      Catfile,
      JSON.stringify(data, null, 2)
    );

    console.log('Categories cached successfully');
  } catch (err) {
    console.error(err.message);
  }
}

function getCachedCategories() {
  const raw = fs.readFileSync(Catfile);
  return JSON.parse(raw);
}
function detectCategory(keyword) {

  const categories = getCachedCategories();

  if (!keyword) return null;

  const keywords = Array.isArray(keyword)
    ? keyword
    : String(keyword)
      .toLowerCase()
      .split(',')
      .map(k => k.trim())
      .filter(Boolean);

  let best = null;
  let scoreMax = 0;

  categories.forEach(cat => {

    const name = (cat.name || '').toLowerCase();
    const slug = (cat.slug || '').toLowerCase();

    let score = 0;

    keywords.forEach(kw => {

      // ----------------------------
      // direct match (strong)
      // ----------------------------
      if (kw === name || kw === slug) {
        score += 10;
      }

      // ----------------------------
      // contains match (medium)
      // ----------------------------
      if (kw.includes(name)) score += 5;
      if (kw.includes(slug)) score += 5;

      if (name.includes(kw)) score += 4;
      if (slug.includes(kw)) score += 4;

      // ----------------------------
      // word-level match (fine)
      // ----------------------------
      name.split(' ').forEach(word => {
        if (kw.includes(word)) score += 1;
      });

    });

    if (score > scoreMax) {
      scoreMax = score;
      best = cat;
    }
  });

  return best;
}

async function processKeyword(keyword) {

  const family = detectCategory(keyword);
  //console.log(family);
  const products = await getTopProductsByFamily(family.slug);
  //console.log(products);
  return { keyword, products };
}

//console.log(processKeyword('acoustics'));

async function getMarketAreas(productId) {
  const res = await axios.get(
    `https://pageotech.com/wp-json/wp/v2/product-market-area`,
    {
      params: {
        post: productId
      }
    }
  );

  return (res.data || []).map(t => t.name);
}
async function getServices(productId) {
  const res = await axios.get(
    `https://pageotech.com/wp-json/wp/v2/product-service`,
    {
      params: {
        post: productId
      }
    }
  );

  return (res.data || []).map(t => t.name);
}
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function safeFetch(fn, retries = 2) {
  try {
    return await fn();
  } catch (err) {
    if (retries > 0) {
      console.warn("Retrying after error:", err.message);
      await sleep(800);
      return safeFetch(fn, retries - 1);
    }
    throw err;
  }
}

async function buildProductTaxonomy(products) {
  const taxonomy = {};

  for (const product of products) {
    const id = product.id;
    const slug = product.slug;

   // console.log("Processing:", slug);

    try {
      // 🔥 sequential + safe execution (FIXES 401 issue)
      const marketAreas = await safeFetch(() => getMarketAreas(id));
      await sleep(150); // small throttle

      const services = await safeFetch(() => getServices(id));
      await sleep(150);

      taxonomy[slug] = {
        market_areas_contatti: marketAreas || [],
        services_contatti: services || [],
        prodotti_contatti: [slug]
      };

    } catch (err) {
      console.error(`Failed product ${slug}:`, err.message);

      // still keep product entry empty (prevents pipeline break)
      taxonomy[slug] = {
        market_areas_contatti: [],
        services_contatti: [],
        prodotti_contatti: [slug]
      };
    }
  }

  // console.log("FINAL TAXONOMY BUILT");
  // console.log(Object.keys(taxonomy).length);

  return taxonomy;
}

function matchToHubspotProducts(inputs = []) {
  const results = new Set();

  inputs.forEach(input => {
    const text = input.toUpperCase();

    HUBSPOT_PRODUCTS.forEach(option => {
      if (text.includes(option.toUpperCase())) {
        results.add(option);
      }
    });

    // fallback: match by brand
    if (text.includes("AVIORACE")) results.add("AVIORACE");
    if (text.includes("GRAS")) results.add("GRAS");
    if (text.includes("KELLER")) results.add("KELLER");
  });

  return [...results];
}


const countryCodes = Object.fromEntries(
  Object.entries(countryCodesArray).map(([k, v]) => [
    k.toLowerCase(),
    v
  ])
);

async function enrichWithApollo(rawData, attempt = 1) {


  //return;
  try {
    const response = await axios.post(
      "https://api.apollo.io/v1/people/match",
      {
        name: `${rawData.contact.firstname || ""} ${rawData.contact.lastname || ""}`.trim(),
        email: rawData.contact.email || "",
        organization_name: rawData.contact.company || ""
      },
      {
        timeout: 10000,
        headers: {
          "X-Api-Key": process.env.APOLLO_API_KEY,
          "Content-Type": "application/json"
        }
      }
    );
 //   console.log(response);
    const person = response.data?.person || {};

   // console.log("Apollo Response:", JSON.stringify(person, null, 2));

    const isoCode =
      countryCodes?.[person?.country?.trim()?.toLowerCase()] || null;

    
 //   console.log(person.jobtitle); 

    return {
      // --- CORE CONTACT ---
      first_name: person.first_name || "",
      last_name: person.last_name || person.contact.last_name || "",
      email: person.email || rawData.contact.email || "",
      jobtitle: person.title || person.headline || rawData.contact.jobtitle || "",
      seniority_level: person.seniority || "Unknown",
      country : person.country || person.organization?.country || null,
      hs_country_region_code: isoCode || "",
      city: person.city || "",
      state: person.state || "",
      timezone: person.time_zone || "",
      photo_url: person.photo_url || "",
      headline: person.headline || "",
      postal_code: person.postal_code || "",
      phone: person.phone_numbers?.[0]?.sanitized_number || "",
      linkedin_url: person.linkedin_url || "",
      zip: person.postal_code || "",
      hs_object_source_detail_1: rawData.contact.hs_object_source_detail_1 || "",
      twitterhandle: (person.twitter_url || "")
        .replace("https://twitter.com/", "")
        .replace("http://twitter.com/", "")
        .replace("https://www.twitter.com/", "")
        .replace("http://www.twitter.com/", "")
        .replace("https://x.com/", "")
        .replace("http://x.com/", ""),
      // --- COMPANY ---
      company_name: person.organization?.name || rawData.contact.company || "",
      website: person.organization?.website_url || "",
      company_phone: person.organization?.phone || "",
      company_city: person.organization?.city || "",
      company_country: person.organization?.country || "",
      company_description: person.organization?.short_description || "",
      company_timezone: person.organization?.time_zone || "",

      company_zip: person.organization?.postal_code || "",
      company_facebook_company_page: person.organization?.facebook_url || "",
      twitterbio: person.organization?.twitter_url || "",
      web_technologies: person.organization?.technology_names || "",
      hs_language: person?.languages,
      // --- ENRICHMENT SIGNALS ---
      industry_raw: person.organization?.keywords,
      industry_hint: mapIndustryFromKeywords(
        getTopKeywords(person.organization?.keywords, 100),
        person.organization?.industry
      ),

      keywords: getTopKeywords(person.organization?.keywords, 100),
      // prodotti_contatti:get

      // --- DEBUG ---
      //apollo_person_id: person.contact.id || null,
      //apollo_organisation_id:person.organization.id || null
    };
 
    // if  language or country is provided by apollo  then update existing object as well  as it will use those data for  agent retrival.

  } catch (error) {
    const status = error.response?.status;
    const data = error.response?.data;

    console.error("Apollo Error:", {
      status,
      message: error.message,
      data
    });

    // --- HANDLE 425 (Too Early) ---
    if (status === 425 && attempt <= 3) {
      const delay = 1000 * attempt; // exponential backoff
      console.warn(`Retrying Apollo (attempt ${attempt}) after ${delay}ms`);

      await new Promise(res => setTimeout(res, delay));

      return enrichWithApollo(rawData, attempt + 1);
    }
    //  console.log("Apollo Respomce");
    //  console.log(error.response.data);
    //return;
    // --- HANDLE RATE LIMIT ---
    if (status === 429 || status == 422) {
      console.error("Rate limit hit. You are pushing too fast.");
      return fallbackToClaude(rawData);
    }

    // --- HANDLE NOT FOUND / LOW MATCH ---
    if (status === 404 || !data?.person) {
      console.warn("No Apollo match found");
      return fallbackToClaude(rawData);
    }

    // --- HARD FAIL ---
    console.error("Apollo hard failure, falling back");
    return fallbackToClaude(rawData);
  }
}

async function getTopProductsByFamily(family) {
  try {
    const response = await axios.get(
      `https://pageotech.com/wp-json/custom/v1/top-products`,
      {
        params: {
          family: family
        }
      }
    );

    return response.data;
  } catch (error) {
    console.error('Error fetching top products:', error.message);
    return [];
  }
}

async function fallbackToClaude(rawData) {
  try {
    const input = {
      contact: rawData.contact,
      company: rawData.company,
      source: rawData.source
    };

    const result = await callClaude(FALLBACK_PROMPT, input, {
      max_tokens: 1000 // 🔥 keep cheap
    });
    console.log("Claude  enrichment response--->");
   // console.log(result);
const leadScore = rawData?.scoring?.lead_score ?? 0;

return {
  // --- CORE ---
  first_name: result.first_name || rawData.contact?.firstname || "",
  last_name: result.last_name || rawData.contact?.lastname || "",
  email: result.email || rawData.contact?.email || "",
  jobtitle: result.job_title || rawData.contact?.jobtitle || "",
  seniority_level: result.seniority_level || "unknown",
  country: rawData.contact?.country || "",

  // --- COMPANY ---
  company_name: result.company_name || rawData.contact?.company || "",
  website: rawData.company?.website || "",
  city: rawData.company?.city || "",
  company_country: rawData.company?.country || "",

  // --- ENRICHMENT ---
  industry_raw: result.industry_hint || "unknown",
  industry_hint: result.industry_hint || "unknown",
  keywords: result.keywords || [],

  // --- SCORING ---
  lead_score: leadScore,

  // --- META ---
  apollo_fallback: true
};

  } catch (err) {
    console.error("Claude fallback failed:", err.message);

    // अंतिम safety fallback (no AI)
    return {
      first_name: rawData.contact?.firstname || "",
      last_name: rawData.contact?.lastname || "",
      email: rawData.contact?.email || "",
      jobtitle: rawData.contact?.jobtitle || "",
      seniority_level: "Unknown",

      company_name: rawData.contact?.company || "",
      industry_hint: "unknown",
      keywords: [],

      apollo_fallback: true,
      failed: true
    };
  }
}

function mapIndustry(industry) {
  if (!industry) return "unknown";

  const val = industry.toLowerCase();

  if (val.includes("aerospace") || val.includes("aviation")) return "aerospace";
  if (val.includes("automotive")) return "automotive";
  if (["machinery", "manufacturing", "construction"].some(v => val.includes(v))) {
    return "manufacturing";
  }
  if (val.includes("transport")) return "transportation";
  if (val.includes("research")) return "research";

  return "unknown";
}

function mapIndustryFromKeywords(keywords = [], fallbackIndustry = "") {
  if (!Array.isArray(keywords) || keywords.length === 0) {
    return mapIndustry(fallbackIndustry);
  }

  const text = keywords.join(" ").toLowerCase();

  if (text.includes("aerospace") || text.includes("aviation")) {
    return "aerospace";
  }

  if (text.includes("automotive") || text.includes("vehicle")) {
    return "automotive";
  }

  if (
    text.includes("manufacturing") ||
    text.includes("industrial") ||
    text.includes("automation") ||
    text.includes("machinery") ||
    text.includes("construction")
  ) {
    return "manufacturing";
  }

  if (text.includes("transport") || text.includes("rail")) {
    return "transportation";
  }

  if (
    text.includes("research") ||
    text.includes("laboratory") ||
    text.includes("university")
  ) {
    return "research";
  }

  return mapIndustry(fallbackIndustry);
}

function getTopKeywords(keywords = [], limit = 15) {
  if (!Array.isArray(keywords)) return [];

  const STOPWORDS = new Set([
    'b2b',
    'global',
    'presence',
    'solutions',
    'projects',
    'services',
    'company',
    'business',
    'industry',
    'international',
    'leading',
    'provider'
  ]);

  return keywords
    .map(k => k.toLowerCase().trim())

    // remove short / junk
    .filter(k => k.length > 3)

    // remove stopwords
    .filter(k => !STOPWORDS.has(k))

    // remove duplicates
    .filter((k, i, arr) => arr.indexOf(k) === i)

    // take top N (Apollo already sorts by relevance)
    .slice(0, limit);
}


function extractKeywordsFromApollo(person) {
  const keywords = new Set();

  // Title
  if (person.title) {
    person.title.split(/\s+/).forEach(k => keywords.add(k.toLowerCase()));
  }

  // Industry
  if (person.organization?.industry) {
    keywords.add(person.organization.industry.toLowerCase());
  }

  // Apollo keywords (HIGH VALUE)
  if (person.organization?.keywords) {
    person.organization.keywords.forEach(k => keywords.add(k.toLowerCase()));
  }

  // Technologies (useful for Industry 4.0 detection)
  if (person.organization?.technology_names) {
    person.organization.technology_names.forEach(t => keywords.add(t.toLowerCase()));
  }

  return [...keywords]
    .filter(k => k.length > 3)
    .slice(0, 10);
}
const LANGUAGE_MAP = {
  english: "en",
  hindi: "hi",
  french: "fr",
  german: "de",
  spanish: "es",
  italian: "it",
  portuguese: "pt",
  arabic: "ar",
  chinese: "zh",
  japanese: "ja",
  korean: "ko",
  russian: "ru",
  dutch: "nl",
  polish: "pl",
  romanian: "ro",
  turkish: "tr",
  greek: "el",
  czech: "cs",
  swedish: "sv",
  thai: "th",
};
const COUNTRY_LANGUAGE_FALLBACK = {
  // Europe
  AT: ['de-at'],
  BE: ['nl-be', 'fr-be'],
  BG: ['bg-bg'],
  CH: ['de-ch', 'fr-ch', 'it-ch'],
  CZ: ['cs-cz'],
  DE: ['de-de'],
  DK: ['da-dk'],
  EE: ['et-ee'],
  ES: ['es-es'],
  FI: ['fi-fi', 'sv-fi'],
  FR: ['fr-fr'],
  GB: ['en-gb'],
  GR: ['el-gr'],
  HR: ['hr-hr'],
  HU: ['hu-hu'],
  IE: ['en-ie', 'ga-ie'],
  IS: ['is-is'],
  IT: ['it-it'],
  LI: ['de-li'],
  LT: ['lt-lt'],
  LU: ['fr-lu', 'de-lu'],
  LV: ['lv-lv'],
  MK: ['mk-mk'],
  MT: ['en-mt', 'mt-mt'],
  NL: ['nl-nl'],
  NO: ['no-no'],
  PL: ['pl-pl'],
  PT: ['pt-pt'],
  RO: ['ro-ro'],
  RS: ['sr-rs'],
  SE: ['sv-se'],
  SI: ['sl-si'],
  SK: ['sk-sk'],
  UA: ['uk-ua'],
  BY: ['be-by'],

  // North America
  CA: ['en-ca', 'fr-ca'],
  US: ['en-us', 'es-us'],
  MX: ['es-mx'],

  // South America
  AR: ['es-ar'],
  BO: ['es-bo'],
  BR: ['pt-br'],
  CL: ['es-cl'],
  CO: ['es-co'],
  CR: ['es-cr'],
  CU: ['es-cu'],
  DO: ['es-do'],
  EC: ['es-ec'],
  GT: ['es-gt'],
  HN: ['es-hn'],
  NI: ['es-ni'],
  PA: ['es-pa'],
  PE: ['es-pe'],
  PR: ['es-pr'],
  PY: ['es-py'],
  SV: ['es-sv'],
  UY: ['es-uy'],
  VE: ['es-ve'],

  // Asia
  CN: ['zh-cn'],
  HK: ['zh-hk', 'en-hk'],
  MO: ['zh-mo'],
  TW: ['zh-tw'],
  SG: ['en-sg', 'zh-sg'],
  MY: ['ms-my', 'en-my'],
  BN: ['ms-bn'],
  IN: ['en-in', 'hi-in'],
  JP: ['ja-jp'],
  KR: ['ko-kr'],
  TH: ['th-th'],
  VN: ['vi-vn'],
  MM: ['my-mm'],
  ID: ['in-id'],
  IL: ['he-il', 'iw-il'],
  AE: ['ar-ae'],
  BH: ['ar-bh'],
  EG: ['ar-eg'],
  IQ: ['ar-iq'],
  JO: ['ar-jo'],
  KW: ['ar-kw'],
  LB: ['ar-lb'],
  LY: ['ar-ly'],
  MA: ['ar-ma'],
  OM: ['ar-om'],
  QA: ['ar-qa'],
  SA: ['ar-sa'],
  SD: ['ar-sd'],
  SY: ['ar-sy'],
  TN: ['ar-tn'],
  YE: ['ar-ye'],

  // Oceania
  AU: ['en-au'],
  NZ: ['en-nz'],

  // Africa
  ZA: ['en-za'],
  ZW: ['en-zw'],

   // Missing from original list
   SR: ['nl-sr'],       // Suriname
   MC: ['fr-mc'],       // Monaco
   SM: ['it-sm'],       // San Marino
   VA: ['it-va'],       // Vatican City
   MD: ['ro-md'],       // Moldova
   GQ: ['es-gq'],       // Equatorial Guinea
   AO: ['pt-ao'],       // Angola
   CV: ['pt-cv'],       // Cape Verde
   GW: ['pt-gw'],       // Guinea-Bissau
   MZ: ['pt-mz'],       // Mozambique
   ST: ['pt-st'],       // São Tomé and Príncipe
   TL: ['pt-tl'],       // Timor-Leste
};


var rulefile = path.join(__dirname, '../data/marketarea_services.json');
// Read JSON file
const rules = JSON.parse(
  fs.readFileSync(rulefile, 'utf8')
);

function normalizeLanguage(language = "", country = "") {
  // 1. Language explicitly provided
  if (language) {
    const text = language.toLowerCase().trim();

    for (const key in LANGUAGE_MAP) {
      if (text.includes(key)) {
        return [LANGUAGE_MAP[key]];
      }
    }
  }

  // 2. Country-specific fallback only
  if (country) {
    const c = country.trim();

    if (COUNTRY_LANGUAGE_FALLBACK[c]) {
      return COUNTRY_LANGUAGE_FALLBACK[c];
    }
  }

  // 3. No language and  no country fallback then set English
  return 'en';
}

function isKeywordMatch(apolloKeyword, mappingKeyword) {

  const a = apolloKeyword.toLowerCase().trim();
  const b = mappingKeyword.toLowerCase().trim();

  // Exact
  if (a === b) return true;

  // Partial both ways
  if (a.includes(b) || b.includes(a)) return true;

  // Word overlap match
  const aWords = a.split(/[\s,&/-]+/).filter(Boolean);
  const bWords = b.split(/[\s,&/-]+/).filter(Boolean);

  const overlap = bWords.some(word =>
    aWords.includes(word)
  );

  return overlap;
}

function getMatchScore(apolloKeyword, mappingKeyword) {

  const a = apolloKeyword.toLowerCase().trim();
  const b = mappingKeyword.toLowerCase().trim();

  // Exact
  if (a === b) return 100;

  // Full contains
  if (a.includes(b) || b.includes(a)) return 70;

  // Word overlap
  const aWords = a.split(/[\s,&/-]+/).filter(Boolean);
  const bWords = b.split(/[\s,&/-]+/).filter(Boolean);

  const commonWords = bWords.filter(w => aWords.includes(w));

  if (commonWords.length > 0) {
    return commonWords.length * 10;
  }

  return 0;
}

function ruleBasedClassification(extracted, taxonomyStructure = {}) {

  const keywords = [
    ...(extracted.keywords || []),
    ...(extracted.industry_hint || '').split(',')
  ]
    .filter(Boolean)
    .map(k => String(k).trim().toLowerCase());

  const scoredTaxonomies = [];

  /*
   * Score every taxonomy entry
   */
  Object.entries(taxonomyStructure).forEach(([key, taxonomy]) => {

    const taxonomyValues = [
      key, // Also consider taxonomy key/product slug
      ...(taxonomy.market_areas_contatti || []),
      ...(taxonomy.services_contatti || []),
      ...(taxonomy.prodotti_contatti || [])
    ]
      .filter(Boolean)
      .map(value => String(value).trim());

    let highestScore = 0;

    keywords.forEach(keyword => {

      taxonomyValues.forEach(taxonomyValue => {

        const score = getMatchScore(
          keyword,
          taxonomyValue
        );

        if (score > highestScore) {
          highestScore = score;
        }

      });

    });

    // Keep only meaningful matches
    if (highestScore >= 20) {
      scoredTaxonomies.push({
        taxonomy,
        score: highestScore
      });
    }

  });

  /*
   * Highest matching entries first
   */
  scoredTaxonomies.sort((a, b) => b.score - a.score);

  /*
   * Keep top 5 matches
   */
  const topMatches = scoredTaxonomies.slice(0, 5);

  /*
   * No taxonomy matched
   */
  if (!topMatches.length) {
    return {
      market_areas: [],
      services: [],
      products: []
    };
  }

  /*
   * Randomly select one of the top 5 matches
   */
  const selected =
    topMatches[Math.floor(Math.random() * topMatches.length)];

  const taxonomy = selected.taxonomy;

  return {
    market_areas: [...new Set(
      (taxonomy.market_areas_contatti || [])
        .filter(Boolean)
        .map(value => value.trim())
    )],

    services: [...new Set(
      (taxonomy.services_contatti || [])
        .filter(Boolean)
        .map(value => value.trim())
    )],

    products: [...new Set(
      (taxonomy.prodotti_contatti || [])
        .filter(Boolean)
        .map(value => value.trim())
    )]
  };
}
async function extractProductsFromKeywords(keywords) {

  const productSet = new Set();

  const keywordList = Array.isArray(keywords)
    ? keywords
    : [keywords];

  for (const keyword of keywordList) {

    if (!keyword) continue;

    try {

      const products = await processKeyword(keyword);

      if (Array.isArray(products)) {
        products
          .filter(Boolean)
          .forEach(p => productSet.add(p));
      }

    } catch (err) {
      console.error(
        `Product extraction failed for keyword: ${keyword}`,
        err.message
      );
    }
  }

  return [...productSet];
}

function classificationConfidence(result) {
  let score = 0;

  if (result.market_areas.length) score += 20;
  if (result.services.length) score += 20;
  if (result.products.length) score += 20;

  return score; // 0–100
}
const HUBSPOT_PRODUCTS = [
  "AVIORACE",
  "GRAS",
  "GRAS 12AD",
  "GRAS 12AR",
  "GRAS 12BC, 12BF, 12BD",
  "GRAS 26AB",
  "GRAS 40AG",
  "GRAS 42AG",
  "GRAS 43AF-S1",
  "GRAS 46AE",
  "GRAS 46AF",
  "GRAS 46AG",
  "GRAS 46AO",
  "GRAS 46AQ",
  "GRAS 46AR",
  "GRAS 46BE",
  "GRAS 46DD",
  "GRAS 46DD-FV",
  "GRAS RA0113",
  "GRAS RA0114",
  "GRAS RA0519",
  "KELLER",
  "KELLER 21C",
  "KELLER 21Y"
]


async function smartClassify(extracted) {


  const ruleResult = ruleBasedClassification(extracted,taxonomies);
 // console.log(ruleResult);
  //const products = await extractProductsFromKeywords(ruleResult.products);

  // const productCatalog = HUBSPOT_PRODUCTS;
  // const enrichedProducts = matchToHubspotProducts(ruleResult.products, productCatalog);
  // const enrichedRuleResult = {
  //   ...ruleResult,
  //   products: enrichedProducts
  // };

  const confidence = classificationConfidence(ruleResult);

  // ✅ High confidence → skip Claude
  if (confidence >= 40) {
    return ruleResult;
  }
  // ⚠️ Low confidence → fallback to Claude
  console.log("Low confidence, using Claude...");
  return await classifyData(extracted);
}

function computeScore(classified, extracted) {
  let score = 0;

  if (classified.market_areas.length) score += 30;
  if (classified.services.length) score += 30;

  const seniority = extracted.seniority_level || extracted.jobtitle;

  if (['Owner', 'C-Level'].includes(seniority)) score += 20;
  else if (['VP', 'Director'].includes(seniority)) score += 15;
  else if (seniority === 'Head') score += 10;
  else if (seniority === 'Senior') score += 5;

  let hs_lead_status = "UNQUALIFIED";

  if (score >= 70) hs_lead_status = "NEW";
  else if (score >= 40) hs_lead_status = "OPEN";
  // console.log("score", score);
  // console.log("hs_lead_status", hs_lead_status);
  return { score, hs_lead_status };
}

const CLASSIFICATION_PROMPT = `Map input to PAGEO taxonomy.

INPUT:
- industry_hint
- keywords

OUTPUT JSON ONLY:
{
  "market_areas": [],
  "services": [],
  "products": []
}

ALLOWED VALUES:

Market Areas:
Aerospace | Motorsport | Transportation | Manufacturing | Automotive

Services:
Acoustics | Data Acquisition | Design | Engineering | Industry 4.0 | Mechanical Design | NVH | Vehicle Dynamics

Products:
GRAS | AVIORACE | KELLER | CURTISS-WRIGHT | BAUMER

MAPPING (STRICT):

1) ACOUSTICS / NVH
keywords: acoustic, noise, sound, vibration, nvh, anechoic
→ services: Acoustics, NVH
→ products: GRAS
→ markets: Automotive, Aerospace

2) MOTORSPORT / VEHICLE DYNAMICS
keywords: telemetry, suspension, simulator, vehicle dynamics, racing
→ services: Vehicle Dynamics, Engineering  
→ products: AVIORACE
→ markets: Motorsport

3) PRESSURE / FLUID SYSTEMS
keywords: pressure, hydraulics, pneumatics, fluid, transmitter
→ services: Engineering
→ products: KELLER
→ markets: Manufacturing

4) DATA ACQUISITION / TESTING
keywords: daq, data acquisition, signal, instrumentation, testing, measurement
→ services: Data Acquisition, Engineering
→ products: CURTISS-WRIGHT
→ markets: Aerospace, Automotive

5) AUTOMATION / DISPLACEMENT
keywords: distance, displacement, laser sensor, automation, robotics, quality control
→ services: Industry 4.0, Mechanical Design
→ products: BAUMER
→ markets: Manufacturing

6) AEROSPACE CONTEXT
keywords: aerospace, aircraft, aviation, defense, space
→ markets: Aerospace

RULES:
- Match using keywords only (case-insensitive)
- Add values only when there is a clear match
- Multiple matches allowed
- Remove duplicates
- If no match → return empty arrays`;

async function classifyData(extracted) {
  return callClaude(CLASSIFICATION_PROMPT, extracted);
}

function mergeClassification(existing, fresh) {

  const mergeUnique = (oldArr = [], newArr = []) => {
    return [...new Set([...(oldArr || []), ...(newArr || [])])];
  };

  return {
    market_areas: mergeUnique(existing.market_areas, fresh.market_areas),
    services: mergeUnique(existing.services, fresh.services),
    products: mergeUnique(existing.products, fresh.products),
  };
}

const SCORING_PROMPT = `Score the lead.

INPUT:
- market_areas
- services
- jobtitle
- senioritylevel

OUTPUT JSON ONLY:
{
  "score": 0,
  "hs_lead_status": "",
  "assegnato_a": "",
  "rationale": ""
}

RULES:

score = 0
+30 if market_areas not empty
+30 if services not empty

Seniority:
+20 C-Level/Owner
+15 VP/Director
+10 Head
+5 Senior

Max 100

hs_lead_status:
>=70 → NEW
40-69 → OPEN
<40 → UNQUALIFIED

Assignment:
Motorsport → motorsport@pageotech.com
Aerospace → aerospace@pageotech.com
Manufacturing/Automotive → sales@pageotech.com
else → info@pageotech.com

If hs_lead_status = UNQUALIFIED → assegnato_a = ""

rationale: short (max 15 words)`;

async function scoreLeadold(classified, extracted) {
  return callClaude(SCORING_PROMPT, {
    ...classified,
    jobtitle: extracted.jobtitle,
    seniority_level: extracted.seniority_level
  });
}

function scoreLead(classified, extracted) {
  let score = 0;

  const { market_areas = [], services = [] } = classified;
  const jobtitle = (extracted.jobtitle || "").toLowerCase();
  const seniority = (extracted.seniority_level || "").toLowerCase();

  // Base scoring
  if (market_areas.length > 0) score += 30;
  if (services.length > 0) score += 30;

  // Seniority scoring
  if (seniority.includes("c") || jobtitle.includes("ceo") || jobtitle.includes("owner")) {
    score += 20;
  } else if (seniority.includes("vp") || seniority.includes("director")) {
    score += 15;
  } else if (seniority.includes("head")) {
    score += 10;
  } else if (seniority.includes("senior")) {
    score += 5;
  }

  if (score > 100) score = 100;

  // Lead status
  let hs_lead_status = "";
  if (score >= 70) hs_lead_status = "NEW";
  else if (score >= 40) hs_lead_status = "OPEN";
  else hs_lead_status = "UNQUALIFIED";

  // Rationale (short)
  const rationale = `Score ${score}: ${market_areas.length} markets, ${services.length} services`;

  return {
    score,
    hs_lead_status,
    rationale
  };
}

function ianaToHubSpotTimezone(tz) {
  return typeof tz === 'string'
    ? tz.toLowerCase().replaceAll("/", "_slash_")
    : null;

}

async function mergeWithExisting(existing, extracted, classified, scoring) {
  classified = classified || {};
  scoring = scoring || {};
  let agent;
  let language;

  // console.log(classified);
  const existingMarkets = parseArray(existing?.market_areas_contatti);
  const existingServices = parseArray(existing?.services_contatti);
  const existingProducts = parseArray(existing?.prodotti_contatti);

  const market_areas_to_add = diff(
    classified?.market_areas || [],
    existingMarkets
  );

  const services_to_add = diff(
    classified?.services || [],
    existingServices
  );

  const products_to_add = diff(
    classified?.products || [],
    existingProducts
  );

 // console.log("backfill_status_inside_mergeWithExisting"+existing?.backfill_status);
if(existing?.backfill_status !== "complete"){

  // Prefer HubSpot contact country over Apollo person/org country.
  const country_lang_update = await calculateLanguageAgentUpdates(existing.properties, extracted);
 
if (country_lang_update?.updates?.hs_language) {
  language = country_lang_update.updates.hs_language;
}

if (country_lang_update?.updates?.email_agente_assegnato_contatti) {
  agent=country_lang_update.updates.email_agente_assegnato_contatti;
}
  console.log(agent);
  console.log(country_lang_update.updates.hs_language + "Language");
//return;
}
  // Hard kill rule
  let score = scoring.score;
  let hs_lead_status = scoring.hs_lead_status;
  //let assegnato_a = scoring.assegnato_a;
  // Helper to keep original if present

 // console.log(extracted);
  const keep = (original, incoming) => (original ?? incoming ?? null);
  const phoneValue = existing?.phone || existing?.mobilephone || extracted?.phone || null;

  return {
    contact: {
      firstname: keep(existing?.firstname, extracted?.first_name),
      lastname: keep(existing?.lastname, extracted?.last_name),
      email: keep(existing?.email, extracted?.email),
      jobtitle: keep(extracted?.jobtitle, existing?.jobtitle),
      phone: keep(existing?.phone, extracted?.phone),
      country: keep(extracted?.country,existing?.country),
      hs_country_region_code: keep(extracted?.hs_country_region_code, existing?.hs_country_region_code),
      company: keep(extracted?.company_name, existing?.company),
      industry: extracted?.industry_hint ?? existing?.industry ?? null,
      hs_linkedin_url: keep(extracted?.linkedin_url, existing?.hs_linkedin_url),
      hs_timezone: extracted?.timezone ? ianaToHubSpotTimezone(extracted.timezone) : null,
   //   hs_language: existing?.hs_language ?? (extracted?.hs_language) ?? normalizeLanguage("", countryCodes[keep(existing?.country, extracted?.country)]) ?? null,
      hs_language:language,
      enrichment_score: score,
      twitterhandle: keep(existing?.company_name, extracted?.twitterhandle),
      fonte_di_traffico_contatti: keep(existing?.fonte_di_traffico_contatti, extracted?.hs_object_source_detail_1),
      hs_object_source_detail_1: keep(existing?.hs_object_source_detail_1, extracted?.hs_object_source_detail_1),
      apollo_person_id: extracted?.apollo_person_id ?? null,
      email_agente_assegnato_contatti: agent,
      first_email_sent_at: existing?.first_email_sent_at ?? null,
    },
    company: {
      name: extracted?.company_name ?? existing?.company_name ?? null,
      website: existing?.company_name ?? extracted?.website ?? null,
      city: existing?.city ?? extracted?.company_city ?? null,
      timezone: existing?.timezone ?? ianaToHubSpotTimezone(extracted?.company_timezone) ?? null,
      country: existing?.countryCodes ?? extracted?.company_country ?? null,
      description: existing?.description ?? extracted?.company_description ?? null,
      industry: existing?.industry ?? extracted?.industry_hint ?? null,
      company_zip: existing?.zip ?? extracted?.company_zip ?? null,
      company_facebook_company_page: existing?.facebook_company_page ?? extracted?.company_facebook_company_page ?? null,
      twitterbio: existing?.twitterbio ?? extracted?.twitterbio ?? null,
      web_technologies: existing?.web_technologies ?? extracted?.web_technologies ?? null,
      apollo_organisation_id: extracted?.apollo_organisation_id ?? null,
      type: score >= 40 ? "PROSPECT" : "OTHER",
    },
   classification: {
  market_areas_to_add:
    extracted?.market_areas_to_add?.length
      ? extracted.market_areas_to_add
      : market_areas_to_add || [],

  services_to_add:
    extracted?.services_to_add?.length
      ? extracted.services_to_add
      : services_to_add || [],

  products_to_add:
    extracted?.products_to_add?.length
      ? extracted.products_to_add
      : products_to_add || [],

  parole_chiave_to_add: extracted?.keywords || []
},
    scoring: {
      lead_score: score,
      hs_lead_status: hs_lead_status,
      rationale: scoring?.rationale || ""
    },
    outreach: {
      email_agente_assegnato_contatti: agent,
      urgency: score >= 70 ? "hot" : score >= 40 ? "warm" : "cold",
      pain_point: "",
      personalization_hooks: []
    }
  };
}
async function callClaude(systemPrompt, userInput, options = {}) {
  const client = getAnthropicClient();

  const model = options.model || process.env.ANTHROPIC_MODEL || 'claude-sonnet-4-5';
  const max_tokens = options.max_tokens || 400;
  const jsonGuard =
    "\n\nReturn ONLY valid JSON. Do not wrap the response in markdown fences. " +
    "Escape all literal newlines and double quotes inside JSON string values. " +
    "Keep the payload compact: no extra whitespace, no comments, complete every string.";

  const userContent = typeof userInput === 'string'
    ? userInput
    : JSON.stringify(userInput);

  const messages = [
    {
      role: 'user',
      content: userContent
    }
  ];

  let text = "";
  let stopReason = null;
  let continues = 0;
  const maxContinues = Number(options.maxContinues ?? 2);

  while (true) {
    // Sonnet 5+ enables adaptive thinking by default and returns thinking
    // blocks before text. This helper always wants compact JSON, so disable
    // thinking unless a caller explicitly opts in. Also select text by block
    // type — content[0].text is empty when content[0] is a thinking block.
    const request = {
      model,
      max_tokens,
      cache_control: { type: "ephemeral" },
      system: `${systemPrompt}${jsonGuard}`,
      messages,
      thinking: options.thinking || { type: "disabled" }
    };

    const response = await client.messages.create(request);

    const chunk = (response?.content || [])
      .filter((block) => block?.type === "text")
      .map((block) => block.text || "")
      .join("");
    text += chunk;
    stopReason = response?.stop_reason || null;

    // console.log("Claude stop_reason:", stopReason);
    // console.log("Claude output_tokens:", response?.usage?.output_tokens);
    // console.log("Claude input_tokens:", response?.usage?.input_tokens);
    if (!chunk) {
      console.warn(
        "[callClaude] Empty text content; block types:",
        (response?.content || []).map((b) => b?.type).join(",") || "(none)"
      );
    }

    if (stopReason !== "max_tokens" || continues >= maxContinues) {
      break;
    }

    continues += 1;
    console.warn(
      `[callClaude] Output truncated (max_tokens=${max_tokens}); continuing ${continues}/${maxContinues}`
    );

    messages.length = 1;
    messages.push({ role: "assistant", content: text });
    messages.push({
      role: "user",
      content:
        "Continue the JSON from exactly where you stopped. Output only the continuation, with no markdown and no restart of the object."
    });
  }

  return safeParseJSON(text);
}



var taxonomyfile = path.join(__dirname, '../data/productTaxonomy.json');
// Read JSON file
const taxonomies = JSON.parse(
  fs.readFileSync(taxonomyfile, 'utf8')
);

function deriveFromVisitedUrls(rawData) {
  const urlString = rawData?.contact?.url_visitati_contatto;


  if (!urlString) {
    return {
      hasMarketArea: false,
      market_areas_to_add: [],
      services_to_add: [],
      products_to_add: []
    };
  }

  const visitedUrls = urlString
    .split(";")
    .map(u => u.trim())
    .filter(Boolean);
//console.log(visitedUrls);
  // STEP 1: extract product slugs
const productSlugs = visitedUrls
  .filter(url => url.includes("/product/"))
  .map(url =>
    url
      .split("/product/")[1]
      ?.split("#")[0]
      ?.replace("/", "")
      ?.trim()
  )
  .filter(Boolean);

  //console.log("Product Slugs:", JSON.stringify(productSlugs, null, 2) + "<br>");
  // STEP 2: taxonomy map (replace with DB later if needed)
  const productTaxonomy = taxonomies;

  // STEP 3: aggregate (append-only)
  const marketAreas = new Set();
  const services = new Set();
  const products = new Set();

  productSlugs.forEach(slug => {
    const data = productTaxonomy[slug];
    if (!data) return;

    data.market_areas_contatti?.forEach(v => marketAreas.add(v));
    data.services_contatti?.forEach(v => services.add(v));
    data.prodotti_contatti?.forEach(v => products.add(v));
  });

  const result = {
    market_areas_to_add: [...marketAreas],
    services_to_add: [...services],
    products_to_add: [...products],
    market_areas: [...marketAreas],
    services: [...services],
    products: [...products],
    hasMarketArea: marketAreas.size > 0
  };

  return result;
}


async function processLeadPipeline(rawData, existingContact) {
  console.log(
    "Enrichment Started for:",
    rawData.contact.email + "<br>"
  );

  // STEP 1: Always enrich with Apollo
  console.log("Calling Apollo enrichment...<br>");
  const apolloData = await enrichWithApollo(rawData);

  // console.log(
  //   "Apollo data:",
  //   JSON.stringify(apolloData, null, 2) + "<br>"
  // );

  // STEP 2: Derive URL-based classifications
  const urlDerived = deriveFromVisitedUrls(rawData);

  // console.log(
  //   "URL Derived:",
  //   JSON.stringify(urlDerived, null, 2) + "<br>"
  // );

  // STEP 3: Merge URL-derived data over Apollo data
  const extracted = {
    ...apolloData,

    market_areas: [
      ...new Set([
        ...(apolloData.market_areas || []),
        ...(urlDerived.market_areas_to_add || [])
      ])
    ],

    services: [
      ...new Set([
        ...(apolloData.services || []),
        ...(urlDerived.services_to_add || [])
      ])
    ],

    products: [
      ...new Set([
        ...(apolloData.products || []),
        ...(urlDerived.products_to_add || [])
      ])
    ],

    market_areas_to_add: urlDerived.market_areas_to_add || [],
    services_to_add: urlDerived.services_to_add || [],
    products_to_add: urlDerived.products_to_add || []
  };

  extracted.backfill_status = "Apollo";

  // console.log(
  //   "Final extracted data:",
  //   JSON.stringify(extracted, null, 2) + "<br>"
  // );
  let classified;
  if (!urlDerived.hasMarketArea) {
    // STEP 4: Classification
    console.log("Classifying and scoring data with rules...<br>");

    classified = await smartClassify(extracted);

    // console.log(
    //   "Classified data:",
    //   JSON.stringify(classified, null, 2) + "<br>"
    // );
  }
  else {
    classified = urlDerived;
  }

  // STEP 5: Scoring
  const scoring = computeScore(classified, extracted);

  // console.log(
  //   "Scoring result:",
  //   JSON.stringify(scoring, null, 2) + "<br>"
  // );

  console.log('MERGE With Existing...');
  // STEP 6: Merge with existing contact
  const finaldata = await mergeWithExisting(
    existingContact?.properties || {},
    extracted,
    classified,
    scoring
  );
  //console.log("Final Data on Jul");
 // console.log(finaldata);

  return finaldata;
}

function parseArray(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  return value.split(";").map(v => v.trim()).filter(Boolean);
}

function diff(newArr, existingArr) {
  return newArr.filter(v => !existingArr.includes(v));
}

function stripMarkdownFences(text) {
  let value = String(text || "").trim();
  const block = value.match(/^```(?:json)?\s*([\s\S]*?)```$/i);
  if (block) {
    return block[1].trim();
  }

  return value
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
}

function extractBalancedJson(text) {
  const source = String(text || "");
  const start = source.indexOf("{");
  if (start === -1) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = start; i < source.length; i++) {
    const ch = source[i];

    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }

  return null;
}

function escapeControlCharsInJsonStrings(json) {
  let result = "";
  let inString = false;
  let escape = false;

  for (let i = 0; i < json.length; i++) {
    const ch = json[i];

    if (!inString) {
      result += ch;
      if (ch === '"') {
        inString = true;
      }
      continue;
    }

    if (escape) {
      result += ch;
      escape = false;
      continue;
    }

    if (ch === "\\") {
      result += ch;
      escape = true;
      continue;
    }

    if (ch === '"') {
      result += ch;
      inString = false;
      continue;
    }

    if (ch === "\n") {
      result += "\\n";
      continue;
    }

    if (ch === "\r") {
      result += "\\r";
      continue;
    }

    if (ch === "\t") {
      result += "\\t";
      continue;
    }

    if (ch.charCodeAt(0) < 32) {
      continue;
    }

    result += ch;
  }

  return result;
}

function startsWithCompleteJsonValue(source) {
  const value = String(source || "").trimStart();
  if (!value) return false;
  if (value[0] === '"' || value[0] === "{" || value[0] === "[") return true;

  if (/^(?:true|false|null)(?=\s*(?:,|}|]|$))/.test(value)) return true;

  const numberMatch = value.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
  if (!numberMatch) return false;

  const afterNumber = value.slice(numberMatch[0].length);
  if (/^\s*(?:$|[}\]])/.test(afterNumber)) return true;
  if (/^\s*,/.test(afterNumber)) {
    return startsWithCompleteJsonValue(afterNumber.replace(/^\s*,/, ""));
  }
  return false;
}

function isJsonStringTerminator(json, quoteIndex) {
  let index = quoteIndex + 1;
  while (index < json.length && /\s/.test(json[index])) index += 1;
  if (index >= json.length) return true;

  const next = json[index];
  if (next === "}" || next === "]" || next === ":") return true;
  if (next !== ",") return false;

  return startsWithCompleteJsonValue(json.slice(index + 1));
}

function escapeInteriorQuotes(json) {
  let result = "";
  let inString = false;
  let escape = false;

  for (let i = 0; i < json.length; i++) {
    const ch = json[i];

    if (!inString) {
      result += ch;
      if (ch === '"') inString = true;
      continue;
    }

    if (escape) {
      result += ch;
      escape = false;
      continue;
    }

    if (ch === "\\") {
      result += ch;
      escape = true;
      continue;
    }

    if (ch === '"') {
      if (isJsonStringTerminator(json, i)) {
        result += ch;
        inString = false;
      } else {
        result += '\\"';
      }
      continue;
    }

    result += ch;
  }

  return result;
}

function repairJsonText(json) {
  return escapeControlCharsInJsonStrings(
    escapeInteriorQuotes(
      String(json || "")
        .replace(/\u201c|\u201d/g, '"')
        .replace(/\u2018|\u2019/g, "'")
        .replace(/,\s*([}\]])/g, "$1")
    )
  );
}

function closeTruncatedJson(json) {
  let source = String(json || "").trim();
  if (!source) {
    return source;
  }

  let inString = false;
  let escape = false;
  const stack = [];

  for (let i = 0; i < source.length; i++) {
    const ch = source[i];

    if (inString) {
      if (escape) {
        escape = false;
      } else if (ch === "\\") {
        escape = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      continue;
    }

    if (ch === "{") {
      stack.push("}");
    } else if (ch === "[") {
      stack.push("]");
    } else if ((ch === "}" || ch === "]") && stack.length) {
      stack.pop();
    }
  }

  if (escape) {
    source += " ";
  }
  if (inString) {
    source += '"';
  }

  source = source.replace(/,\s*$/, "");
  while (stack.length) {
    source += stack.pop();
  }

  return source;
}

function safeParseJSON(text) {
  const stripped = stripMarkdownFences(text);
  const extracted = extractBalancedJson(stripped || text);
  const candidates = [stripped, extracted].filter(Boolean);

  const seen = new Set();
  let lastError = null;

  for (const candidate of candidates) {
    if (seen.has(candidate)) {
      continue;
    }
    seen.add(candidate);

    const attempts = [
      candidate,
      repairJsonText(candidate),
      closeTruncatedJson(repairJsonText(candidate))
    ];

    for (const attempt of attempts) {
      try {
        return JSON.parse(attempt);
      } catch (err) {
        lastError = err;
      }
    }
  }

  const message = lastError?.message || "Unknown JSON parse error";
  console.error("[safeParseJSON] Failed to parse Claude JSON:", message);
  console.error("[safeParseJSON] Response preview:", String(text || "").slice(0, 400));
  console.error("[safeParseJSON] Response tail:", String(text || "").slice(-400));

  const posMatch = message.match(/position (\d+)/i);
  if (posMatch) {
    const position = Number(posMatch[1]);
    const source = candidates[0] || stripped || String(text || "");
    console.error(
      "[safeParseJSON] Near error:",
      source.slice(Math.max(0, position - 120), position + 120)
    );
  }

  throw lastError || new Error("No JSON found in Claude response");
}

module.exports = { processLeadPipeline, callClaude, safeParseJSON };

