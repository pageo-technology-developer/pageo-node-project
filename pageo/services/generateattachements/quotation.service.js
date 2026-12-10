const { buildQuotationMergeData, stripHtml } = require("../template.service");
const {
  createPdfDocument,
  collectPdfBuffer,
  applyHeaderFooter,
  ensureSpace,
  startContentPage,
  writeHeading,
  writeParagraph,
  fontRegular,
  fontBold,
  MARGIN_LEFT,
  CONTENT_WIDTH,
  COLORS,
  PAGE_WIDTH,
  PAGE_HEIGHT,
  MARGIN_RIGHT,
  QUOTATION_CONTENT_BOTTOM
} = require("./pdfkit.helpers");

function generateQuotationFilename(quotation, customer) {
  const date = new Date();
  const formattedDate = [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
  ].join(".");

  const title = (quotation?.title || "PAGEO-Quotation")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  const customerName =
    `${customer?.firstname || ""}-${customer?.lastname || ""}`
      .replace(/[^a-zA-Z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "CUSTOMER";

  return `${title}-${customerName}-${formattedDate}.pdf`;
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
    : raw;
  const suffix = currency ? ` ${currency}` : "";
  return `${amount}${suffix}`;
}

function normalizeTextLines(value) {
  return String(value || "")
    .split(/\r?\n/)
    .map((line) => stripHtml(line).trim())
    .filter(Boolean);
}

function drawTwoColumnTop(doc, leftLines, rightRows) {
  const leftWidth = CONTENT_WIDTH - 245 - 40;
  const rightWidth = 245;
  const startY = doc.y;
  const leftX = MARGIN_LEFT;
  const rightX = PAGE_WIDTH - MARGIN_RIGHT - rightWidth;

  doc.font(fontBold(doc)).fontSize(10).fillColor(COLORS.black);
  doc.text("CUSTOMER:", leftX, startY);
  doc.text("DETAILS:", rightX, startY);

  let leftY = startY + 16;
  doc.font(fontRegular(doc)).fontSize(10).fillColor(COLORS.black);
  for (const line of leftLines) {
    doc.text(line, leftX, leftY, { width: leftWidth });
    leftY = doc.y + 2;
  }

  let rightY = startY + 16;
  for (const [label, value] of rightRows) {
    doc.font(fontBold(doc)).fontSize(10).fillColor(COLORS.black);
    doc.text(label, rightX, rightY, { width: 82 });
    doc.font(fontRegular(doc)).fontSize(10);
    doc.text(String(value || ""), rightX + 90, rightY, {
      width: rightWidth - 90
    });
    rightY = Math.max(rightY + 14, doc.y + 2);
  }

  doc.y = Math.max(leftY, rightY) + 10;
}

function drawLineItemsTable(doc, lineItems, currency) {
  const money = (value) => formatQuotationAmount(value, currency);
  const columns = [
    { key: "pos", label: "Pos.", width: 36 },
    { key: "qty", label: "Qty", width: 36 },
    { key: "material", label: "Material", width: CONTENT_WIDTH - 36 - 36 - 78 - 90 - 84 },
    { key: "price", label: `Price ${currency}`.trim(), width: 78 },
    { key: "delivery", label: "Delivery time", width: 90 },
    { key: "total", label: `Tot. ${currency}`.trim(), width: 84 }
  ];

  const drawHeader = () => {
    ensureSpace(doc, 28, QUOTATION_CONTENT_BOTTOM);
    const y = doc.y;
    let x = MARGIN_LEFT;
    doc.font(fontBold(doc)).fontSize(9).fillColor(COLORS.black);
    for (const column of columns) {
      doc.text(column.label, x, y, {
        width: column.width,
        height: 12,
        lineBreak: false
      });
      x += column.width;
    }
    doc
      .moveTo(MARGIN_LEFT, y + 14)
      .lineTo(PAGE_WIDTH - MARGIN_RIGHT, y + 14)
      .strokeColor(COLORS.black)
      .lineWidth(1)
      .stroke();
    doc.x = MARGIN_LEFT;
    doc.y = y + 18;
  };

  drawHeader();

  lineItems.forEach((item, index) => {
    const material = item.sku || item.product_name || "";
    const description =
      item.sku && item.product_name && item.product_name !== item.sku
        ? String(item.product_name)
        : "";
    const delivery = item.delivery_time || item.delivery_terms || "";
    const values = [
      String((index + 1) * 10),
      item.quantity != null && item.quantity !== ""
        ? String(Number(item.quantity))
        : "",
      description ? `${material}\n${description}` : material,
      money(item.unit_price),
      delivery,
      money(item.line_total)
    ];

    doc.font(fontRegular(doc)).fontSize(9);
    const heights = values.map((value, i) =>
      doc.heightOfString(String(value || ""), { width: columns[i].width - 4 })
    );
    const rowHeight = Math.max(18, ...heights) + 8;

    if (doc.y + rowHeight > QUOTATION_CONTENT_BOTTOM) {
      doc.addPage();
      startContentPage(doc);
      drawHeader();
    }

    const y = doc.y;
    let x = MARGIN_LEFT;
    values.forEach((value, i) => {
      const align = i >= 3 && i !== 4 ? "right" : "left";
      doc.text(String(value || ""), x + 2, y, {
        width: columns[i].width - 4,
        align,
        height: rowHeight - 2
      });
      x += columns[i].width;
    });
    doc.x = MARGIN_LEFT;
    doc.y = y + rowHeight;
  });
}

function drawTotals(doc, quotation, currency) {
  const money = (value) => formatQuotationAmount(value, currency);
  const boxWidth = 300;
  const x = PAGE_WIDTH - MARGIN_RIGHT - boxWidth;
  ensureSpace(doc, 90, QUOTATION_CONTENT_BOTTOM);
  doc.moveDown(0.6);

  const rows = [
    ["Total Value", money(quotation.subtotal)],
    ["Discount", money(quotation.discount_total)],
    ["VAT", money(quotation.tax_total)]
  ];

  if (Number(quotation.shipping_amount || 0)) {
    rows.push(["Shipping", money(quotation.shipping_amount)]);
  }

  let y = doc.y;
  for (const [label, value] of rows) {
    doc.font(fontRegular(doc)).fontSize(10).fillColor(COLORS.black);
    doc.text(label, x, y, { width: 170 });
    doc.font(fontBold(doc)).text(value, x + 180, y, {
      width: 120,
      align: "right"
    });
    y += 16;
  }

  doc
    .moveTo(x, y)
    .lineTo(x + boxWidth, y)
    .strokeColor(COLORS.black)
    .lineWidth(1)
    .stroke();
  y += 8;
  doc.font(fontBold(doc)).fontSize(10);
  doc.text(`Total Value + VAT ${currency}`.trim(), x, y, { width: 170 });
  doc.text(money(quotation.grand_total), x + 180, y, {
    width: 120,
    align: "right"
  });
  doc.y = y + 24;
}

function drawCommercialTerms(doc, quotation) {
  const rows = [
    quotation.payment_terms ? ["Payment:", quotation.payment_terms] : null,
    quotation.incoterms ? ["INCOTERMS:", quotation.incoterms] : null,
    quotation.delivery_terms ? ["Delivery:", quotation.delivery_terms] : null,
    quotation.offer_validity ? ["Offer validity:", quotation.offer_validity] : null,
    quotation.warranty ? ["Warranty", quotation.warranty] : null
  ].filter(Boolean);

  if (!rows.length) return;

  ensureSpace(doc, 20 + rows.length * 16, QUOTATION_CONTENT_BOTTOM);
  doc.moveDown(0.4);
  for (const [label, value] of rows) {
    const y = doc.y;
    doc.font(fontBold(doc)).fontSize(10).fillColor(COLORS.black);
    doc.text(label, MARGIN_LEFT, y, { width: 120, height: 14 });
    doc.font(fontRegular(doc)).text(String(value), MARGIN_LEFT + 130, y, {
      width: 230,
      height: 14
    });
    doc.x = MARGIN_LEFT;
    doc.y = y + 16;
  }
}

async function generateQuotation(document, options = {}) {
  const customer = options.customer || {};
  const quotation = document.quotation || document.ai || document;
  const language =
    options.language ||
    document.language ||
    quotation.language ||
    customer.hs_language ||
    "";

  const mergeData = buildQuotationMergeData({
    quotation,
    customer,
    language,
    products: options.wordpressProducts || []
  });

  const companyName = customer.company || customer.company_name || "";
  const contactName = [customer.firstname, customer.lastname]
    .filter(Boolean)
    .join(" ")
    .trim();
  const customerLines = [
    companyName,
    ...normalizeTextLines(
      quotation.billing_details ||
        customer.billing_details ||
        customer.address ||
        customer.customer_address ||
        ""
    ),
    quotation.vat || ""
  ].filter(Boolean);

  if (!customerLines.length && contactName) {
    customerLines.push(contactName);
  }
  if (!customerLines.length && customer.email) {
    customerLines.push(customer.email);
  }

  const offerDate = formatQuotationDate(quotation.date || new Date());
  const referenceCode = quotation.reference_code || "";
  const rightRows = [
    ["Nr. Offer:", referenceCode],
    ["Date:", offerDate],
    [
      "Our Ref:",
      quotation.our_ref ||
        (quotation.version
          ? `${referenceCode} Rev.${Math.max(Number(quotation.version) - 1, 0)}`
          : referenceCode)
    ],
    ["Your Ref:", quotation.your_ref || quotation.customer_reference || "Email"],
    [
      "Of:",
      formatQuotationDate(
        quotation.customer_reference_date || quotation.date || new Date()
      )
    ]
  ];

  const lineItems = Array.isArray(quotation.line_items) ? quotation.line_items : [];
  const currency = quotation.currency || "";
  const intro = stripHtml(quotation.introduction || quotation.intro || "");
  const notes = stripHtml(quotation.notes || "");
  const pricingNote = stripHtml(
    quotation.pricing_note || quotation.pricingNote || ""
  );
  const disclaimer = stripHtml(quotation.disclaimer || "");
  const bankLines = normalizeTextLines(
    quotation.bank_details ||
      [
        "PAGEO OÜ",
        "",
        "Bank Account:",
        "Account to: PAGEO OÜ",
        "Bank: Wise Europe SA",
        "IBAN: BE30967525075211",
        "BIC(SWIFT): TRWIBEB1XXX"
      ].join("\n")
  );

  const title = quotation.title || mergeData.quotation.title || "Quotation";
  const doc = createPdfDocument({
    title,
    language,
    top: 70,
    bottom: 95
  });
  const pdfPromise = collectPdfBuffer(doc);
  doc.y = 70;

  doc
    .font(fontBold(doc))
    .fontSize(18)
    .fillColor(COLORS.black)
    .text(String(title).toUpperCase(), MARGIN_LEFT, doc.y, {
      width: CONTENT_WIDTH
    });
  doc.moveDown(0.8);

  drawTwoColumnTop(doc, customerLines, rightRows);

  doc
    .moveTo(MARGIN_LEFT, doc.y)
    .lineTo(PAGE_WIDTH - MARGIN_RIGHT, doc.y)
    .strokeColor(COLORS.black)
    .lineWidth(1)
    .stroke();
  doc.moveDown(0.35);

  if (contactName) {
    writeParagraph(doc, `FAO: ${contactName}`, { size: 10, after: 0.1 });
  }
  if (customer.email) {
    writeParagraph(doc, `Email: ${customer.email}`, { size: 10, after: 0.2 });
  }

  doc
    .moveTo(MARGIN_LEFT, doc.y)
    .lineTo(PAGE_WIDTH - MARGIN_RIGHT, doc.y)
    .strokeColor(COLORS.black)
    .lineWidth(1)
    .stroke();
  doc.moveDown(0.5);

  writeParagraph(
    doc,
    quotation.city_date || mergeData.quotation.city_date || `Tallinn, ${offerDate}`,
    { size: 10 }
  );

  if (intro) {
    writeHeading(doc, mergeData.labels.introduction || "Introduction", {
      color: COLORS.black,
      size: 12,
      moveDown: 0.4
    });
    writeParagraph(doc, intro, { size: 10 });
  }

  if (lineItems.length) {
    drawLineItemsTable(doc, lineItems, currency);
    drawTotals(doc, quotation, currency);
  }

  drawCommercialTerms(doc, quotation);

  if (notes) {
    writeHeading(doc, mergeData.labels.notes || "Notes", {
      color: COLORS.black,
      size: 12
    });
    writeParagraph(doc, notes, { size: 10 });
  }

  if (pricingNote) {
    writeHeading(doc, mergeData.labels.pricing_note || "Pricing note", {
      color: COLORS.black,
      size: 12
    });
    writeParagraph(doc, pricingNote, { size: 10 });
  }

  if (disclaimer) {
    writeHeading(doc, mergeData.labels.disclaimer || "Disclaimer", {
      color: COLORS.black,
      size: 12
    });
    writeParagraph(doc, disclaimer, { size: 10, color: COLORS.muted });
  }

  doc.addPage();
  startContentPage(doc);
  doc
    .font(fontBold(doc))
    .fontSize(18)
    .fillColor(COLORS.black)
    .text(String(title).toUpperCase(), MARGIN_LEFT, doc.y, {
      width: CONTENT_WIDTH
    });
  doc.moveDown(2);
  for (const line of bankLines) {
    writeParagraph(doc, line, { size: 11, after: 0.15 });
  }

  applyHeaderFooter(doc, { kind: "quotation" });
  doc.end();

  const pdfBuffer = await pdfPromise;

  let filename =
    document.filename || generateQuotationFilename(quotation, customer);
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
  generateQuotation,
  generateQuotationFilename
};
