const path = require("path");
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
const axios = require('axios');

const HS_BASE = 'https://api.hubapi.com';
const WP_BASE = process.env.WORDPRESS_BASE_URL;

const HUBSPOT_TOKEN = process.env.HUBSPOT_ACCESS_TOKEN;
const WP_CONSUMER_KEY = process.env.WORDPRESS_CK;
const WP_CONSUMER_SECRET = process.env.WORDPRESS_CS;
console.log(WP_CONSUMER_KEY + WP_CONSUMER_SECRET);
const COMPANY_OBJECT = 'companies';
const CONTACT_OBJECT = 'contacts';

const COMPANY_PROPERTY = 'marchi_di_interesse_aziende';
const CONTACT_PROPERTY = 'prodotti_contatti';

async function hsFetch(path, options = {}) {
  try {
    const response = await axios({
      url: `${HS_BASE}${path}`,
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${HUBSPOT_TOKEN}`,
        'Content-Type': 'application/json',
        ...(options.headers || {})
      },
      data: options.body
        ? JSON.parse(options.body)
        : undefined
    });

    return response.data;
  } catch (err) {
    console.error('HubSpot API Error');

    if (err.response) {
      console.error('Status:', err.response.status);
      console.error('Data:', err.response.data);
    }

    throw err;
  }
}

async function wpFetch(path, params = {}) {
  try {
    const response = await axios({
      url: `${WP_BASE}${path}`,
      method: 'GET',
      params: {
        consumer_key: WP_CONSUMER_KEY,
        consumer_secret: WP_CONSUMER_SECRET,
        ...params
      }
    });

    return response.data;
  } catch (err) {
    console.error('WooCommerce API Error');

    if (err.response) {
      console.error('Status:', err.response.status);
      console.error('Data:', err.response.data);
    }

    throw err;
  }
}

function slugifyOptionValue(label) {
  return String(label)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 250);
}

async function getAllWooProducts() {
  const all = [];
  let page = 1;

  while (true) {
    console.log(`Fetching WooCommerce products page ${page}...`);

    const products = await wpFetch('/products', {
      per_page: 100,
      page,
      status: 'publish'
    });

    console.log(`Received ${products.length} products`);

    if (!products.length) break;

    all.push(...products);

    if (products.length < 100) break;

    page++;
  }

  console.log(`Total products fetched: ${all.length}`);

  return all;
}

async function getAllWooProductsData() {
  const products = await getAllWooProducts();

  const mapped = products
    .filter(p => p.name && p.slug)
    .map(p => ({
      label: p.name.trim(),
      value: p.slug.trim()
    }));

  // remove duplicates by slug
  const unique = Array.from(
    new Map(mapped.map(item => [item.value, item])).values()
  );

  return unique.sort((a, b) =>
    a.label.localeCompare(b.label)
  );
}

async function getProperty(objectType, propertyName) {
  return hsFetch(`/crm/v3/properties/${objectType}/${propertyName}`);
}

function validateCheckboxEnumerationProperty(property) {
  if (
    property.type !== 'enumeration' ||
    property.fieldType !== 'checkbox'
  ) {
    throw new Error(
      `Property ${property.name} must be enumeration + checkbox`
    );
  }
}

function buildMissingOptions(existingOptions, products) {
  const existingLabels = new Set(
    (existingOptions || []).map(opt =>
      String(opt.label).trim().toLowerCase()
    )
  );

  const usedValues = new Set(
    (existingOptions || []).map(opt => opt.value)
  );

  const missing = [];

  for (const product of products) {
    const label = product.label;
    const value = product.value;

    const key = label.toLowerCase();

    if (existingLabels.has(key)) continue;

    let finalValue = value;
    let suffix = 2;

    while (
      usedValues.has(finalValue) ||
      missing.some(o => o.value === finalValue)
    ) {
      finalValue = `${value}_${suffix++}`;
    }

    usedValues.add(finalValue);

    missing.push({
      label,
      value: finalValue,
      displayOrder: -1,
      hidden: false
    });
  }

  return missing;
}


async function updatePropertyOptions(
  objectType,
  propertyName,
  missingOptions
) {
  if (!missingOptions.length) {
    console.log(`No new options for ${propertyName}`);
    return;
  }

  console.log(
    `Adding ${missingOptions.length} options to ${objectType}.${propertyName}`
  );

  const property = await getProperty(objectType, propertyName);

  validateCheckboxEnumerationProperty(property);

  const updatedOptions = [
    ...(property.options || []),
    ...missingOptions
  ];

  await hsFetch(`/crm/v3/properties/${objectType}/${propertyName}`, {
    method: 'PATCH',
    body: JSON.stringify({
      options: updatedOptions
    })
  });

  console.log(`Updated ${objectType}.${propertyName}`);
}

async function syncWooProductsToHubSpot() {
  console.log('Starting WooCommerce → HubSpot sync');

  const products = await getAllWooProductsData();

console.log(`Unique products found: ${products.length}`);
  // Company property
  const companyProperty = await getProperty(
    COMPANY_OBJECT,
    COMPANY_PROPERTY
  );

  const companyMissing = buildMissingOptions(
    companyProperty.options,
    products
  );

  await updatePropertyOptions(
    COMPANY_OBJECT,
    COMPANY_PROPERTY,
    companyMissing
  );

  // Contact property
  const contactProperty = await getProperty(
    CONTACT_OBJECT,
    CONTACT_PROPERTY
  );

  const contactMissing = buildMissingOptions(
    contactProperty.options,
    products
  );
 
  await updatePropertyOptions(
    CONTACT_OBJECT,
    CONTACT_PROPERTY,
    contactMissing
  );

  console.log('Sync completed successfully');
}

syncWooProductsToHubSpot().catch(err => {
  console.error('Fatal Error:', err.message);
});