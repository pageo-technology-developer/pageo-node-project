const wordpressService = require("../wordpress.service");
const { buildDatasheetMergeData, stripHtml } = require("../template.service");
const {
  getDatasheetLabels,
  translateSpecificationLabel
} = require("../language.service");
const {
  createPdfDocument,
  collectPdfBuffer,
  applyHeaderFooter,
  writeHeading,
  writeParagraph,
  writeBulletList,
  writeKeyValueTable,
  writePanel,
  fetchImageBuffer,
  normalizeList,
  writePdfText,
  fontRegular,
  fontBold,
  MARGIN_LEFT,
  CONTENT_WIDTH,
  COLORS
} = require("./pdfkit.helpers");

async function resolveProduct(document, fallbackProducts = []) {
  const slug =
    document.productSlug || document.slug || fallbackProducts[0]?.slug;

  if (!slug) {
    throw new Error("No product slug provided for datasheet generation.");
  }

  const cachedProduct = fallbackProducts.find((product) => product.slug === slug);
  if (cachedProduct) {
    return cachedProduct;
  }

  const catalogProduct = wordpressService.getProductFromCatalog(slug);
  if (catalogProduct) {
    return wordpressService.mapProductForTemplate(catalogProduct);
  }

  const wooProduct = await wordpressService.getProductBySlug(slug);
  return wordpressService.mapProductForTemplate(wooProduct);
}

function generatePdfFilename(product, customer) {
  const date = new Date();
  const formattedDate = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join(".");

  const productName = (product.title || product.slug || "PRODUCT")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  const customerName =
    `${customer?.firstname || ""}-${customer?.lastname || ""}`
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "CUSTOMER";

  return `${productName}-${customerName}-${formattedDate}.pdf`;
}

function resolveApplications(product, ai = {}) {
  const translated = normalizeList(
    ai.productTranslation?.applications || ai.applications || ai.application_list
  );
  if (translated.length) {
    return translated;
  }

  if (Array.isArray(product.application_items) && product.application_items.length) {
    return product.application_items.map((item) => String(item).trim()).filter(Boolean);
  }

  return normalizeList(stripHtml(product.applications || ""));
}

function resolveSpecificationRows(product, language = "") {
  const items = Array.isArray(product.specification_items)
    ? product.specification_items
    : [];

  return items
    .map((item) => ({
      label: translateSpecificationLabel(item.label || "", language) || item.label || "",
      value: item.value || ""
    }))
    .filter((item) => item.label || item.value);
}

function resolveBenefits(ai = {}) {
  return normalizeList(ai.customer_benefits || ai.customerBenefits || []);
}

function resolveRecommendedProducts(ai = {}) {
  return normalizeList(ai.recommended_products || ai.recommendedProducts || []);
}

async function generateDatasheet(document, options = {}) {
  const customer = options.customer || {};
  const fallbackProducts = options.wordpressProducts || [];
  const product = await resolveProduct(document, fallbackProducts);
  const ai = document.datasheet || document.ai || document;

  const productTranslation = {
    ...(ai.productTranslation || {}),
    ...(document.productTranslation || {})
  };

  if (
    !productTranslation.applications &&
    (document.applications || ai.applications)
  ) {
    productTranslation.applications =
      document.applications || ai.applications;
  }

  const language =
    options.language ||
    document.language ||
    ai.language ||
    customer.hs_language ||
    "";

  const mergeData = buildDatasheetMergeData({
    product,
    ai: {
      ...ai,
      productTranslation
    },
    customer,
    language
  });

  const title =
    productTranslation.title || mergeData.product.title || product.title || "";
  const shortDescription =
    productTranslation.short_description ||
    mergeData.product.short_description ||
    product.short_description ||
    "";
  const applications = resolveApplications(product, {
    ...ai,
    productTranslation
  });
  const specifications = resolveSpecificationRows(product, language);
  const benefits = resolveBenefits(ai);
  const recommended = resolveRecommendedProducts(ai);
  const personalizedIntro = stripHtml(
    ai.personalized_intro || ai.intro || ""
  );
  const cta = stripHtml(ai.cta || "");
  const companyName =
    customer.company || customer.company_name || "your company";
  // Use localized datasheet labels directly so every section title
  // matches the PDF language (not English fallbacks from key mismatches).
  const labels = getDatasheetLabels(language);
  const imageBuffer = await fetchImageBuffer(product.image || "");

  const doc = createPdfDocument({
    title: title || "PAGEO Datasheet",
    language,
    top: 95,
    bottom: 70
  });
  const pdfPromise = collectPdfBuffer(doc);

  doc.y = 95;

  const heroTop = doc.y;
  const textWidth = imageBuffer ? CONTENT_WIDTH - 210 : CONTENT_WIDTH;

  doc.font(fontBold(doc)).fontSize(20).fillColor(COLORS.blue);
  writePdfText(doc, title, MARGIN_LEFT, heroTop, {
    width: textWidth,
    align: "left",
    language
  });

  if (shortDescription) {
    doc.moveDown(0.4);
    doc.font(fontRegular(doc)).fontSize(10).fillColor(COLORS.text);
    writePdfText(doc, stripHtml(shortDescription), MARGIN_LEFT, doc.y, {
      width: textWidth,
      align: "left",
      lineGap: 2,
      language
    });
  }

  const textBottom = doc.y;

  if (imageBuffer) {
    try {
      doc.image(imageBuffer, MARGIN_LEFT + textWidth + 20, heroTop, {
        fit: [190, 190],
        align: "center",
        valign: "top"
      });
    } catch (err) {
      console.warn("[datasheet] product image skipped:", err.message);
    }
  }

  doc.y = Math.max(textBottom, heroTop + (imageBuffer ? 160 : 0)) + 16;

  if (applications.length) {
    writeHeading(doc, labels.applications);
    writeBulletList(doc, applications);
  }

  if (specifications.length) {
    writeHeading(doc, labels.technicalSpecifications);
    writeKeyValueTable(doc, specifications, [
      labels.parameter,
      labels.value
    ]);
  }

  if (personalizedIntro) {
    writePanel(
      doc,
      `${labels.recommendedFor} ${companyName}`,
      personalizedIntro
    );
  }

  if (benefits.length) {
    writeHeading(doc, labels.businessBenefits);
    writeBulletList(doc, benefits);
  }

  if (recommended.length) {
    writeHeading(
      doc,
      labels.complementaryProducts || labels.recommendedProducts
    );
    writeBulletList(doc, recommended);
  }

  if (cta) {
    writeHeading(doc, labels.nextSteps);
    writeParagraph(doc, cta);
  }

  applyHeaderFooter(doc, { kind: "datasheet" });
  doc.end();

  const pdfBuffer = await pdfPromise;

  let filename = document.filename || generatePdfFilename(product, customer);
  if (!/\.pdf$/i.test(filename)) {
    filename = `${filename}.pdf`;
  }

  return {
    filename,
    mimeType: "application/pdf",
    buffer: pdfBuffer
  };
}

module.exports = {
  generateDatasheet
};
