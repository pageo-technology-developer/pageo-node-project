const fs = require("fs");
const path = require("path");
const mime = require("mime-types");
const {
    getDatasheetLabels,
    getQuotationLabels,
    getNotoSansFontStack,
    getGoogleFontsHref,
    getDocumentDir,
    resolveLanguageCode,
    translateSpecificationLabel
} = require("./language.service");

const TEMPLATES_DIR = path.join(__dirname, "templatesattachments");
const ASSETS_DIR = path.join(__dirname, "assets");

function stripHtml(html) {
    return String(html || "")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function extractListItems(html) {
    const items = [];
    const pattern = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let match;

    while ((match = pattern.exec(html || ""))) {
        const text = stripHtml(match[1]);
        if (text) {
            items.push(text);
        }
    }

    return items;
}

function renderListItems(items) {
    if (!items) {
        return "";
    }

    // Convert a single string/object into an array
    if (!Array.isArray(items)) {
        items = [items];
    }

    return items
        .map(item => {
            if (item == null) {
                return "";
            }

            // Simple string
            if (typeof item === "string") {
                return `<li>${item}</li>`;
            }

            // Object
            const title =
                item.title ||
                item.name ||
                item.product ||
                item.label ||
                "";

            const description =
                item.reason ||
                item.description ||
                item.summary ||
                "";

            return `<li>${
                description
                    ? `<strong>${title}</strong> – ${description}`
                    : title
            }</li>`;
        })
        .filter(Boolean)
        .join("\n");
}

function normalizeTranslatedList(value) {
    if (!value) {
        return [];
    }

    if (Array.isArray(value)) {
        return value
            .map(item => {
                if (item == null) return "";
                if (typeof item === "string") return item.trim();
                return String(
                    item.title ||
                    item.name ||
                    item.label ||
                    item.description ||
                    item
                ).trim();
            })
            .filter(Boolean);
    }

    if (typeof value !== "string") {
        return [String(value)];
    }

    const trimmed = value.trim();
    if (!trimmed) {
        return [];
    }

    // Preserve explicit HTML lists if provided by the model.
    if (/<li[\s>]/i.test(trimmed)) {
        return extractListItems(trimmed);
    }

    return trimmed
        .split(/\r?\n|[;•]/)
        .map(item => item.replace(/^[-*]\s*/, "").trim())
        .filter(Boolean);
}

function resolveDatasheetApplications({ product, ai = {} }) {
    const translated = normalizeTranslatedList(
        ai.productTranslation?.applications ||
        ai.applications ||
        ai.application_list ||
        []
    );

    if (translated.length) {
        return renderListItems(translated);
    }

    // Fall back to WordPress source applications for this product slug.
    if (Array.isArray(product.application_items) && product.application_items.length) {
        return renderListItems(product.application_items);
    }

    return product.applications || "";
}

function getNestedValue(source, keyPath) {
    return keyPath.split(".").reduce((value, key) => {
        if (value == null) {
            return undefined;
        }

        return value[key];
    }, source);
}

function loadTemplate(templateName) {
    const templatePath = path.join(TEMPLATES_DIR, templateName);

    if (!fs.existsSync(templatePath)) {
        throw new Error(`Template not found: ${templateName}`);
    }

    return fs.readFileSync(templatePath, "utf8");
}

function loadTemplateStylesheet() {
    const cssPath = path.join(TEMPLATES_DIR, "pageo.css");

    if (!fs.existsSync(cssPath)) {
        return "";
    }

    return fs.readFileSync(cssPath, "utf8");
}

function inlineStylesheet(html) {
    const css = loadTemplateStylesheet();

    if (!css) {
        return html;
    }

    return html.replace(
        /<link[^>]*href=["']pageo\.css["'][^>]*>/i,
        `<style>${css}</style>`
    );
}

function mergeTemplate(html, variables) {
    return html.replace(/\{\{([^}]+)\}\}/g, (_, keyPath) => {
        const value = getNestedValue(variables, keyPath.trim());
        return value == null ? "" : String(value);
    });
}

function getAssetFilePath(filename) {
    const filePath = path.join(ASSETS_DIR, filename);
    return fs.existsSync(filePath) ? filePath : null;
}

function loadAssetAsDataUri(filename) {
    const filePath = getAssetFilePath(filename);
    if (!filePath) {
        return null;
    }

    const buffer = fs.readFileSync(filePath);
    const mimeType = mime.lookup(filePath) || "image/png";
    return `data:${mimeType};base64,${buffer.toString("base64")}`;
}

function buildInlineLogo() {
    return loadAssetAsDataUri("logo.png") || "";
}

function escapeHtml(value) {
    return String(value || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function localizeSpecificationHtml(html, languageOrLabels) {
    let output = String(html || "");
    if (!output.trim()) {
        return "";
    }

    // Accept either a language string or the legacy labels object.
    const language =
        typeof languageOrLabels === "string"
            ? languageOrLabels
            : languageOrLabels?.language || "";

    return output.replace(
        /<tr>\s*<td>([\s\S]*?)<\/td>\s*<td>([\s\S]*?)<\/td>\s*<\/tr>/gi,
        (_, labelCell, valueCell) => {
            const labelText = stripHtml(labelCell)
                .replace(/&amp;/gi, "&")
                .replace(/\s+/g, " ")
                .trim();
            const translated = translateSpecificationLabel(labelText, language);
            return `<tr><td>${escapeHtml(translated)}</td><td>${valueCell}</td></tr>`;
        }
    );
}

function hasDatasheetListContent(html = "") {
    const value = String(html || "").trim();
    if (!value) {
        return false;
    }

    return /<li[\s>]/i.test(value) || Boolean(stripHtml(value));
}

function hasDatasheetTextContent(text = "") {
    return Boolean(stripHtml(text));
}

function hasDatasheetTableContent(html = "") {
    const value = String(html || "").trim();
    if (!value) {
        return false;
    }

    return /<tr[\s>]/i.test(value);
}

function buildDatasheetSection({
    title = "",
    content = "",
    wrapper = "paragraph",
    pageBreakBefore = false,
    className = "",
    tableHead = ""
} = {}) {
    const body = String(content || "").trim();
    const hasContent =
        wrapper === "list"
            ? hasDatasheetListContent(body)
            : wrapper === "table"
              ? hasDatasheetTableContent(body)
              : hasDatasheetTextContent(body);

    if (!hasContent) {
        return "";
    }

    const classAttr = className ? ` class="${className}"` : "";
    const pageBreak = pageBreakBefore ? '<div class="page-break"></div>' : "";
    let inner = "";

    switch (wrapper) {
        case "list":
            inner = `<ul>\n${body}\n</ul>`;
            break;
        case "table":
            inner = `<table>\n${tableHead}${body}\n</table>`;
            break;
        default:
            inner = `<p>\n${body}\n</p>`;
            break;
    }

    return `${pageBreak}<section${classAttr}>\n<h2>${title}</h2>\n${inner}\n</section>`;
}

function buildDatasheetMergeData({ product, ai = {}, customer = {}, language = "" } = {}) {
    const companyName =
        customer.company ||
        customer.company_name ||
        "your company";
    const languageInput =
        language ||
        ai.language ||
        customer.language ||
        customer.hs_language ||
        "";
    const labels = getDatasheetLabels(languageInput);
    const applicationsHtml = resolveDatasheetApplications({ product, ai });
    const specificationsHtml = localizeSpecificationHtml(
        product.specifications || "",
        languageInput
    );
    const personalizedIntro = ai.personalized_intro || ai.intro || "";
    const customerBenefitsHtml = renderListItems(
        ai.customer_benefits || ai.customerBenefits || []
    );
    const recommendedProductsHtml = renderListItems(
        ai.recommended_products || ai.recommendedProducts || []
    );
    const cta = ai.cta || "";

    const sections = {
        applications: buildDatasheetSection({
            title: labels.applications,
            content: applicationsHtml,
            wrapper: "list"
        }),
        technical_specifications: buildDatasheetSection({
            title: labels.technicalSpecifications,
            content: specificationsHtml,
            wrapper: "table",
            pageBreakBefore: true,
            tableHead: `<thead>\n<tr>\n<th>${labels.parameter}</th>\n<th>${labels.value}</th>\n</tr>\n</thead>\n`
        }),
        personalized: buildDatasheetSection({
            title: `${labels.recommendedFor} ${companyName}`,
            content: personalizedIntro,
            wrapper: "paragraph",
            pageBreakBefore: true,
            className: "personalized"
        }),
        business_benefits: buildDatasheetSection({
            title: labels.businessBenefits,
            content: customerBenefitsHtml,
            wrapper: "list"
        }),
        recommended_products: buildDatasheetSection({
            title: labels.complementaryProducts || labels.recommendedProducts,
            content: recommendedProductsHtml,
            wrapper: "list",
            pageBreakBefore: true
        }),
        next_steps: buildDatasheetSection({
            title: labels.nextSteps,
            content: cta,
            wrapper: "paragraph"
        })
    };

    return {
        document: {
            fontFamily: getNotoSansFontStack(languageInput),
            language: resolveLanguageCode(languageInput),
            dir: getDocumentDir(languageInput),
            fontsHref: getGoogleFontsHref(languageInput)
        },
        company: {
            logo: buildInlineLogo(),
            tagline: labels.companyTagline
        },
        product: {
           title:
        ai.productTranslation?.title ||
        product.title ||
        "",

    short_description:
        ai.productTranslation?.short_description ||
        product.short_description ||
        "",

            description: product.description || "",
            image: product.image || "",
            features: product.features || "",
            applications: resolveDatasheetApplications({ product, ai }),
            specifications: localizeSpecificationHtml(
                product.specifications || "",
                languageInput
            )
        },
        customer: {
            company: companyName,
            firstname: customer.firstname || "",
            lastname: customer.lastname || "",
            email: customer.email || ""
        },
        ai: {
            personalized_intro: ai.personalized_intro || ai.intro || "",
            customer_benefits: renderListItems(
                ai.customer_benefits || ai.customerBenefits || []
            ),
            recommended_products: renderListItems(
                ai.recommended_products || ai.recommendedProducts || []
            ),
            cta: ai.cta || ""
        },
        labels: {
            overview: labels.overview,
            key_features: labels.keyFeatures,
            applications: labels.applications,
            technical_specifications: labels.technicalSpecifications,
            recommended_for: labels.recommendedFor,
            business_benefits: labels.businessBenefits,
            recommended_products: labels.complementaryProducts || labels.recommendedProducts,
            complementary_products: labels.complementaryProducts || labels.recommendedProducts,
            next_steps: labels.nextSteps,
            parameter: labels.parameter,
            value: labels.value,
            weight: labels.weight,
            dimensions: labels.dimensions,
            brand: labels.brand,
            description: labels.description,
            features: labels.features
        },
        sections
    };
}

function formatCatalogPrice(price) {
    if (price == null) return "";
    const raw = String(price).trim();
    if (!raw) return "";
    return raw;
}

function normalizeTextLines(value) {
    return String(value || "")
        .split(/\r?\n/)
        .map(line => stripHtml(line).trim())
        .filter(Boolean);
}

function renderPlainLines(lines = []) {
    return lines
        .filter(Boolean)
        .map(line => `<div>${escapeHtml(line)}</div>`)
        .join("\n");
}

function formatQuotationDate(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
        return "";
    }

    return [
        String(date.getDate()).padStart(2, "0"),
        String(date.getMonth() + 1).padStart(2, "0"),
        date.getFullYear()
    ].join("/");
}

function formatQuotationAmount(value, currency = "") {
    if (value == null || value === "") {
        return "";
    }

    const raw = String(value).trim();
    const parsed = Number(raw.replace(",", "."));
    const amount = Number.isFinite(parsed)
        ? parsed.toLocaleString("de-DE", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        })
        : escapeHtml(raw);
    const suffix = currency ? ` ${escapeHtml(currency)}` : "";

    return `${amount}${suffix}`;
}

function buildQuotationProductRows(products = [], labels = {}) {
    const rows = (Array.isArray(products) ? products : [])
        .map((item) => {
            if (!item) return "";
            if (typeof item === "string") {
                const text = stripHtml(item);
                if (!text) return "";
                return `<tr><td>${escapeHtml(text)}</td><td></td><td class="price-cell"></td><td></td></tr>`;
            }

            const name = stripHtml(
                item.name || item.title || item.product || item.label || ""
            );
            const sku = stripHtml(item.sku || item.code || "");
            const price = formatCatalogPrice(item.price || item.unit_price || "");
            const notes = stripHtml(item.notes || item.note || item.description || "");

            if (!name && !sku && !price) {
                return "";
            }

            return `<tr>
<td>${escapeHtml(name)}</td>
<td>${escapeHtml(sku)}</td>
<td class="price-cell">${escapeHtml(price || labels.priceOnRequest || "")}</td>
<td>${escapeHtml(notes)}</td>
</tr>`;
        })
        .filter(Boolean)
        .join("\n");

    return rows;
}

function buildQuotationMergeData({
    quotation = {},
    customer = {},
    language = "",
    products = []
} = {}) {
    const languageInput =
        language ||
        quotation.language ||
        customer.language ||
        customer.hs_language ||
        "";
    const labels = getQuotationLabels(languageInput);
    const companyName =
        customer.company ||
        customer.company_name ||
        "";
    const contactName = [customer.firstname, customer.lastname]
        .filter(Boolean)
        .join(" ")
        .trim();

    const recommended =
        quotation.recommended_products ||
        quotation.recommendedProducts ||
        products ||
        [];

        const vatno=quotation.vat || "";
    const lineItems = Array.isArray(quotation.line_items) ? quotation.line_items : [];
    const currency = quotation.currency || "";
    const money = (value) => formatQuotationAmount(value, currency);
    const offerDate = formatQuotationDate(quotation.date || new Date());
    const referenceCode = quotation.reference_code || "";
    const customerLines = [
        companyName,
        ...normalizeTextLines(
            quotation.billing_details ||
            customer.billing_details ||
            customer.address ||
            customer.customer_address ||
            ""
        ),
        vatno
    ].filter(Boolean);
    if (!customerLines.length && contactName) {
        customerLines.push(contactName);
    }
    if (!customerLines.length && customer.email) {
        customerLines.push(customer.email);
    }
    const fAoName = contactName || customer.attention || "";
    const rightReferenceRows = [
        ["Nr. Offer:", referenceCode],
        ["Date:", offerDate],
        [
            "Our Ref:",
            quotation.our_ref ||
                (quotation.version ? `${referenceCode} Rev.${Math.max(Number(quotation.version) - 1, 0)}` : referenceCode)
        ],
        ["Your Ref:", quotation.your_ref || quotation.customer_reference || "Email"],
        ["Of:", formatQuotationDate(quotation.customer_reference_date || quotation.date || new Date())]
    ];
    const productRows = lineItems.length
        ? lineItems
            .map((item, index) => {
                const material = item.sku || item.product_name || "";
                const description = item.sku && item.product_name && item.product_name !== item.sku
                    ? `<div class="line-description">${escapeHtml(item.product_name)}</div>`
                    : "";
                const delivery = item.delivery_time || item.delivery_terms || quotation.delivery_terms || "";

                return `<tr>
<td class="pos-cell">${(index + 1) * 10}</td>
<td class="qty-cell">${escapeHtml(item.quantity != null && item.quantity !== "" ? String(Number(item.quantity)) : "")}</td>
<td class="material-cell">${escapeHtml(material)}${description}</td>
<td class="money-cell">${money(item.unit_price)}</td>
<td class="delivery-cell">${escapeHtml(delivery)}</td>
<td class="money-cell total-cell">${money(item.line_total)}</td>
</tr>`;
            })
            .join("\n")
        : buildQuotationProductRows(recommended, labels);
    const intro = stripHtml(quotation.introduction || quotation.intro || "");
    const notes = stripHtml(quotation.notes || "");
    const pricingNote = stripHtml(
        quotation.pricing_note || quotation.pricingNote || ""
    );
    const disclaimer = stripHtml(quotation.disclaimer || "");

    const preparedBits = [];
    if (companyName) preparedBits.push(companyName);
    if (contactName) preparedBits.push(contactName);
    const preparedLine = preparedBits.length
        ? `${labels.preparedFor}: ${preparedBits.join(" · ")}`
        : labels.quotation;
    const referenceLine = [
        quotation.reference_code ? `Ref. ${quotation.reference_code}` : "",
        quotation.date ? `Date ${quotation.date}` : ""
    ].filter(Boolean).join(" · ");

    const sections = {
        introduction: intro
            ? `<section class="quote-intro"><h2>${labels.introduction}</h2><p>${escapeHtml(intro)}</p></section>`
            : "",
        products: productRows
            ? `<section>
<table class="quote-table">
<thead>
<tr>
${lineItems.length
    ? `<th>Pos.</th><th>Qty</th><th>Material</th><th>Price ${escapeHtml(currency)}</th><th>Delivery time</th><th>Tot. ${escapeHtml(currency)}</th>`
    : `<th>${labels.product}</th><th>${labels.sku}</th><th>${labels.price}</th><th>${labels.notes}</th>`}
</tr>
</thead>
<tbody>
${productRows}
</tbody>
</table>
${lineItems.length ? `<div class="totals">
<div><span>Total Value</span><strong>${money(quotation.subtotal)}</strong></div>
<div><span>Discount</span><strong>${money(quotation.discount_total)}</strong></div>
<div><span>VAT</span><strong>${money(quotation.tax_total)}</strong></div>
${Number(quotation.shipping_amount || 0) ? `<div><span>Shipping</span><strong>${money(quotation.shipping_amount)}</strong></div>` : ""}
<div class="grand-total"><span>Total Value + VAT ${escapeHtml(currency)}</span><strong>${money(quotation.grand_total)}</strong></div>
</div>` : ""}
</section>`
            : "",
        commercial: [
            quotation.payment_terms ? `<div><span>Payment:</span><strong>${escapeHtml(quotation.payment_terms)}</strong></div>` : "",
            quotation.incoterms ? `<div><span>INCOTERMS:</span><strong>${escapeHtml(quotation.incoterms)}</strong></div>` : "",
            quotation.delivery_terms ? `<div><span>Delivery:</span><strong>${escapeHtml(quotation.delivery_terms)}</strong></div>` : "",
            quotation.offer_validity ? `<div><span>Offer validity:</span><strong>${escapeHtml(quotation.offer_validity)}</strong></div>` : "",
            quotation.warranty ? `<div><span>Warranty</span><strong>${escapeHtml(quotation.warranty)}</strong></div>` : ""
        ].filter(Boolean).join(""),
        notes: notes
            ? `<section class="quote-note"><h2>${labels.notes}</h2><p>${escapeHtml(notes)}</p></section>`
            : "",
        pricing_note: pricingNote
            ? `<section class="quote-note"><h2>${labels.pricingNote}</h2><p>${escapeHtml(pricingNote)}</p></section>`
            : "",
        disclaimer: disclaimer
            ? `<section class="quote-disclaimer"><h2>${labels.disclaimer}</h2><p>${escapeHtml(disclaimer)}</p></section>`
            : ""
    };

    return {
        document: {
            fontFamily: getNotoSansFontStack(languageInput),
            language: resolveLanguageCode(languageInput),
            dir: getDocumentDir(languageInput),
            fontsHref: getGoogleFontsHref(languageInput)
        },
        quotation: {
            title: quotation.title || labels.quotation,
            reference_code: referenceCode,
            date: offerDate,
            city_date: quotation.city_date || `Tallinn, ${offerDate}`,
            right_references: rightReferenceRows
                .map(([label, value]) => `<div><span>${escapeHtml(label)}</span><strong>${escapeHtml(value || "")}</strong></div>`)
                .join("\n"),
            bank_details: renderPlainLines(normalizeTextLines(quotation.bank_details || [
                "PAGEO OÜ",
                "",
                "<b>Bank Account</b>:",
                "<b>Account to</b>: PAGEO OÜ",
                "<b>Bank</b>: Wise Europe SA",
                "<b>IBAN</b>: BE30967525075211",
                "<b>BIC(SWIFT)</b>: TRWIBEB1XXX"
            ].join("\n")))
        },
        customer: {
            company: companyName,
            name: contactName,
            email: customer.email || "",
            prepared_line: preparedLine,
            details: renderPlainLines(customerLines),
            fao: fAoName,
            fao_line: fAoName ? `FAO: ${escapeHtml(fAoName)}` : "",
            email_line: customer.email ? `Email: ${escapeHtml(customer.email)}` : ""
        },
        labels: {
            prepared_for: labels.preparedFor,
            introduction: labels.introduction,
            recommended_products: labels.recommendedProducts,
            notes: labels.notes,
            pricing_note: labels.pricingNote,
            disclaimer: labels.disclaimer,
            product: labels.product,
            sku: labels.sku,
            price: labels.price
        },
        sections
    };
}

module.exports = {
    TEMPLATES_DIR,
    ASSETS_DIR,
    stripHtml,
    extractListItems,
    renderListItems,
    loadTemplate,
    loadTemplateStylesheet,
    inlineStylesheet,
    mergeTemplate,
    buildInlineLogo,
    getAssetFilePath,
    loadAssetAsDataUri,
    buildDatasheetMergeData,
    buildQuotationMergeData
};
