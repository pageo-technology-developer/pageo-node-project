const axios = require("axios");
const fs = require("fs");
const path = require('path');
require("dotenv").config({ path: path.resolve(__dirname, "../../.env") });
const {
    stripHtml,
    extractListItems,
    renderListItems
} = require("./template.service");
const {
    CATALOG_PATH,
    isExcludedProduct,
    filterActiveProducts,
    readCatalogFromDisk,
    onCatalogUpdated
} = require("./product-catalog.service");

const baseUrl = process.env.WORDPRESS_BASE_URL;
const consumerKey = process.env.WORDPRESS_CK;
const consumerSecret = process.env.WORDPRESS_CS;
const TAXONOMY_PATH = path.join(__dirname, "../data/productTaxonomy.json");

const MARKET_AREA_APPLICATIONS = {
    Aerospace: "Aerospace and avionics systems",
    Automotive: "Automotive testing and vehicle dynamics",
    Manufacturing: "Industrial manufacturing and factory automation",
    Motorsport: "Motorsport and high-performance vehicle systems",
    Transportation: "Transportation and heavy-vehicle equipment"
};

class WordpressService {

    constructor() {
        this.api = axios.create({
            baseURL: baseUrl,
            timeout: 30000
        });
        this._catalogBySlug = null;
        this._catalogMtimeMs = 0;
        this._fullCatalogBySlug = null;
        this._fullCatalogById = null;
        this._fullCatalogMtimeMs = 0;
        this._taxonomyBySlug = null;

        onCatalogUpdated(() => {
            this.invalidateCatalogCache();
        });
    }

    invalidateCatalogCache() {
        this._catalogBySlug = null;
        this._catalogMtimeMs = 0;
        this._fullCatalogBySlug = null;
        this._fullCatalogById = null;
        this._fullCatalogMtimeMs = 0;
    }

    loadTaxonomy() {
        if (this._taxonomyBySlug) {
            return this._taxonomyBySlug;
        }

        const map = new Map();

        try {
            if (fs.existsSync(TAXONOMY_PATH)) {
                const taxonomy = JSON.parse(fs.readFileSync(TAXONOMY_PATH, "utf8"));
                for (const [slug, entry] of Object.entries(taxonomy)) {
                    map.set(slug, entry);
                }
            }
        } catch (err) {
            console.warn("Unable to load productTaxonomy.json:", err.message);
        }

        this._taxonomyBySlug = map;
        return map;
    }

    getTaxonomyForSlug(slug) {
        return this.loadTaxonomy().get(this.getSlug(slug)) || null;
    }

    loadCatalog() {
        let mtimeMs = 0;
        try {
            if (fs.existsSync(CATALOG_PATH)) {
                mtimeMs = fs.statSync(CATALOG_PATH).mtimeMs;
            }
        } catch (_) {
            mtimeMs = 0;
        }

        if (this._catalogBySlug && this._catalogMtimeMs === mtimeMs) {
            return this._catalogBySlug;
        }

        const map = new Map();
        const products = filterActiveProducts(readCatalogFromDisk());

        for (const product of products) {
            if (product?.slug) {
                map.set(product.slug, product);
            }
        }

        this._catalogBySlug = map;
        this._catalogMtimeMs = mtimeMs;
        return map;
    }

    getProductFromCatalog(slug) {
        return this.loadCatalog().get(this.getSlug(slug)) || null;
    }

    loadFullCatalog() {
        let mtimeMs = 0;
        try {
            if (fs.existsSync(CATALOG_PATH)) {
                mtimeMs = fs.statSync(CATALOG_PATH).mtimeMs;
            }
        } catch (_) {
            mtimeMs = 0;
        }

        if (this._fullCatalogBySlug && this._fullCatalogMtimeMs === mtimeMs) {
            return {
                bySlug: this._fullCatalogBySlug,
                byId: this._fullCatalogById
            };
        }

        const bySlug = new Map();
        const byId = new Map();
        const products = readCatalogFromDisk();

        for (const product of products) {
            if (product?.slug) {
                bySlug.set(product.slug, product);
            }
            if (product?.id) {
                byId.set(product.id, product);
            }
        }

        this._fullCatalogBySlug = bySlug;
        this._fullCatalogById = byId;
        this._fullCatalogMtimeMs = mtimeMs;

        return { bySlug, byId };
    }

    getProductFromFullCatalog(slug) {
        return this.loadFullCatalog().bySlug.get(this.getSlug(slug)) || null;
    }

    findEligibleRelatedProduct(product) {
        const relatedIds = product?.upsell_ids || product?.related_ids || [];
        if (!relatedIds.length) {
            return null;
        }

        const { byId } = this.loadFullCatalog();

        for (const id of relatedIds) {
            const related = byId.get(id);
            if (this.isEmailEligibleProduct(related)) {
                return related;
            }
        }

        return null;
    }

    async fetchProductById(id) {
        const response = await this.api.get(`/products/${id}`, {
            params: this.getAuthParams()
        });

        return response.data;
    }

    async resolveEligibleProduct(product, originalSlug) {
        if (this.isEmailEligibleProduct(product)) {
            return product;
        }

        const relatedFromCatalog = this.findEligibleRelatedProduct(product);
        if (relatedFromCatalog) {
            console.warn(
                `Product "${originalSlug}" excluded; using related product "${relatedFromCatalog.slug}"`
            );
            return relatedFromCatalog;
        }
        const candidateIds = [
            ...(product?.upsell_ids || []),
            ...(product?.related_ids || [])
        ];
        for (const id of (candidateIds)) {
            try {
                const related = await this.fetchProductById(id);
                if (this.isEmailEligibleProduct(related)) {
                    console.warn(
                        `Product "${originalSlug}" excluded; using related product "${related.slug}"`
                    );
                    return related;
                }
            } catch (err) {
                console.warn(`Unable to fetch related product id ${id}:`, err.message);
            }
        }

        throw new Error(`Product excluded from outreach: ${originalSlug}`);
    }

    isEmailEligibleProduct(product) {
        return Boolean(product) && !isExcludedProduct(product);
    }

    getAuthParams(extra = {}) {
        return {
            consumer_key: consumerKey,
            consumer_secret: consumerSecret,
            ...extra
        };
    }

    parseMultiValue(value, separator = ";") {
        if (!value) {
            return [];
        }

        if (Array.isArray(value)) {
            return value.map(item => String(item).trim()).filter(Boolean);
        }

        return String(value)
            .split(separator)
            .map(item => item.trim())
            .filter(Boolean);
    }

    getSlug(urlOrSlug) {
        return String(urlOrSlug)
            .replace(/\/$/, "")
            .split("/")
            .pop();
    }

    async getProductBySlug(slug) {
        const normalizedSlug = this.getSlug(slug);
        const cached = this.getProductFromCatalog(normalizedSlug);

        if (cached) {
            return cached;
        }

        const fromFullCatalog = this.getProductFromFullCatalog(normalizedSlug);
        if (fromFullCatalog) {
            return this.resolveEligibleProduct(fromFullCatalog, normalizedSlug);
        }

        const response = await this.api.get("/products", {
            params: this.getAuthParams({ slug: normalizedSlug })
        });

        if (!response.data.length) {
            throw new Error(`Product not found: ${normalizedSlug}`);
        }

        return this.resolveEligibleProduct(response.data[0], normalizedSlug);
    }

    async getAgentByEmail(email) {
        const response = await this.api.get("https://pageotech.com/wp-json/custom/v1/agent", {
            params: {
                email,
                ...this.getAuthParams()
            }
        });
    
        if (!response.data) {
            throw new Error(`Agent not found: ${email}`);
        }
   // console.log(response.data);
        return response.data;
    }

    async getProduct(urlOrSlug) {
        const slug = this.getSlug(urlOrSlug);
        return this.getProductBySlug(slug);
    }

    extractProductSlugsFromContact(contact) {
        const props = contact?.properties || contact;
        const slugs = new Set();

        this.parseMultiValue(props.prodotti_contatti).forEach(slug => slugs.add(slug));

        this.parseMultiValue(props.url_visitati_contatto).forEach(url => {
            if (url.includes("/product/")) {
                slugs.add(this.getSlug(url));
            }
        });

        return [...slugs];
    }

    async getProductsFromContact(contact) {
        const slugs = this.extractProductSlugsFromContact(contact);

        const results = await Promise.all(
            slugs.map(async slug => {
                try {
                    return await this.getProductBySlug(slug);
                } catch (err) {
                    console.warn(`Unable to fetch WooCommerce product "${slug}":`, err.message);
                    return null;
                }
            })
        );

        return results.filter(Boolean);
    }

    getMetaValue(product, key) {
        const entry = (product.meta_data || []).find(item => item.key === key);
        return entry?.value || "";
    }

    escapeHtml(value) {
        return String(value || "")
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;");
    }

    /**
     * Pull label/value technical specs from WooCommerce HTML that is not only
     * <li> lists — many products (e.g. KELLER 21Y) store ranges/power/output as
     * <strong>Label:</strong> value<br /> lines in description.
     */
    extractSpecificationPairsFromHtml(html) {
        const pairs = [];
        const seen = new Set();

        const pushPair = (label, value) => {
            const cleanLabel = String(label || "")
                .replace(/\s+/g, " ")
                .trim()
                .replace(/[:：]\s*$/, "");
            const cleanValue = String(value || "").replace(/\s+/g, " ").trim();
            if (!cleanLabel || !cleanValue) {
                return;
            }
            if (cleanLabel.length > 120 || cleanValue.length > 500) {
                return;
            }
            const key = `${cleanLabel.toLowerCase()}|${cleanValue.toLowerCase()}`;
            if (seen.has(key)) {
                return;
            }
            seen.add(key);
            pairs.push({ label: cleanLabel, value: cleanValue });
        };

        const parseLine = (line, { allowUnlabeled = false } = {}) => {
            const text = String(line || "").replace(/\s+/g, " ").trim();
            if (!text || text.length < 3) {
                return;
            }

            const colonMatch = text.match(/^(.{2,120}?)[:：]\s*(.+)$/);
            if (colonMatch) {
                pushPair(colonMatch[1], colonMatch[2]);
                return;
            }

            // Only short unlabeled technical bullets (from <li>), not prose paragraphs.
            if (
                allowUnlabeled &&
                text.length <= 160 &&
                (/[\d±%°]/.test(text) || /\b(bar|vdc|ma|mm|fs)\b/i.test(text))
            ) {
                pushPair("Specification", text);
            }
        };

        // Prefer explicit list items when present.
        extractListItems(html).forEach((item) =>
            parseLine(item, { allowUnlabeled: true })
        );

        // Also parse paragraph / <br> / <strong>Label:</strong> value layouts.
        const normalized = String(html || "")
            .replace(/&nbsp;/gi, " ")
            .replace(/<\/(p|div|h\d|li|tr)>/gi, "\n")
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/td>\s*<td[^>]*>/gi, ": ")
            .replace(/<\/th>\s*<td[^>]*>/gi, ": ")
            .replace(/<\/?(strong|b|em|span|u)[^>]*>/gi, "")
            .replace(/<[^>]+>/g, " ")
            .replace(/[ \t]+\n/g, "\n")
            .replace(/\n{2,}/g, "\n");

        normalized
            .split(/\n/)
            .map((line) => line.replace(/\s+/g, " ").trim())
            .filter(Boolean)
            .forEach((line) => parseLine(line, { allowUnlabeled: false }));

        return pairs;
    }

    buildSpecificationItems(product) {
        const items = [];
        const seenLabels = new Set();

        const addItem = (label, value) => {
            const cleanLabel = String(label || "").replace(/\s+/g, " ").trim();
            const cleanValue = String(value || "").replace(/\s+/g, " ").trim();
            if (!cleanLabel || !cleanValue) {
                return;
            }
            const key = cleanLabel.toLowerCase();
            // Prefer first rich description value; attributes can still add new labels.
            if (seenLabels.has(key)) {
                return;
            }
            seenLabels.add(key);
            items.push({ label: cleanLabel, value: cleanValue });
        };

        // Full product copy first — this is where site pages often put ranges,
        // outputs, accuracy, temperature, etc. when Woo attributes are sparse.
        this.extractSpecificationPairsFromHtml(product.description).forEach(
            (pair) => addItem(pair.label, pair.value)
        );

        // Short description sometimes carries compact technical headlines.
        this.extractSpecificationPairsFromHtml(product.short_description).forEach(
            (pair) => addItem(pair.label, pair.value)
        );

        (product.attributes || []).forEach((attribute) => {
            const options = (attribute.options || [])
                .map((option) => String(option || "").trim())
                .filter(Boolean);
            if (!options.length) {
                return;
            }
            addItem(attribute.name, options.join(", "));
        });

        if (product.weight) {
            addItem("Weight", String(product.weight));
        }

        if (product.dimensions) {
            const { length, width, height } = product.dimensions;
            if (length || width || height) {
                addItem(
                    "Dimensions (L x W x H)",
                    `${length || "-"} x ${width || "-"} x ${height || "-"}`
                );
            }
        }

        const productCode =
            this.getMetaValue(product, "product_code") ||
            this.getMetaValue(product, "_product_code");
        if (
            productCode &&
            !/^field_/i.test(String(productCode)) &&
            String(productCode).length <= 64
        ) {
            addItem("Product code", String(productCode));
        }

        return items;
    }

    buildSpecificationRows(product) {
        return this.buildSpecificationItems(product)
            .map(
                (item) =>
                    `<tr><td>${this.escapeHtml(item.label)}</td><td>${this.escapeHtml(item.value)}</td></tr>`
            )
            .join("\n");
    }

   buildFeatureItems(product) {
    const features = [];

    (product.brands || []).forEach(brand =>
        features.push({
            label: brand,
            value: brand.name
        })
    );

    (product.tags || []).forEach(tag =>
        features.push({
            label:"feature",
            value: tag.name
        })
    );

    const seoDescription = this.getMetaValue(product, "rank_math_description");
    if (seoDescription) {
        features.push({
            label: "description",
            value: seoDescription
        });
    }

    if (!features.length) {
        const shortText = stripHtml(product.short_description);
        if (shortText) {
            features.push({
                label: "description",
                value: shortText
            });
        }
    }

    return features;
}

    extractApplicationsFromText(text) {
        const plain = stripHtml(text)
            .replace(/&#\d+;/g, " ")
            .replace(/&[a-z]+;/gi, " ")
            .replace(/\s+/g, " ")
            .trim();
        if (!plain) {
            return [];
        }

        const match = plain.match(
            /typical applications?\s*[:\-–]\s*([\s\S]+?)(?:\.(?:\s|$)|$)/i
        );
        if (!match) {
            return [];
        }

        return match[1]
            .split(/[,;•·…]|\band\b/i)
            .map(item => item.replace(/\betc\.?\b/gi, "").replace(/\s+/g, " ").trim())
            .filter(item => item.length > 2 && item.length < 120 && !/^&/.test(item));
    }

    buildApplicationItemsFromMarketAreas(product) {
        const taxonomy = this.getTaxonomyForSlug(product.slug);
        const areas = taxonomy?.market_areas_contatti || [];

        return areas
            .map(area => MARKET_AREA_APPLICATIONS[area] || area)
            .filter(Boolean);
    }

    /**
     * Real-world applications for datasheets — never WooCommerce category names.
     * Priority: explicit "Typical applications" copy → market-area use cases.
     */
    buildApplicationItems(product) {
        const fromCopy = [
            ...this.extractApplicationsFromText(product.short_description),
            ...this.extractApplicationsFromText(product.description)
        ];

        const uniqueFromCopy = [...new Set(fromCopy)];
        if (uniqueFromCopy.length) {
            return uniqueFromCopy;
        }

        const fromMarkets = this.buildApplicationItemsFromMarketAreas(product);
        if (fromMarkets.length) {
            return fromMarkets;
        }

        return [];
    }

    mapProductForTemplate(product) {
        const image = product.images?.[0]?.src || "";
        const descriptionHtml = product.description || "";
        const shortDescription = stripHtml(product.short_description);
        const descriptionText = stripHtml(descriptionHtml);
        const features = this.buildFeatureItems(product);
        const applicationItems = this.buildApplicationItems(product);

        return {
            id: product.id,
            slug: product.slug,
            name: product.name,
            permalink: product.permalink,
            sku: product.sku || "",
            price: product.price || "",
            type: product.type || "",
            stock_status: product.stock_status || "",
            title: product.name || "",
            short_description: shortDescription,
            description: descriptionText || shortDescription,
            image,
            features: renderListItems(features),
            applications: renderListItems(applicationItems),
            application_items: applicationItems,
            specification_items: this.buildSpecificationItems(product),
            specifications: this.buildSpecificationRows(product),
            attributes: (product.attributes || []).map((attribute) => ({
                name: attribute.name,
                options: attribute.options || []
            })),
            raw: product
        };
    }

    async getTemplateDataFromContact(contact) {
        const products = await this.getProductsFromContact(contact);
        return products
            .filter((product) => this.isEmailEligibleProduct(product))
            .map(product => this.mapProductForTemplate(product));
    }
}

module.exports = new WordpressService();
