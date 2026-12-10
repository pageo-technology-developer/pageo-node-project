const PDFDocument = require("pdfkit");
const fs = require("fs");
const path = require("path");
const axios = require("axios");
const { resolveLanguageCode } = require("../language.service");

const ASSETS_DIR = path.join(__dirname, "../assets");
const FONTS_DIR = path.join(ASSETS_DIR, "fonts");
const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_LEFT = 40;
const MARGIN_RIGHT = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_LEFT - MARGIN_RIGHT;

const COLORS = {
  blue: "#005baa",
  orange: "#ea5b13",
  text: "#333333",
  muted: "#666666",
  border: "#dddddd",
  rowAlt: "#f9f9f9",
  panel: "#f5f8fc",
  black: "#111111",
  white: "#ffffff"
};

const DATASHEET_CONTENT_TOP = 95;
const DATASHEET_CONTENT_BOTTOM = PAGE_HEIGHT - 70;
const QUOTATION_CONTENT_TOP = 70;
const QUOTATION_CONTENT_BOTTOM = PAGE_HEIGHT - 95;

const DEFAULT_FONTS = {
  regular: "Helvetica",
  bold: "Helvetica-Bold"
};

// Unicode Latin font. Helvetica/WinAnsi cannot encode Polish ąćęłńśźż, etc.
const LATIN_FONT_FILES = {
  regular: "NotoSans-Regular.ttf",
  bold: "NotoSans-Bold.ttf"
};

// Helvetica cannot encode CJK. Use embedded Noto CJK faces for Chinese.
// Standard Noto Sans also lacks Thai glyphs — use Noto Sans Thai.
const LANGUAGE_FONT_FILES = {
  "zh-cn": {
    regular: "NotoSansCJKsc-Regular.otf",
    bold: "NotoSansCJKsc-Bold.otf"
  },
  zh: {
    regular: "NotoSansCJKsc-Regular.otf",
    bold: "NotoSansCJKsc-Bold.otf"
  },
  "zh-tw": {
    regular: "NotoSansCJKtc-Regular.otf",
    bold: "NotoSansCJKtc-Bold.otf"
  },
  "zh-hk": {
    regular: "NotoSansCJKtc-Regular.otf",
    bold: "NotoSansCJKtc-Bold.otf"
  },
  // Sarabun covers Thai + Latin (product names/specs stay readable).
  th: {
    regular: "Sarabun-Regular.ttf",
    bold: "Sarabun-Bold.ttf"
  },
  "th-th": {
    regular: "Sarabun-Regular.ttf",
    bold: "Sarabun-Bold.ttf"
  }
};

function resolveFontFiles(language = "") {
  const code = resolveLanguageCode(language);
  if (LANGUAGE_FONT_FILES[code]) {
    return LANGUAGE_FONT_FILES[code];
  }
  // Use Noto Sans for all non-CJK languages so Polish and other
  // Latin-extended characters render correctly.
  return LATIN_FONT_FILES;
}

function isThaiCodePoint(cp) {
  return cp >= 0x0e00 && cp <= 0x0e7f;
}

function isThaiCombiningMark(cp) {
  return (
    cp === 0x0e31 ||
    (cp >= 0x0e34 && cp <= 0x0e3a) ||
    (cp >= 0x0e47 && cp <= 0x0e4e)
  );
}

function isThaiLeadingVowel(cp) {
  return cp >= 0x0e40 && cp <= 0x0e44;
}

/**
 * Keep Thai base + tone/vowel marks (and leading vowels) together.
 * Do NOT insert U+200B — Sarabun maps it to .notdef (visible tofu boxes).
 */
function thaiGraphemeClusters(text = "") {
  const value = String(text);
  const clusters = [];
  let i = 0;

  while (i < value.length) {
    const cp = value.codePointAt(i);

    if (!isThaiCodePoint(cp)) {
      let run = "";
      while (i < value.length) {
        const next = value.codePointAt(i);
        if (isThaiCodePoint(next)) break;
        run += String.fromCodePoint(next);
        i += next > 0xffff ? 2 : 1;
        if (next === 0x20 || next === 0x0a || next === 0x09) break;
      }
      clusters.push(run);
      continue;
    }

    let cluster = "";
    if (isThaiLeadingVowel(cp)) {
      cluster += String.fromCodePoint(cp);
      i += 1;
      if (i >= value.length) {
        clusters.push(cluster);
        break;
      }
    }

    const base = value.codePointAt(i);
    cluster += String.fromCodePoint(base);
    i += base > 0xffff ? 2 : 1;

    while (i < value.length) {
      const mark = value.codePointAt(i);
      if (!isThaiCombiningMark(mark)) break;
      cluster += String.fromCodePoint(mark);
      i += 1;
    }

    clusters.push(cluster);
  }

  return clusters;
}

function wrapTextToWidth(doc, text, width) {
  const value = String(text || "");
  if (!value) return [""];
  if (!(width > 0)) return [value];

  const clusters = thaiGraphemeClusters(value);
  const lines = [];
  let current = "";

  for (const cluster of clusters) {
    if (cluster === "\n") {
      lines.push(current);
      current = "";
      continue;
    }
    const trial = current + cluster;
    if (!current || doc.widthOfString(trial) <= width) {
      current = trial;
      continue;
    }
    lines.push(current);
    current = cluster.trimStart ? cluster.replace(/^\s+/, "") : cluster;
  }

  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function preparePdfText(text, language = "") {
  // Kept for call-site compatibility. Thai wrapping is handled by writePdfText.
  return String(text == null ? "" : text);
}

function docLanguage(doc) {
  return doc?._pageoLanguage || "";
}

function isThaiLanguage(language = "") {
  return resolveLanguageCode(language || "") === "th";
}

function writePdfText(doc, text, x, y, options = {}) {
  const value = String(text == null ? "" : text);
  const width = options.width;
  const lang = options.language || docLanguage(doc);

  if (!isThaiLanguage(lang) || !(width > 0)) {
    return doc.text(value, x, y, options);
  }

  // Measure with the currently selected font/size.
  const lines = wrapTextToWidth(doc, value, width);
  return doc.text(lines.join("\n"), x, y, {
    ...options,
    width,
    lineBreak: false
  });
}

function registerDocumentFonts(doc, language = "") {
  const files = resolveFontFiles(language);
  if (!files) {
    doc._pageoFonts = { ...DEFAULT_FONTS };
    return doc._pageoFonts;
  }

  const regularPath = path.join(FONTS_DIR, files.regular);
  const boldPath = path.join(FONTS_DIR, files.bold);
  const fonts = { ...DEFAULT_FONTS };

  try {
    if (fs.existsSync(regularPath)) {
      doc.registerFont("PageoSans", regularPath);
      fonts.regular = "PageoSans";
    } else {
      console.warn("[pdfkit] missing regular font file:", regularPath);
    }
    if (fs.existsSync(boldPath)) {
      doc.registerFont("PageoSans-Bold", boldPath);
      fonts.bold = "PageoSans-Bold";
    } else if (fonts.regular !== DEFAULT_FONTS.regular) {
      fonts.bold = fonts.regular;
    }
  } catch (err) {
    console.warn("[pdfkit] unable to register language fonts:", err.message);
  }

  doc._pageoFonts = fonts;
  return fonts;
}

function fontRegular(doc) {
  return doc._pageoFonts?.regular || DEFAULT_FONTS.regular;
}

function fontBold(doc) {
  return doc._pageoFonts?.bold || DEFAULT_FONTS.bold;
}

function createPdfDocument(options = {}) {
  // Zero page margins so header/footer can sit in the chrome area
  // without PDFKit treating that as overflow and creating blank pages.
  const doc = new PDFDocument({
    size: "A4",
    margins: {
      top: 0,
      bottom: 0,
      left: 0,
      right: 0
    },
    autoFirstPage: true,
    bufferPages: true,
    info: {
      Title: options.title || "PAGEO",
      Author: "PAGEO OÜ"
    }
  });

  doc._pageoContentTop = options.top || DATASHEET_CONTENT_TOP;
  doc._pageoContentBottom =
    PAGE_HEIGHT - (options.bottom || PAGE_HEIGHT - DATASHEET_CONTENT_BOTTOM);
  doc._pageoLanguage = options.language || "";
  registerDocumentFonts(doc, options.language || "");
  return doc;
}

function collectPdfBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });
}

function drawAbsoluteText(doc, text, x, y, options = {}) {
  doc.text(String(text || ""), x, y, {
    lineBreak: false,
    ...options
  });
}

function drawDatasheetHeader(doc) {
  const logoPath = path.join(ASSETS_DIR, "logo.png");
  const stripePath = path.join(ASSETS_DIR, "bostripe.png");
  const top = 18;

  if (fs.existsSync(logoPath)) {
    doc.image(logoPath, MARGIN_LEFT, top, { width: 180 });
  }

  if (fs.existsSync(stripePath)) {
    doc.image(stripePath, PAGE_WIDTH - MARGIN_RIGHT - 36, top + 8, {
      width: 36
    });
  }

  doc
    .save()
    .moveTo(MARGIN_LEFT, 70)
    .lineTo(PAGE_WIDTH - MARGIN_RIGHT, 70)
    .lineWidth(2)
    .strokeColor(COLORS.blue)
    .stroke()
    .restore();
}

function drawDatasheetFooter(doc) {
  const lineY = PAGE_HEIGHT - 52;
  const textY = PAGE_HEIGHT - 40;

  doc
    .save()
    .moveTo(MARGIN_LEFT, lineY)
    .lineTo(PAGE_WIDTH - MARGIN_RIGHT, lineY)
    .lineWidth(1)
    .strokeColor(COLORS.border)
    .stroke()
    .restore();

  // Fixed one-line footer. Never use continued text here — it can overflow
  // and create blank pages when headers/footers are stamped.
  let x = MARGIN_LEFT;
  doc.font(fontBold(doc)).fontSize(8);
  doc.fillColor(COLORS.text);
  drawAbsoluteText(doc, "PA", x, textY);
  x += doc.widthOfString("PA");
  doc.fillColor(COLORS.orange);
  drawAbsoluteText(doc, "G", x, textY);
  x += doc.widthOfString("G");
  doc.fillColor(COLORS.text);
  drawAbsoluteText(doc, "EO OÜ", x, textY);
  x += doc.widthOfString("EO OÜ");

  doc.font(fontRegular(doc)).fontSize(8).fillColor(COLORS.muted);
  drawAbsoluteText(doc, " | Ahtri tn 12, 15551 Tallinn, Estonia | ", x, textY);
  x += doc.widthOfString(" | Ahtri tn 12, 15551 Tallinn, Estonia | ");

  doc.fillColor(COLORS.orange);
  drawAbsoluteText(doc, "pageo@pageotech.com", x, textY);
  x += doc.widthOfString("pageo@pageotech.com");

  doc.fillColor(COLORS.muted);
  drawAbsoluteText(doc, " | +372 6360911 | ", x, textY);
  x += doc.widthOfString(" | +372 6360911 | ");

  doc.fillColor(COLORS.orange);
  drawAbsoluteText(doc, "www.pageotech.com", x, textY);
}

function drawQuotationHeader(doc) {
  const logoPath = path.join(ASSETS_DIR, "logo.png");
  const stripePath = path.join(ASSETS_DIR, "bostripe.png");
  const top = 10;

  if (fs.existsSync(logoPath)) {
    doc.image(logoPath, MARGIN_LEFT, top, { width: 160 });
  }

  if (fs.existsSync(stripePath)) {
    doc.image(stripePath, PAGE_WIDTH - MARGIN_RIGHT - 32, top + 6, {
      width: 32
    });
  }

  doc
    .save()
    .moveTo(MARGIN_LEFT, 52)
    .lineTo(PAGE_WIDTH - MARGIN_RIGHT, 52)
    .lineWidth(2)
    .strokeColor(COLORS.blue)
    .stroke()
    .restore();
}

function drawQuotationFooter(doc, pageNumber, pageCount) {
  const y = PAGE_HEIGHT - 78;
  const rightWidth = 180;
  const rightX = PAGE_WIDTH - MARGIN_RIGHT - rightWidth;

  doc.font(fontBold(doc)).fontSize(9).fillColor(COLORS.black);
  drawAbsoluteText(doc, "PAGEO OÜ", MARGIN_LEFT, y);
  doc.font(fontRegular(doc)).fontSize(9).fillColor(COLORS.black);
  drawAbsoluteText(doc, "Registered office:", MARGIN_LEFT, y + 12);
  drawAbsoluteText(doc, "Ahtri tn 12", MARGIN_LEFT, y + 24);
  drawAbsoluteText(doc, "15551 Tallinn", MARGIN_LEFT, y + 36);

  drawAbsoluteText(doc, "VAT nr.EE102576322", rightX, y, {
    width: rightWidth,
    align: "right"
  });
  drawAbsoluteText(doc, "www.pageotech.com", rightX, y + 12, {
    width: rightWidth,
    align: "right"
  });
  drawAbsoluteText(doc, `pag. ${pageNumber} di ${pageCount}`, rightX, y + 36, {
    width: rightWidth,
    align: "right"
  });
}

function applyHeaderFooter(doc, { kind = "datasheet" } = {}) {
  const range = doc.bufferedPageRange();
  const pageCount = range.count;

  for (let i = 0; i < pageCount; i += 1) {
    doc.switchToPage(range.start + i);

    // Keep the content cursor untouched while stamping chrome.
    const savedX = doc.x;
    const savedY = doc.y;

    if (kind === "quotation") {
      drawQuotationHeader(doc);
      drawQuotationFooter(doc, i + 1, pageCount);
    } else {
      drawDatasheetHeader(doc);
      drawDatasheetFooter(doc);
    }

    doc.x = savedX;
    doc.y = savedY;
  }
}

function contentTop(doc) {
  return doc._pageoContentTop || DATASHEET_CONTENT_TOP;
}

function contentBottom(doc, fallback = DATASHEET_CONTENT_BOTTOM) {
  return doc._pageoContentBottom || fallback;
}

function startContentPage(doc) {
  doc.x = MARGIN_LEFT;
  doc.y = contentTop(doc);
}

function ensureSpace(doc, needed = 40, bottomLimit) {
  const limit = bottomLimit == null ? contentBottom(doc) : bottomLimit;
  if (doc.y + needed > limit) {
    doc.addPage();
    startContentPage(doc);
  }
}

function writeHeading(doc, text, options = {}) {
  if (!text) return;
  if (options.pageBreakBefore) {
    doc.addPage();
    startContentPage(doc);
  } else {
    ensureSpace(doc, options.spaceBefore || 36, options.bottomLimit);
  }
  doc.moveDown(options.moveDown || 0.8);
  doc
    .font(fontBold(doc))
    .fontSize(options.size || 14)
    .fillColor(options.color || COLORS.blue);
  writePdfText(doc, text, MARGIN_LEFT, doc.y, {
    width: CONTENT_WIDTH,
    align: "left"
  });
  doc.moveDown(0.35);
}

function writeParagraph(doc, text, options = {}) {
  const value = String(text || "").trim();
  if (!value) return;
  const bottom = options.bottomLimit || DATASHEET_CONTENT_BOTTOM;
  ensureSpace(doc, 28, bottom);
  doc
    .font(options.bold ? fontBold(doc) : fontRegular(doc))
    .fontSize(options.size || 10)
    .fillColor(options.color || COLORS.text);
  writePdfText(doc, value, MARGIN_LEFT, doc.y, {
    width: options.width || CONTENT_WIDTH,
    align: options.align || "left",
    lineGap: options.lineGap || 2
  });
  if (doc.y > bottom) {
    doc.addPage();
    startContentPage(doc);
  }
  doc.moveDown(options.after || 0.4);
}

function writeBulletList(doc, items = []) {
  const list = (Array.isArray(items) ? items : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean);
  if (!list.length) return;

  for (const item of list) {
    ensureSpace(doc, 22, DATASHEET_CONTENT_BOTTOM);
    const bulletX = MARGIN_LEFT;
    const textX = MARGIN_LEFT + 14;
    const y = doc.y;
    doc.font(fontRegular(doc)).fontSize(10).fillColor(COLORS.text);
    doc.text("•", bulletX, y, { width: 12, lineBreak: false });
    writePdfText(doc, item, textX, y, {
      width: CONTENT_WIDTH - 14,
      align: "left",
      lineGap: 2
    });
    if (doc.y > DATASHEET_CONTENT_BOTTOM) {
      doc.addPage();
      startContentPage(doc);
    } else {
      doc.moveDown(0.15);
    }
  }
  doc.moveDown(0.3);
}

function writeKeyValueTable(doc, rows = [], headers = ["Parameter", "Value"]) {
  const data = (Array.isArray(rows) ? rows : []).filter(
    (row) => row && (row.label || row.value)
  );
  if (!data.length) return;

  const col1 = Math.floor(CONTENT_WIDTH * 0.38);
  const col2 = CONTENT_WIDTH - col1;
  const pad = 6;

  const drawRow = (label, value, { header = false, alt = false } = {}) => {
    const labelText = String(label || "");
    const valueText = String(value || "");
    doc.font(header ? fontBold(doc) : fontRegular(doc)).fontSize(9);
    const labelWrapped = isThaiLanguage(docLanguage(doc))
      ? wrapTextToWidth(doc, labelText, col1 - pad * 2).join("\n")
      : labelText;
    const valueWrapped = isThaiLanguage(docLanguage(doc))
      ? wrapTextToWidth(doc, valueText, col2 - pad * 2).join("\n")
      : valueText;
    const labelHeight = doc.heightOfString(labelWrapped, {
      width: col1 - pad * 2
    });
    const valueHeight = doc.heightOfString(valueWrapped, {
      width: col2 - pad * 2
    });
    const rowHeight = Math.max(22, Math.max(labelHeight, valueHeight) + pad * 2);
    ensureSpace(doc, rowHeight + 2, DATASHEET_CONTENT_BOTTOM);

    const y = doc.y;
    if (header) {
      doc.rect(MARGIN_LEFT, y, CONTENT_WIDTH, rowHeight).fill(COLORS.blue);
      doc.fillColor(COLORS.white);
    } else if (alt) {
      doc.rect(MARGIN_LEFT, y, CONTENT_WIDTH, rowHeight).fill(COLORS.rowAlt);
      doc.fillColor(COLORS.text);
    } else {
      doc.fillColor(COLORS.text);
    }

    doc
      .save()
      .rect(MARGIN_LEFT, y, col1, rowHeight)
      .rect(MARGIN_LEFT + col1, y, col2, rowHeight)
      .strokeColor(COLORS.border)
      .lineWidth(0.8)
      .stroke()
      .restore();

    doc.text(labelWrapped, MARGIN_LEFT + pad, y + pad, {
      width: col1 - pad * 2,
      height: rowHeight - pad * 2,
      lineBreak: false
    });
    doc.text(valueWrapped, MARGIN_LEFT + col1 + pad, y + pad, {
      width: col2 - pad * 2,
      height: rowHeight - pad * 2,
      lineBreak: false
    });
    doc.x = MARGIN_LEFT;
    doc.y = y + rowHeight;
  };

  drawRow(headers[0], headers[1], { header: true });
  data.forEach((row, index) => {
    drawRow(row.label, row.value, { alt: index % 2 === 1 });
  });
  doc.moveDown(0.6);
}

function writePanel(doc, title, body) {
  const titleText = String(title || "").trim();
  const bodyText = String(body || "").trim();
  if (!titleText && !bodyText) return;

  ensureSpace(doc, 70);
  const startY = doc.y;
  const pad = 12;
  const textWidth = CONTENT_WIDTH - pad * 2 - 4;
  let cursor = startY + pad;

  if (titleText) {
    doc.font(fontBold(doc)).fontSize(12).fillColor(COLORS.blue);
    writePdfText(doc, titleText, MARGIN_LEFT + pad + 4, cursor, {
      width: textWidth
    });
    cursor = doc.y + 6;
  }

  if (bodyText) {
    doc.font(fontRegular(doc)).fontSize(10).fillColor(COLORS.text);
    writePdfText(doc, bodyText, MARGIN_LEFT + pad + 4, cursor, {
      width: textWidth,
      lineGap: 2
    });
    cursor = doc.y;
  }

  const height = Math.max(40, cursor - startY + pad);
  doc
    .save()
    .rect(MARGIN_LEFT, startY, CONTENT_WIDTH, height)
    .fillOpacity(1)
    .fill(COLORS.panel);
  doc
    .rect(MARGIN_LEFT, startY, 4, height)
    .fill(COLORS.blue)
    .restore();

  // redraw text over the filled panel
  cursor = startY + pad;
  if (titleText) {
    doc.font(fontBold(doc)).fontSize(12).fillColor(COLORS.blue);
    writePdfText(doc, titleText, MARGIN_LEFT + pad + 4, cursor, {
      width: textWidth
    });
    cursor = doc.y + 6;
  }
  if (bodyText) {
    doc.font(fontRegular(doc)).fontSize(10).fillColor(COLORS.text);
    writePdfText(doc, bodyText, MARGIN_LEFT + pad + 4, cursor, {
      width: textWidth,
      lineGap: 2
    });
  }
  doc.y = startY + height + 10;
}

async function fetchImageBuffer(url) {
  if (!url || typeof url !== "string") {
    return null;
  }

  try {
    if (url.startsWith("data:")) {
      const match = url.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,(.+)$/);
      return match ? Buffer.from(match[1], "base64") : null;
    }

    const response = await axios.get(url, {
      responseType: "arraybuffer",
      timeout: 15000
    });
    return Buffer.from(response.data);
  } catch (err) {
    console.warn("[pdfkit] unable to load image:", err.message);
    return null;
  }
}

function normalizeList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item || "").trim()).filter(Boolean);
  }
  if (!value) return [];
  return String(value)
    .split(/\r?\n|[;•]/)
    .map((item) => item.replace(/^[-*]\s*/, "").trim())
    .filter(Boolean);
}

module.exports = {
  COLORS,
  PAGE_WIDTH,
  PAGE_HEIGHT,
  MARGIN_LEFT,
  MARGIN_RIGHT,
  CONTENT_WIDTH,
  ASSETS_DIR,
  DATASHEET_CONTENT_TOP,
  DATASHEET_CONTENT_BOTTOM,
  QUOTATION_CONTENT_TOP,
  QUOTATION_CONTENT_BOTTOM,
  createPdfDocument,
  collectPdfBuffer,
  applyHeaderFooter,
  ensureSpace,
  startContentPage,
  contentBottom,
  fontRegular,
  fontBold,
  writeHeading,
  writeParagraph,
  writeBulletList,
  writeKeyValueTable,
  writePanel,
  fetchImageBuffer,
  normalizeList,
  preparePdfText,
  writePdfText
};
