const pptxgen = require("pptxgenjs");
const path = require("path");
const {
    getNotoSansFont,
    resolveLanguageCode,
    isRtlLanguage
} = require("../language.service");

const SLIDE_W = 13.333;
const SLIDE_H = 7.5;
const CONTENT_X = 2.95;
const CONTENT_Y = 0.88;
const CONTENT_W = 9.95;
const CONTENT_H = 5.95;

let langTextDefaults = {
    fontFace: "Noto Sans",
    rtl: false
};

function withLang(options = {}) {
    const merged = {
        fontFace: langTextDefaults.fontFace,
        ...options
    };

    if (langTextDefaults.rtl) {
        merged.rtl = true;
        if (!options.align) {
            merged.align = "right";
        }
    }

    return merged;
}

async function generatePresentation(presentation, options = {}) {

    const ppt = new pptxgen();
    const language =
        options.language ||
        presentation.language ||
        options.customer?.hs_language ||
        "en";
    const fontFace = getNotoSansFont(language);
    langTextDefaults = {
        fontFace,
        rtl: isRtlLanguage(language)
    };
    ppt.theme = {
    headFontFace: fontFace,
    bodyFontFace: fontFace,
    lang: resolveLanguageCode(language)
};
const logoPath = path.join(__dirname, "../assets/pageologo.png");
console.log("PPT step1 ");
ppt.defineSlideMaster({
    title: "PAGEO_MASTER",
    bkgd: "FFFFFF",

    objects: [

        {
           image: {
                path: logoPath,
                x: 0.89,
                y: 0.50,
                w: 4.6,
                h: 0.70
            }
        },

    

        {
            text: {
                text: "",
                options: withLang({
                    name: "TITLE",
                    x: 0.8,
                    y: 0.65,
                    w: 11.2,
                    h: 0.5,
                    fontSize: 26,
                    bold: true,
                    color: "2D2D2D"
                })
            }
        }

    ]
});
    ppt.layout = "LAYOUT_WIDE";

    ppt.author = "PAGEO";

    ppt.company = "PAGEO";

    ppt.subject = presentation.title;

    ppt.title = presentation.title;

       const slides = Array.isArray(presentation?.slides)
        ? presentation.slides
        : [];
         if (slides.length === 0) {
        throw new Error("No slides found in presentation object");
    }

    addCompanyIntroSlides(ppt, presentation.introSlides);
   
    for (const slide of presentation.slides) {

    //const s = ppt.addSlide({ masterName: "PAGEO_MASTER" });

    // addHeaderFooter(ppt, s);
    // addTitle(s, slide.title);
    // addContent(s, slide.bullets);
    createCompanySlide(ppt,slide);

    // Images are handled inside createCompanySlide.

}

  try {
    console.log("Writing PPT...");
    const buffer = await ppt.write("nodebuffer");
    console.log("PPT generated successfully");
    return {
        filename: `${presentation.filename}.pptx`,
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        buffer
    };
} catch (err) {
    console.error("PPT generation failed:", err);
    throw err;
}

    

}

function addContent(slide, bullets) {

    slide.addText(
        bullets.map(x => `• ${x}`).join("\n"),
        withLang({
            x: 0.7,
            y: 2.5,
            w: 12,
            h: 4.8,
            fontSize: 21,
            color: "222222",
            breakLine: true,
            valign: "top",
            margin: 0.05
        })
    );

}
function addTitle(slide, title) {

    slide.addText(title, withLang({
        x: 0.6,
        y: 1.0,
        w: 6.6,      // Plenty of space
        h: 0.55,
        fontSize: 28,
        bold: true,
        color: "000000",
        fit: "shrink"
    }));

}

function addHeaderFooter(ppt, slide) {
     // Brand arrow
    slide.addImage({
        path: path.join(__dirname, "../assets/bostripe.png"),
         x: 11.01,
        y: 0.36,
        w: 1.10,
        h: 0.48
    });

   
    

    // Footer separator
    slide.addShape(ppt.ShapeType.line, {
        x: 0.3,
        y: 6.95,
        w: 12.5,
        h: 0,
        line: {
            color: "D9D9D9",
            width: 1
        }
    });

    // Footer
    slide.addText(
        [
            { text: "PA", options: { bold: true, color: "3F3F3E" } },
            { text: "G", options: { bold: true, color: "EA5B13" } },
            { text: "EO OÜ", options: { bold: true, color: "3F3F3E" } },
    
            { text: " | Ahtri tn 12, 15551 Tallinn, Estonia | ", options: { color: "666666" } },
    
            {
                text: "pageo@pageotech.com",
                options: {
                    color: "ea5b13",
                    hyperlink: {
                        url: "mailto:pageo@pageotech.com"
                    }
                }
            },
    
            { text: " | +372 6360911 | ", options: { color: "666666" } },
    
            {
                text: "www.pageotech.com",
                options: {
                    color: "ea5b13",
                    hyperlink: {
                        url: "https://www.pageotech.com"
                    }
                }
            }
        ],
        withLang({
            x: 0.3,
            y: 7.1,
            w: 12.7,
            h: 0.18,
            fontSize: 8,
            align: "center",
            margin: 0
        })
    );
}
function addCompanyIntroSlides(ppt, introSlides = []) {

    if (!Array.isArray(introSlides)) return;
   
    for (const slide of introSlides) {

        switch (slide.type) {                                                                                           

            case "cover":
                createCoverSlideNew(ppt, slide);
                break;

            case "about":
                createCompanySlide(ppt, slide);
                break;

            case "expertise":
                createCompanySlide(ppt, slide);
                break;

            case "locations":
                createCompanySlide(ppt, slide);
                break;

            case "products":
                createCompanySlide(ppt, slide);
                break;

            default:
                console.warn(`Unknown intro slide type: ${slide.type}`);
        }
    }
}

function createAboutSlide(ppt,about) {

    const slide = ppt.addSlide({ masterName: "PAGEO_MASTER" });

    addHeaderFooter(ppt, slide);

    addTitle(slide, about.title);

   slide.addText(
    about.bullets.map(x => ({ text: `• ${x}\n` })),
    withLang({
        x: 0.7,
        y: 1.8,
        w: 6.6,
        h: 4.6,
        fontSize: 20,
        color: "222222",
        breakLine: true
    })
);

path: path.join(__dirname, "../assets/about.jpg"),

slide.addImage({
        y: 1.6,
        h: 3.8,
        w: 4.7,
        x: 7.7,
    });

}
function createCompanySlide(ppt, data, imageName) {

    const slide = ppt.addSlide();

    // Background layout (left dark panel + white content area)
    // Full background
slide.addImage({
    path: path.join(__dirname, "../assets/mastercover.jpg"),
    x: 0,
    y: 0,
    w: SLIDE_W,
    h: SLIDE_H
});
// White content panel
slide.addShape(ppt.ShapeType.rect, {
    x: 2.78,
    y: 0,
    w: 10.55,
    h: SLIDE_H,
    fill: {
        color: "FFFFFF"
    },
    line: {
        color: "FFFFFF",
        transparency: 100
    }
});

    // Left panel title
    slide.addText(data.title, withLang({
        x: 0.34,
        y: 0.72,
        w: 2.28,
        h: 1.35,
        fontSize: 19,
        color: "F26522",
        bold: true,
        wrap: true,
        fit: "shrink",
        valign: "top",
        margin: { top: 0.02, left: 0, right: 0, bottom: 0 }
    }));

    // Optional left-side navigation/list
    if (data.leftPanel && data.leftPanel.length) {

        slide.addText(
            data.leftPanel.join("\n"),
            withLang({
                x: 0.32,
                y: 2.05,
                w: 2.25,
                h: 3.95,
                fontSize: 14,
                color: "FFFFFF",
                bold: false,
                breakLine: true,
                valign: "top",
                margin: { top: 0.04, left: 0.02, right: 0.02, bottom: 0.02 }
            })
        );

        
    }

    // Main content
if (Array.isArray(data.bullets) && data.bullets.length > 0) {
    const bulletLines = data.bullets
        .map(item => String(item || "").trim())
        .filter(Boolean)
        .slice(0, 8);

    slide.addText(
        bulletLines.map(x => ({
            text: `• ${x}\n`,
            options: {
                breakLine: true,
                paraSpaceAfterPt: 8,
                fontFace: langTextDefaults.fontFace,
                rtl: langTextDefaults.rtl || undefined
            }
        })),
        withLang({
            x: CONTENT_X,
            y: CONTENT_Y,
            w: imageName ? 5.65 : CONTENT_W,
            h: CONTENT_H,
            fontSize: 15,
            bold: false,
            color: "2B2B2B",
            margin: {
                top: 0.01,
                left: 0.01,
                right: 0.01,
                bottom: 0.01
            },
            valign: "top",
            fit: "shrink"
        })
    );
}
 // Large PAGEO logo
        slide.addImage({
            path: path.join(__dirname, "../assets/pageologo.png"),
            x: 0.32,
            y: 7.04,
            w: 1.72,
            h: 0.28
        });
    // Right-side image/map
    if (imageName) {

        slide.addImage({
            path: path.join(__dirname, `../assets/${imageName}`),
            x: 8.72,
            y: 1.0,
            w: 4.18,
            h: 5.25,
            sizing: {
                type: "contain"
            }
        });

    }

    // Footer
    addHeaderFooter(ppt, slide);

}

function createExpertiseSlide(ppt,expertise) {

    const slide = ppt.addSlide({ masterName: "PAGEO_MASTER" });

    addHeaderFooter(ppt, slide);

    addTitle(slide, expertise.title);

    slide.addText(
    expertise.bullets.map(x => ({ text: `• ${x}\n` })),
    withLang({
        x: 0.7,
        y: 1.8,
        w: 6.6,
        h: 4.6,
        fontSize: 20,
        color: "222222",
        breakLine: true
    })
);

    slide.addImage({
        path: path.join(__dirname, "../assets/expertise.jpg"),
        x: 7.7,
        y: 1.5,
        w: 4.7,
        h: 4.0
    });

}
function createCoverSlideNew(ppt, cover) {

    const slide = ppt.addSlide();

    // Full background
    slide.addImage({
        path: path.join(__dirname, "../assets/mastercover.jpg"),
        x: 0,
        y: 0,
        w: SLIDE_W,
        h: SLIDE_H
    });

    // Large PAGEO logo
    slide.addImage({
        path: path.join(__dirname, "../assets/pageologo.png"), // use white logo
        x: 0.78,
        y: 1.34,
        w: 5.25,
        h: 0.78
    });

    // Presentation Heading
    slide.addText(cover.heading, withLang({
        x: 0.82,
        y: 2.86,
        w: 6.25,
        h: 1.45,
        fontSize: 30,
        bold: true,
        color: "FFFFFF",
        valign: "mid",
        fit: "shrink"
    }));

    // Subtitle
    slide.addText(cover.subtitle, withLang({
        x: 0.82,
        y: 4.18,
        w: 6.25,
        h: 0.88,
        fontSize: 18,
        color: "EDEDED",
        fit: "shrink"
    }));

    // Bottom text
    slide.addText(cover.bottomText, withLang({
        x: 0.82,
        y: 6.78,
        w: 6.0,
        h: 0.25,
        fontSize: 11,
        bold: true,
        color: "FFFFFF",
        transparency: 8
    }));

}

function createCoverSlide(ppt,cover) {

    const slide = ppt.addSlide({ masterName: "PAGEO_MASTER" });

    const coverImage = path.join(__dirname, "../assets/cover.jpg");
    

    // Full background image
    slide.addImage({
        path: coverImage,
        x: 0,
        y: 0,
        w: 13.333,
        h: 7.5
    });

    // White overlay for text readability
    slide.addShape(ppt.ShapeType.rect, {
        x: 0,
        y: 0,
        w: 6.0,
        h: 7.5,
        fill: {
            color: "FFFFFF",
            transparency: 12
        },
        line: {
            color: "FFFFFF",
            transparency: 100
        }
    });

    // PAGEO Logo
    slide.addImage({
        path: path.join(__dirname, "../assets/pageologo.png"),
         x: 0.35,
        y: 0.12,
        w: 1.5,
        h: 0.15
    });


    // Main Heading
    slide.addText(
      cover.heading,
        withLang({
            x: 0.7,
            y: 1.4,
            w: 4.8,
            h: 2.8,
            fontSize: 28,
            bold: true,
            color: "10263F",
            breakLine: true,
            valign: "mid"
        })
    );

    //Arrow stripe
   
    slide.addImage({
        path: path.join(__dirname, "../assets/bostripe.png"),
          x: 0.7,
            y: 4.35,
            w: 1.00,
            h: 0.35
    });


    // Subtitle
    slide.addText(
       cover.subtitle,
        withLang({
            x: 0.7,
            y: 4.7,
            w: 4.8,
            h: 1.0,
            fontSize: 18,
            color: "444444",
            breakLine: true
        })
    );

    // Bottom icons/text (text-only version)
    slide.addText(
        cover.bottomText,
        withLang({
            x: 0.7,
            y: 6.6,
            w: 5.3,
            h: 0.3,
            fontSize: 12,
            bold: true,
            color: "333333",
            align: "center"
        })
    );

    addHeaderFooter(ppt, slide);
}

module.exports = {
    generatePresentation
};
