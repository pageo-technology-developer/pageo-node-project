const LANGUAGE_PATTERNS = [
    { code: "en", patterns: ["inglese", "english", "en"] },
    { code: "it", patterns: ["italiano", "italian", "it"] },
    { code: "de", patterns: ["tedesco", "german", "de"] },
    { code: "fr", patterns: ["francese", "french", "fr"] },
    { code: "es", patterns: ["spagnolo", "spanish", "espanol", "español", "castellano", "es"] },
    { code: "pt", patterns: ["portoghese", "portuguese", "pt"] },
    { code: "nl", patterns: ["olandese", "dutch", "nl"] },
    { code: "pl", patterns: ["polacco", "polish", "pl"] },
    { code: "sv", patterns: ["svedese", "swedish", "sv"] },
    { code: "da", patterns: ["danese", "danish", "dansk", "da"] },
    { code: "no", patterns: ["norvegese", "norwegian", "norsk", "nb", "no"] },
    { code: "fi", patterns: ["finlandese", "finnish", "suomi", "fi"] },
    { code: "ms", patterns: ["malese", "malay", "ms"] },
    { code: "ro", patterns: ["rumeno", "romanian", "ro"] },
    { code: "hi", patterns: ["hindi", "हिन्दी", "हिंदी", "hi"] },
    { code: "ja", patterns: ["giapponese", "japanese", "日本語", "ja", "jp"] },
    { code: "ko", patterns: ["coreano", "korean", "한국어", "ko", "kr"] },
    { code: "zh-tw", patterns: ["cinese tradizionale", "traditional chinese", "繁體中文", "zh-tw", "zh-hk"] },
    { code: "zh-cn", patterns: ["cinese", "chinese", "简体中文", "中文", "zh-cn", "zh"] },
    { code: "ar", patterns: ["arabo", "arabic", "العربية", "ar"] },
    { code: "th", patterns: ["tailandese", "thai", "ไทย", "th"] },
    { code: "he", patterns: ["ebraico", "hebrew", "עברית", "he", "iw"] },
];

const RTL_LANGUAGES = new Set(["ar", "he"]);

const NOTO_SANS_FONTS = {
    ja: "Noto Sans JP",
    ko: "Noto Sans KR",
    "zh-cn": "Noto Sans SC",
    "zh-tw": "Noto Sans TC",
    ar: "Noto Sans Arabic",
    hi: "Noto Sans Devanagari",
    th: "Noto Sans Thai",
    he: "Noto Sans Hebrew"
};

const FONT_FALLBACKS = {
    ja: ["Noto Sans CJK JP", "Yu Gothic", "Yu Gothic UI", "Meiryo", "Hiragino Sans", "MS Gothic"],
    ko: ["Noto Sans CJK KR", "Malgun Gothic", "Apple SD Gothic Neo"],
    "zh-cn": ["Noto Sans CJK SC", "Microsoft YaHei", "PingFang SC", "SimHei", "Source Han Sans SC"],
    "zh-tw": ["Noto Sans CJK TC", "Microsoft JhengHei", "PingFang TC", "PMingLiU", "Source Han Sans TC"],
    ar: ["Noto Naskh Arabic", "Tahoma", "Segoe UI", "Arial"],
    he: ["Tahoma", "David", "Segoe UI", "Arial"],
    hi: ["Mangal", "Nirmala UI"],
    th: ["Tahoma", "Leelawadee UI"]
};

const GOOGLE_FONT_FAMILIES = {
    ja: "Noto+Sans+JP:wght@400;700",
    ko: "Noto+Sans+KR:wght@400;700",
    "zh-cn": "Noto+Sans+SC:wght@400;700",
    "zh-tw": "Noto+Sans+TC:wght@400;700",
    ar: "Noto+Sans+Arabic:wght@400;700",
    he: "Noto+Sans+Hebrew:wght@400;700",
    hi: "Noto+Sans+Devanagari:wght@400;700",
    th: "Noto+Sans+Thai:wght@400;700"
};

const DATASHEET_LABELS = {
    en: {
        overview: "Overview",
        keyFeatures: "Key Features",
        applications: "Applications",
        technicalSpecifications: "Technical Specifications",
        recommendedFor: "Recommended for",
        businessBenefits: "Business Benefits",
        recommendedProducts: "Recommended Products",
        complementaryProducts: "Complementary Products",
        nextSteps: "Next Steps",
        companyTagline: "Engineering Solutions",
        brand: "Brand",
        description: "Description",
        features: "Features",
        parameter: "Parameter",
        value: "Value",
        weight: "Weight",
        dimensions: "Dimensions (L × W × H)"
    },
    it: {
        overview: "Panoramica",
        keyFeatures: "Caratteristiche principali",
        applications: "Applicazioni",
        technicalSpecifications: "Specifiche tecniche",
        recommendedFor: "Consigliato per",
        businessBenefits: "Vantaggi per il business",
        recommendedProducts: "Prodotti consigliati",
        complementaryProducts: "Prodotti complementari",
        nextSteps: "Prossimi passi",
        companyTagline: "Soluzioni di ingegneria",
        brand: "Marchio",
        description: "Descrizione",
        features: "Caratteristiche",
        parameter: "Parametro",
        value: "Valore",
        weight: "Peso",
        dimensions: "Dimensioni (L × W × H)"
    },
    de: {
        overview: "Übersicht",
        keyFeatures: "Hauptmerkmale",
        applications: "Anwendungen",
        technicalSpecifications: "Technische Daten",
        recommendedFor: "Empfohlen für",
        businessBenefits: "Geschäftliche Vorteile",
        recommendedProducts: "Empfohlene Produkte",
        complementaryProducts: "Komplementäre Produkte",
        nextSteps: "Nächste Schritte",
        companyTagline: "Engineering-Lösungen",
        brand: "Marke",
        description: "Beschreibung",
        features: "Eigenschaften",
        parameter: "Parameter",
        value: "Wert",
        weight: "Gewicht",
        dimensions: "Abmessungen (L × B × H)"
    },
    fr: {
        overview: "Vue d'ensemble",
        keyFeatures: "Caractéristiques principales",
        applications: "Domaines d'application",
        technicalSpecifications: "Spécifications techniques",
        recommendedFor: "Recommandé pour",
        businessBenefits: "Avantages business",
        recommendedProducts: "Produits recommandés",
        complementaryProducts: "Produits complémentaires",
        nextSteps: "Prochaines étapes",
        companyTagline: "Solutions d'ingénierie",
        brand: "Marque",
        description: "Description",
        features: "Caractéristiques",
        parameter: "Paramètre",
        value: "Valeur",
        weight: "Poids",
        dimensions: "Dimensions (L × l × H)"
    },
    es: {
        overview: "Resumen",
        keyFeatures: "Características principales",
        applications: "Aplicaciones",
        technicalSpecifications: "Especificaciones técnicas",
        recommendedFor: "Recomendado para",
        businessBenefits: "Beneficios para el negocio",
        recommendedProducts: "Productos recomendados",
        complementaryProducts: "Productos complementarios",
        nextSteps: "Siguientes pasos",
        companyTagline: "Soluciones de ingeniería",
        brand: "Marca",
        description: "Descripción",
        features: "Características",
        parameter: "Parámetro",
        value: "Valor",
        weight: "Peso",
        dimensions: "Dimensiones (L × An × Al)"
    },
    pt: {
        overview: "Visão geral",
        keyFeatures: "Características principais",
        applications: "Aplicações",
        technicalSpecifications: "Especificações técnicas",
        recommendedFor: "Recomendado para",
        businessBenefits: "Benefícios para o negócio",
        recommendedProducts: "Produtos recomendados",
        complementaryProducts: "Produtos complementares",
        nextSteps: "Próximos passos",
        companyTagline: "Soluções de engenharia",
        brand: "Marca",
        description: "Descrição",
        features: "Características",
        parameter: "Parâmetro",
        value: "Valor",
        weight: "Peso",
        dimensions: "Dimensões (C × L × A)"
    },
    "pt-br": {
        overview: "Visão geral",
        keyFeatures: "Características principais",
        applications: "Aplicações",
        technicalSpecifications: "Especificações técnicas",
        recommendedFor: "Recomendado para",
        businessBenefits: "Benefícios para o negócio",
        recommendedProducts: "Produtos recomendados",
        complementaryProducts: "Produtos complementares",
        nextSteps: "Próximos passos",
        companyTagline: "Soluções de engenharia",
        brand: "Marca",
        description: "Descrição",
        features: "Características",
        parameter: "Parâmetro",
        value: "Valor",
        weight: "Peso",
        dimensions: "Dimensões (C × L × A)"
    },
    nl: {
        overview: "Overzicht",
        keyFeatures: "Belangrijkste kenmerken",
        applications: "Toepassingen",
        technicalSpecifications: "Technische specificaties",
        recommendedFor: "Aanbevolen voor",
        businessBenefits: "Zakelijke voordelen",
        recommendedProducts: "Aanbevolen producten",
        complementaryProducts: "Complementaire producten",
        nextSteps: "Volgende stappen",
        companyTagline: "Engineeringoplossingen",
        brand: "Merk",
        description: "Beschrijving",
        features: "Kenmerken",
        parameter: "Parameter",
        value: "Waarde",
        weight: "Gewicht",
        dimensions: "Afmetingen (L × B × H)"
    },
    pl: {
        overview: "Przegląd",
        keyFeatures: "Kluczowe cechy",
        applications: "Zastosowania",
        technicalSpecifications: "Specyfikacja techniczna",
        recommendedFor: "Zalecane dla",
        businessBenefits: "Korzyści biznesowe",
        recommendedProducts: "Polecane produkty",
        complementaryProducts: "Produkty komplementarne",
        nextSteps: "Kolejne kroki",
        companyTagline: "Rozwiązania inżynierskie",
        brand: "Marka",
        description: "Opis",
        features: "Cechy",
        parameter: "Parametr",
        value: "Wartość",
        weight: "Waga",
        dimensions: "Wymiary (D × S × W)"
    },
    sv: {
        overview: "Översikt",
        keyFeatures: "Viktiga funktioner",
        applications: "Tillämpningar",
        technicalSpecifications: "Tekniska specifikationer",
        recommendedFor: "Rekommenderas för",
        businessBenefits: "Affärsfördelar",
        recommendedProducts: "Rekommenderade produkter",
        complementaryProducts: "Kompletterande produkter",
        nextSteps: "Nästa steg",
        companyTagline: "Ingenjörslösningar",
        brand: "Varumärke",
        description: "Beskrivning",
        features: "Funktioner",
        parameter: "Parameter",
        value: "Värde",
        weight: "Vikt",
        dimensions: "Mått (L × B × H)"
    },
    da: {
        overview: "Oversigt",
        keyFeatures: "Nøglefunktioner",
        applications: "Anvendelser",
        technicalSpecifications: "Tekniske specifikationer",
        recommendedFor: "Anbefalet til",
        businessBenefits: "Forretningsfordele",
        recommendedProducts: "Anbefalede produkter",
        complementaryProducts: "Komplementære produkter",
        nextSteps: "Næste skridt",
        companyTagline: "Engineering-løsninger",
        brand: "Mærke",
        description: "Beskrivelse",
        features: "Funktioner",
        parameter: "Parameter",
        value: "Værdi",
        weight: "Vægt",
        dimensions: "Dimensioner (L × B × H)"
    },
    no: {
        overview: "Oversikt",
        keyFeatures: "Nøkkelfunksjoner",
        applications: "Anvendelser",
        technicalSpecifications: "Tekniske spesifikasjoner",
        recommendedFor: "Anbefalt for",
        businessBenefits: "Forretningsfordeler",
        recommendedProducts: "Anbefalte produkter",
        complementaryProducts: "Komplementære produkter",
        nextSteps: "Neste steg",
        companyTagline: "Ingeniørløsninger",
        brand: "Merke",
        description: "Beskrivelse",
        features: "Funksjoner",
        parameter: "Parameter",
        value: "Verdi",
        weight: "Vekt",
        dimensions: "Dimensjoner (L × B × H)"
    },
    fi: {
        overview: "Yleiskatsaus",
        keyFeatures: "Keskeiset ominaisuudet",
        applications: "Sovellukset",
        technicalSpecifications: "Tekniset tiedot",
        recommendedFor: "Suositeltu",
        businessBenefits: "Liiketoimintaedut",
        recommendedProducts: "Suositellut tuotteet",
        complementaryProducts: "Täydentävät tuotteet",
        nextSteps: "Seuraavat vaiheet",
        companyTagline: "Insinööriratkaisut",
        brand: "Brändi",
        description: "Kuvaus",
        features: "Ominaisuudet",
        parameter: "Parametri",
        value: "Arvo",
        weight: "Paino",
        dimensions: "Mitat (P × L × K)"
    },
    ms: {
        overview: "Gambaran keseluruhan",
        keyFeatures: "Ciri utama",
        applications: "Aplikasi",
        technicalSpecifications: "Spesifikasi teknikal",
        recommendedFor: "Disyorkan untuk",
        businessBenefits: "Manfaat perniagaan",
        recommendedProducts: "Produk yang disyorkan",
        complementaryProducts: "Produk pelengkap",
        nextSteps: "Langkah seterusnya",
        companyTagline: "Penyelesaian kejuruteraan",
        brand: "Jenama",
        description: "Penerangan",
        features: "Ciri-ciri",
        parameter: "Parameter",
        value: "Nilai",
        weight: "Berat",
        dimensions: "Dimensi (P × L × T)"
    },
    th: {
        overview: "ภาพรวม",
        keyFeatures: "คุณสมบัติหลัก",
        applications: "การใช้งาน",
        technicalSpecifications: "ข้อมูลจำเพาะทางเทคนิค",
        recommendedFor: "แนะนำสำหรับ",
        businessBenefits: "ประโยชน์ทางธุรกิจ",
        recommendedProducts: "ผลิตภัณฑ์ที่แนะนำ",
        complementaryProducts: "ผลิตภัณฑ์เสริม",
        nextSteps: "ขั้นตอนถัดไป",
        companyTagline: "โซลูชันวิศวกรรม",
        brand: "แบรนด์",
        description: "คำอธิบาย",
        features: "คุณสมบัติ",
        parameter: "พารามิเตอร์",
        value: "ค่า",
        weight: "น้ำหนัก",
        dimensions: "ขนาด (ย × ก × ส)"
    },
    ro: {
        overview: "Prezentare generală",
        keyFeatures: "Caracteristici cheie",
        applications: "Aplicații",
        technicalSpecifications: "Specificații tehnice",
        recommendedFor: "Recomandat pentru",
        businessBenefits: "Beneficii de business",
        recommendedProducts: "Produse recomandate",
        complementaryProducts: "Produse complementare",
        nextSteps: "Pașii următori",
        companyTagline: "Soluții de inginerie",
        brand: "Brand",
        description: "Descriere",
        features: "Caracteristici",
        parameter: "Parametru",
        value: "Valoare",
        weight: "Greutate",
        dimensions: "Dimensiuni (L × l × H)"
    },
    ja: {
        overview: "概要",
        keyFeatures: "主な特長",
        applications: "アプリケーション",
        technicalSpecifications: "技術仕様",
        recommendedFor: "推奨用途",
        businessBenefits: "ビジネス上のメリット",
        recommendedProducts: "推奨製品",
        complementaryProducts: "関連・補完製品",
        nextSteps: "次のステップ",
        companyTagline: "エンジニアリングソリューション",
        brand: "ブランド",
        description: "説明",
        features: "特長",
        parameter: "項目",
        value: "値",
        weight: "重量",
        dimensions: "寸法（L × W × H）"
    },
    ko: {
        overview: "개요",
        keyFeatures: "주요 특징",
        applications: "적용 분야",
        technicalSpecifications: "기술 사양",
        recommendedFor: "권장 대상",
        businessBenefits: "비즈니스 이점",
        recommendedProducts: "추천 제품",
        complementaryProducts: "보완 제품",
        nextSteps: "다음 단계",
        companyTagline: "엔지니어링 솔루션",
        brand: "브랜드",
        description: "설명",
        features: "특징",
        parameter: "항목",
        value: "값",
        weight: "중량",
        dimensions: "치수 (L × W × H)"
    },
    "zh-cn": {
        overview: "概述",
        keyFeatures: "主要特点",
        applications: "应用",
        technicalSpecifications: "技术规格",
        recommendedFor: "推荐用于",
        businessBenefits: "业务优势",
        recommendedProducts: "推荐产品",
        complementaryProducts: "配套产品",
        nextSteps: "后续步骤",
        companyTagline: "工程解决方案",
        brand: "品牌",
        description: "描述",
        features: "特点",
        parameter: "参数",
        value: "数值",
        weight: "重量",
        dimensions: "尺寸（长 × 宽 × 高）"
    },
    "zh-tw": {
        overview: "概述",
        keyFeatures: "主要特點",
        applications: "應用",
        technicalSpecifications: "技術規格",
        recommendedFor: "建議用於",
        businessBenefits: "業務優勢",
        recommendedProducts: "推薦產品",
        complementaryProducts: "配套產品",
        nextSteps: "後續步驟",
        companyTagline: "工程解決方案",
        brand: "品牌",
        description: "描述",
        features: "特點",
        parameter: "參數",
        value: "數值",
        weight: "重量",
        dimensions: "尺寸（長 × 寬 × 高）"
    },
    hi: {
        overview: "अवलोकन",
        keyFeatures: "मुख्य विशेषताएँ",
        applications: "अनुप्रयोग",
        technicalSpecifications: "तकनीकी विनिर्देश",
        recommendedFor: "इसके लिए अनुशंसित",
        businessBenefits: "व्यावसायिक लाभ",
        recommendedProducts: "अनुशंसित उत्पाद",
        complementaryProducts: "पूरक उत्पाद",
        nextSteps: "अगले चरण",
        companyTagline: "इंजीनियरिंग समाधान",
        brand: "ब्रांड",
        description: "विवरण",
        features: "विशेषताएँ",
        parameter: "पैरामीटर",
        value: "मान",
        weight: "वजन",
        dimensions: "आयाम (L × W × H)"
    },
    ar: {
        overview: "نظرة عامة",
        keyFeatures: "الميزات الرئيسية",
        applications: "التطبيقات",
        technicalSpecifications: "المواصفات الفنية",
        recommendedFor: "موصى به لـ",
        businessBenefits: "فوائد الأعمال",
        recommendedProducts: "المنتجات الموصى بها",
        complementaryProducts: "المنتجات التكميلية",
        nextSteps: "الخطوات التالية",
        companyTagline: "حلول هندسية",
        brand: "العلامة التجارية",
        description: "الوصف",
        features: "الميزات",
        parameter: "المعامل",
        value: "القيمة",
        weight: "الوزن",
        dimensions: "الأبعاد (ط × ع × ا)"
    },
    he: {
        overview: "סקירה כללית",
        keyFeatures: "מאפיינים עיקריים",
        applications: "יישומים",
        technicalSpecifications: "מפרטים טכניים",
        recommendedFor: "מומלץ עבור",
        businessBenefits: "יתרונות עסקיים",
        recommendedProducts: "מוצרים מומלצים",
        complementaryProducts: "מוצרים משלימים",
        nextSteps: "השלבים הבאים",
        companyTagline: "פתרונות הנדסיים",
        brand: "מותג",
        description: "תיאור",
        features: "מאפיינים",
        parameter: "פרמטר",
        value: "ערך",
        weight: "משקל",
        dimensions: "מידות (א × ר × ג)"
    }
};

/**
 * Technical-specification row labels (English source keys → localized label).
 * Values, units, and model codes stay unchanged; only human-readable labels translate.
 * Pattern helper: "ranges available" + optional model code (e.g. PA-21Y).
 */
const SPECIFICATION_LABELS = {
    en: {
        "weight": "Weight",
        "dimensions (l x w x h)": "Dimensions (L × W × H)",
        "dimensions": "Dimensions",
        "brand": "Brand",
        "description": "Description",
        "features": "Features",
        "feature": "Feature",
        "country of origin": "Country of Origin",
        "hts code": "HTS Code",
        "product code": "Product code",
        "ranges available": "Ranges available",
        "temperature ranges available": "Temperature ranges available",
        "temperatura ranges available": "Temperature ranges available",
        "power supply": "Power Supply",
        "output": "Output",
        "accuracy": "Accuracy",
        "temperature range": "Temperature Range",
        "working temperature": "Working Temperature",
        "distance range": "Distance Range",
        "signal output digital": "Signal Output Digital",
        "signal output analog": "Signal Output Analog",
        "protection class": "Protection Class",
        "protection grade": "Protection Grade",
        "protection": "Protection",
        "laser": "Laser",
        "laser shape": "Laser Shape",
        "resolution": "Resolution",
        "connector": "Connector",
        "available strokes": "Available strokes",
        "technology": "Technology",
        "measurement type": "Measurement Type",
        "diameter": "Diameter",
        "body diameter": "Body diameter",
        "sensitivity": "Sensitivity",
        "frequency range": "Frequency Range",
        "dynamic range lower limit": "Dynamic range lower limit",
        "dynamic range upper limit": "Dynamic range upper limit",
        "repeatibility": "Repeatability",
        "repeatability": "Repeatability",
        "teds support": "TEDS support",
        "mounting options": "Mounting options",
        "electrical connection": "Electrical connection",
        "output voltage": "Output Voltage",
        "linearity": "Linearity",
        "mechanical stroke": "Mechanical Stroke",
        "supply voltage": "Supply Voltage",
        "case material": "Case Material",
        "housing material": "Housing Material",
        "current consumption": "Current Consumption",
        "specification": "Specification"
    },
    it: {
        "weight": "Peso",
        "dimensions (l x w x h)": "Dimensioni (L × W × H)",
        "dimensions": "Dimensioni",
        "brand": "Marchio",
        "description": "Descrizione",
        "features": "Caratteristiche",
        "feature": "Caratteristica",
        "country of origin": "Paese di origine",
        "hts code": "Codice HTS",
        "product code": "Codice prodotto",
        "ranges available": "Range disponibili",
        "temperature ranges available": "Range di temperatura disponibili",
        "temperatura ranges available": "Range di temperatura disponibili",
        "power supply": "Alimentazione",
        "output": "Uscita",
        "accuracy": "Precisione",
        "temperature range": "Range di temperatura",
        "working temperature": "Temperatura di esercizio",
        "distance range": "Campo di distanza",
        "signal output digital": "Uscita segnale digitale",
        "signal output analog": "Uscita segnale analogico",
        "protection class": "Classe di protezione",
        "protection grade": "Grado di protezione",
        "protection": "Protezione",
        "laser": "Laser",
        "laser shape": "Forma del laser",
        "resolution": "Risoluzione",
        "connector": "Connettore",
        "available strokes": "Corse disponibili",
        "technology": "Tecnologia",
        "measurement type": "Tipo di misura",
        "diameter": "Diametro",
        "body diameter": "Diametro corpo",
        "sensitivity": "Sensibilità",
        "frequency range": "Range di frequenza",
        "dynamic range lower limit": "Limite inferiore del range dinamico",
        "dynamic range upper limit": "Limite superiore del range dinamico",
        "repeatibility": "Ripetibilità",
        "repeatability": "Ripetibilità",
        "teds support": "Supporto TEDS",
        "mounting options": "Opzioni di montaggio",
        "electrical connection": "Connessione elettrica",
        "output voltage": "Tensione di uscita",
        "linearity": "Linearità",
        "mechanical stroke": "Corsa meccanica",
        "supply voltage": "Tensione di alimentazione",
        "case material": "Materiale del case",
        "housing material": "Materiale dell'alloggiamento",
        "current consumption": "Consumo di corrente",
        "specification": "Specifica"
    },
    de: {
        "weight": "Gewicht",
        "dimensions (l x w x h)": "Abmessungen (L × B × H)",
        "dimensions": "Abmessungen",
        "brand": "Marke",
        "description": "Beschreibung",
        "features": "Merkmale",
        "feature": "Merkmal",
        "country of origin": "Herkunftsland",
        "hts code": "HTS-Code",
        "product code": "Produktcode",
        "ranges available": "Verfügbare Messbereiche",
        "temperature ranges available": "Verfügbare Temperaturbereiche",
        "temperatura ranges available": "Verfügbare Temperaturbereiche",
        "power supply": "Stromversorgung",
        "output": "Ausgang",
        "accuracy": "Genauigkeit",
        "temperature range": "Temperaturbereich",
        "working temperature": "Betriebstemperatur",
        "distance range": "Abstandsbereich",
        "signal output digital": "Digitaler Signalausgang",
        "signal output analog": "Analoger Signalausgang",
        "protection class": "Schutzart",
        "protection grade": "Schutzgrad",
        "protection": "Schutz",
        "laser": "Laser",
        "laser shape": "Laserform",
        "resolution": "Auflösung",
        "connector": "Stecker",
        "available strokes": "Verfügbare Hübe",
        "technology": "Technologie",
        "measurement type": "Messart",
        "diameter": "Durchmesser",
        "body diameter": "Gehäusedurchmesser",
        "sensitivity": "Empfindlichkeit",
        "frequency range": "Frequenzbereich",
        "dynamic range lower limit": "Untere Grenze des Dynamikbereichs",
        "dynamic range upper limit": "Obere Grenze des Dynamikbereichs",
        "repeatibility": "Wiederholgenauigkeit",
        "repeatability": "Wiederholgenauigkeit",
        "teds support": "TEDS-Unterstützung",
        "mounting options": "Montageoptionen",
        "electrical connection": "Elektrischer Anschluss",
        "output voltage": "Ausgangsspannung",
        "linearity": "Linearität",
        "mechanical stroke": "Mechanischer Hub",
        "supply voltage": "Versorgungsspannung",
        "case material": "Gehäusematerial",
        "housing material": "Gehäusematerial",
        "current consumption": "Stromverbrauch",
        "specification": "Spezifikation"
    },
    fr: {
        "weight": "Poids",
        "dimensions (l x w x h)": "Dimensions (L × l × H)",
        "dimensions": "Dimensions",
        "brand": "Marque",
        "description": "Description",
        "features": "Caractéristiques",
        "feature": "Caractéristique",
        "country of origin": "Pays d'origine",
        "hts code": "Code HTS",
        "product code": "Code produit",
        "ranges available": "Gammes disponibles",
        "temperature ranges available": "Plages de température disponibles",
        "temperatura ranges available": "Plages de température disponibles",
        "power supply": "Alimentation",
        "output": "Sortie",
        "accuracy": "Précision",
        "temperature range": "Plage de température",
        "working temperature": "Température de fonctionnement",
        "distance range": "Plage de distance",
        "signal output digital": "Sortie signal numérique",
        "signal output analog": "Sortie signal analogique",
        "protection class": "Classe de protection",
        "protection grade": "Degré de protection",
        "protection": "Protection",
        "laser": "Laser",
        "laser shape": "Forme du laser",
        "resolution": "Résolution",
        "connector": "Connecteur",
        "available strokes": "Courses disponibles",
        "technology": "Technologie",
        "measurement type": "Type de mesure",
        "diameter": "Diamètre",
        "body diameter": "Diamètre du corps",
        "sensitivity": "Sensibilité",
        "frequency range": "Plage de fréquence",
        "dynamic range lower limit": "Limite inférieure de la plage dynamique",
        "dynamic range upper limit": "Limite supérieure de la plage dynamique",
        "repeatibility": "Répétabilité",
        "repeatability": "Répétabilité",
        "teds support": "Prise en charge TEDS",
        "mounting options": "Options de montage",
        "electrical connection": "Connexion électrique",
        "output voltage": "Tension de sortie",
        "linearity": "Linéarité",
        "mechanical stroke": "Course mécanique",
        "supply voltage": "Tension d'alimentation",
        "case material": "Matériau du boîtier",
        "housing material": "Matériau du boîtier",
        "current consumption": "Consommation de courant",
        "specification": "Spécification"
    },
    es: {
        "weight": "Peso",
        "dimensions (l x w x h)": "Dimensiones (L × An × Al)",
        "dimensions": "Dimensiones",
        "brand": "Marca",
        "description": "Descripción",
        "features": "Características",
        "feature": "Característica",
        "country of origin": "País de origen",
        "hts code": "Código HTS",
        "product code": "Código de producto",
        "ranges available": "Rangos disponibles",
        "temperature ranges available": "Rangos de temperatura disponibles",
        "temperatura ranges available": "Rangos de temperatura disponibles",
        "power supply": "Fuente de alimentación",
        "output": "Salida",
        "accuracy": "Precisión",
        "temperature range": "Rango de temperatura",
        "working temperature": "Temperatura de trabajo",
        "distance range": "Rango de distancia",
        "signal output digital": "Salida de señal digital",
        "signal output analog": "Salida de señal analógica",
        "protection class": "Clase de protección",
        "protection grade": "Grado de protección",
        "protection": "Protección",
        "laser": "Láser",
        "laser shape": "Forma del láser",
        "resolution": "Resolución",
        "connector": "Conector",
        "available strokes": "Carreras disponibles",
        "technology": "Tecnología",
        "measurement type": "Tipo de medición",
        "diameter": "Diámetro",
        "body diameter": "Diámetro del cuerpo",
        "sensitivity": "Sensibilidad",
        "frequency range": "Rango de frecuencia",
        "dynamic range lower limit": "Límite inferior del rango dinámico",
        "dynamic range upper limit": "Límite superior del rango dinámico",
        "repeatibility": "Repetibilidad",
        "repeatability": "Repetibilidad",
        "teds support": "Soporte TEDS",
        "mounting options": "Opciones de montaje",
        "electrical connection": "Conexión eléctrica",
        "output voltage": "Tensión de salida",
        "linearity": "Linealidad",
        "mechanical stroke": "Carrera mecánica",
        "supply voltage": "Tensión de alimentación",
        "case material": "Material de la carcasa",
        "housing material": "Material de la carcasa",
        "current consumption": "Consumo de corriente",
        "specification": "Especificación"
    },
    pt: {
        "weight": "Peso",
        "dimensions (l x w x h)": "Dimensões (C × L × A)",
        "dimensions": "Dimensões",
        "brand": "Marca",
        "description": "Descrição",
        "features": "Características",
        "feature": "Característica",
        "country of origin": "País de origem",
        "hts code": "Código HTS",
        "product code": "Código do produto",
        "ranges available": "Faixas disponíveis",
        "temperature ranges available": "Faixas de temperatura disponíveis",
        "temperatura ranges available": "Faixas de temperatura disponíveis",
        "power supply": "Fonte de alimentação",
        "output": "Saída",
        "accuracy": "Precisão",
        "temperature range": "Faixa de temperatura",
        "working temperature": "Temperatura de trabalho",
        "distance range": "Faixa de distância",
        "signal output digital": "Saída de sinal digital",
        "signal output analog": "Saída de sinal analógico",
        "protection class": "Classe de proteção",
        "protection grade": "Grau de proteção",
        "protection": "Proteção",
        "laser": "Laser",
        "laser shape": "Formato do laser",
        "resolution": "Resolução",
        "connector": "Conector",
        "available strokes": "Cursos disponíveis",
        "technology": "Tecnologia",
        "measurement type": "Tipo de medição",
        "diameter": "Diâmetro",
        "body diameter": "Diâmetro do corpo",
        "sensitivity": "Sensibilidade",
        "frequency range": "Faixa de frequência",
        "dynamic range lower limit": "Limite inferior da faixa dinâmica",
        "dynamic range upper limit": "Limite superior da faixa dinâmica",
        "repeatibility": "Repetibilidade",
        "repeatability": "Repetibilidade",
        "teds support": "Suporte TEDS",
        "mounting options": "Opções de montagem",
        "electrical connection": "Conexão elétrica",
        "output voltage": "Tensão de saída",
        "linearity": "Linearidade",
        "mechanical stroke": "Curso mecânico",
        "supply voltage": "Tensão de alimentação",
        "case material": "Material do invólucro",
        "housing material": "Material do invólucro",
        "current consumption": "Consumo de corrente",
        "specification": "Especificação"
    },
    ja: {
        "weight": "重量",
        "dimensions (l x w x h)": "寸法（L × W × H）",
        "dimensions": "寸法",
        "brand": "ブランド",
        "description": "説明",
        "features": "特長",
        "feature": "特長",
        "country of origin": "原産国",
        "hts code": "HTSコード",
        "product code": "製品コード",
        "ranges available": "対応レンジ",
        "temperature ranges available": "対応温度範囲",
        "temperatura ranges available": "対応温度範囲",
        "power supply": "電源",
        "output": "出力",
        "accuracy": "精度",
        "temperature range": "温度範囲",
        "working temperature": "動作温度",
        "distance range": "距離レンジ",
        "signal output digital": "デジタル信号出力",
        "signal output analog": "アナログ信号出力",
        "protection class": "保護等級",
        "protection grade": "保護等級",
        "protection": "保護",
        "laser": "レーザー",
        "laser shape": "レーザー形状",
        "resolution": "分解能",
        "connector": "コネクタ",
        "available strokes": "対応ストローク",
        "technology": "技術",
        "measurement type": "測定タイプ",
        "diameter": "直径",
        "body diameter": "本体直径",
        "sensitivity": "感度",
        "frequency range": "周波数範囲",
        "dynamic range lower limit": "ダイナミックレンジ下限",
        "dynamic range upper limit": "ダイナミックレンジ上限",
        "repeatibility": "再現性",
        "repeatability": "再現性",
        "teds support": "TEDS対応",
        "mounting options": "取付オプション",
        "electrical connection": "電気接続",
        "output voltage": "出力電圧",
        "linearity": "直線性",
        "mechanical stroke": "メカニカルストローク",
        "supply voltage": "供給電圧",
        "case material": "ケース材質",
        "housing material": "ハウジング材質",
        "current consumption": "消費電流",
        "specification": "仕様"
    }
};

// Alias Romance / Nordic packs that share close terminology with a primary map.
SPECIFICATION_LABELS.nl = { ...SPECIFICATION_LABELS.de, "ranges available": "Beschikbare bereiken", "power supply": "Voeding", "output": "Uitgang", "accuracy": "Nauwkeurigheid", "country of origin": "Land van herkomst", "product code": "Productcode", "temperature range": "Temperatuurbereik", "temperature ranges available": "Beschikbare temperatuurbereiken", "temperatura ranges available": "Beschikbare temperatuurbereiken" };
SPECIFICATION_LABELS.pl = { ...SPECIFICATION_LABELS.en, "ranges available": "Dostępne zakresy", "power supply": "Zasilanie", "output": "Wyjście", "accuracy": "Dokładność", "country of origin": "Kraj pochodzenia", "product code": "Kod produktu", "temperature range": "Zakres temperatury", "temperature ranges available": "Dostępne zakresy temperatury", "temperatura ranges available": "Dostępne zakresy temperatury", "weight": "Waga", "dimensions (l x w x h)": "Wymiary (D × S × W)" };
SPECIFICATION_LABELS.sv = { ...SPECIFICATION_LABELS.en, "ranges available": "Tillgängliga områden", "power supply": "Strömförsörjning", "output": "Utgång", "accuracy": "Noggrannhet", "country of origin": "Ursprungsland", "product code": "Produktkod", "temperature range": "Temperaturområde", "temperature ranges available": "Tillgängliga temperaturområden", "temperatura ranges available": "Tillgängliga temperaturområden", "weight": "Vikt" };
SPECIFICATION_LABELS.da = { ...SPECIFICATION_LABELS.sv };
SPECIFICATION_LABELS.no = { ...SPECIFICATION_LABELS.sv };
SPECIFICATION_LABELS.fi = { ...SPECIFICATION_LABELS.en, "ranges available": "Saatavilla olevat alueet", "power supply": "Virtalähde", "output": "Lähtö", "accuracy": "Tarkkuus", "country of origin": "Alkuperämaa", "product code": "Tuotekoodi", "temperature range": "Lämpötila-alue", "temperature ranges available": "Saatavilla olevat lämpötila-alueet", "temperatura ranges available": "Saatavilla olevat lämpötila-alueet", "weight": "Paino" };
SPECIFICATION_LABELS.ro = { ...SPECIFICATION_LABELS.it, "ranges available": "Intervale disponibile", "power supply": "Alimentare", "output": "Ieșire", "accuracy": "Precizie", "country of origin": "Țara de origine", "product code": "Cod produs" };
SPECIFICATION_LABELS.ms = { ...SPECIFICATION_LABELS.en, "ranges available": "Julat tersedia", "power supply": "Bekalan kuasa", "output": "Output", "accuracy": "Ketepatan", "country of origin": "Negara asal", "product code": "Kod produk" };
// Full Thai pack (do not spread English — that made lookup "succeed" with EN text).
SPECIFICATION_LABELS.th = {
    "weight": "น้ำหนัก",
    "dimensions (l x w x h)": "ขนาด (ย × ก × ส)",
    "dimensions": "ขนาด",
    "brand": "แบรนด์",
    "description": "คำอธิบาย",
    "features": "คุณสมบัติ",
    "feature": "คุณสมบัติ",
    "country of origin": "ประเทศต้นทาง",
    "hts code": "รหัส HTS",
    "product code": "รหัสสินค้า",
    "ranges available": "ช่วงที่รองรับ",
    "temperature ranges available": "ช่วงอุณหภูมิที่รองรับ",
    "temperatura ranges available": "ช่วงอุณหภูมิที่รองรับ",
    "power supply": "แหล่งจ่ายไฟ",
    "output": "เอาต์พุต",
    "accuracy": "ความแม่นยำ",
    "temperature range": "ช่วงอุณหภูมิ",
    "working temperature": "อุณหภูมิการทำงาน",
    "distance range": "ช่วงระยะ",
    "signal output digital": "เอาต์พุตสัญญาณดิจิทัล",
    "signal output analog": "เอาต์พุตสัญญาณแอนะล็อก",
    "protection class": "คลาสการป้องกัน",
    "protection grade": "ระดับการป้องกัน",
    "protection": "การป้องกัน",
    "laser": "เลเซอร์",
    "laser shape": "รูปทรงเลเซอร์",
    "resolution": "ความละเอียด",
    "connector": "ขั้วต่อ",
    "available strokes": "ช่วงระยะชักที่มี",
    "technology": "เทคโนโลยี",
    "measurement type": "ประเภทการวัด",
    "diameter": "เส้นผ่านศูนย์กลาง",
    "body diameter": "เส้นผ่านศูนย์กลางตัวเรือน",
    "sensitivity": "ความไว",
    "frequency range": "ช่วงความถี่",
    "dynamic range lower limit": "ขีดจำกัดล่างของช่วงไดนามิก",
    "dynamic range upper limit": "ขีดจำกัดบนของช่วงไดนามิก",
    "repeatibility": "ความสามารถในการทำซ้ำ",
    "repeatability": "ความสามารถในการทำซ้ำ",
    "teds support": "รองรับ TEDS",
    "mounting options": "ตัวเลือกการติดตั้ง",
    "electrical connection": "การเชื่อมต่อไฟฟ้า",
    "output voltage": "แรงดันเอาต์พุต",
    "linearity": "ความเป็นเส้นตรง",
    "independent linearity": "ความเป็นเส้นตรงอิสระ",
    "indipendent linearity": "ความเป็นเส้นตรงอิสระ",
    "mechanical stroke": "ระยะชักเชิงกล",
    "supply voltage": "แรงดันไฟฟ้าจ่าย",
    "case material": "วัสดุเคส",
    "housing material": "วัสดุตัวเรือน",
    "current consumption": "กระแสไฟฟ้าที่ใช้",
    "specification": "ข้อมูลจำเพาะ",
    "resistance": "ความต้านทาน",
    "life cycles at 250 mm/sec": "อายุการใช้งานที่ 250 มม./วินาที"
};
SPECIFICATION_LABELS.ko = { ...SPECIFICATION_LABELS.en, "ranges available": "사용 가능 범위", "power supply": "전원", "output": "출력", "accuracy": "정확도", "country of origin": "원산지", "product code": "제품 코드", "temperature range": "온도 범위", "temperature ranges available": "사용 가능 온도 범위", "temperatura ranges available": "사용 가능 온도 범위", "weight": "중량" };
SPECIFICATION_LABELS["zh-cn"] = { ...SPECIFICATION_LABELS.en, "ranges available": "可用量程", "power supply": "电源", "output": "输出", "accuracy": "精度", "country of origin": "原产国", "product code": "产品代码", "temperature range": "温度范围", "temperature ranges available": "可用温度范围", "temperatura ranges available": "可用温度范围", "weight": "重量" };
SPECIFICATION_LABELS["zh-tw"] = { ...SPECIFICATION_LABELS["zh-cn"], "ranges available": "可用量程", "country of origin": "原產國", "product code": "產品代碼" };
SPECIFICATION_LABELS.hi = { ...SPECIFICATION_LABELS.en, "ranges available": "उपलब्ध रेंज", "power supply": "पावर सप्लाई", "output": "आउटपुट", "accuracy": "सटीकता", "country of origin": "मूल देश", "product code": "उत्पाद कोड" };
SPECIFICATION_LABELS.ar = { ...SPECIFICATION_LABELS.en, "ranges available": "النطاقات المتاحة", "power supply": "مصدر الطاقة", "output": "الخرج", "accuracy": "الدقة", "country of origin": "بلد المنشأ", "product code": "رمز المنتج" };
SPECIFICATION_LABELS.he = { ...SPECIFICATION_LABELS.en, "ranges available": "טווחים זמינים", "power supply": "ספק כוח", "output": "פלט", "accuracy": "דיוק", "country of origin": "ארץ מקור", "product code": "קוד מוצר" };
SPECIFICATION_LABELS["pt-br"] = SPECIFICATION_LABELS.pt;

const LANGUAGE_ALIASES = {
    // Keep in sync with pageo/data/agent-by-language.js AGENT_BY_LANGUAGE_PREFIX keys.
    nb: "no",
    nn: "no",
    "pt-br": "pt-br",
    "en-us": "en",
    "en-gb": "en",
    "en-in": "en",
    "es-mx": "es",
    "es-es": "es",
    "es-ar": "es",
    "es-co": "es",
    "zh-chs": "zh-cn",
    "zh-cht": "zh-tw",
    "zh-hans": "zh-cn",
    "zh-hant": "zh-tw",
    iw: "he"
};

// Agent language keys from agent-by-language.js -> datasheet label pack code.
const AGENT_LANGUAGE_LABEL_CODES = {
    it: "it",
    ja: "ja",
    nb: "no",
    de: "de",
    fr: "fr",
    es: "es",
    nl: "nl",
    pl: "pl",
    pt: "pt",
    "pt-br": "pt-br",
    sv: "sv",
    ro: "ro",
    th: "th",
    ms: "ms",
    da: "da",
    fi: "fi",
    no: "no",
    "zh-chs": "zh-cn",
    "zh-cht": "zh-tw",
    en: "en",
    "en-in": "en",
    "en-us": "en",
    "en-gb": "en"
};

function normalizeLanguageText(input = "") {
    if (Array.isArray(input)) {
        input = input[0] || "";
    } else if (input && typeof input === "object") {
        input = input.code || input.language || input.value || "";
    }

    return String(input || "")
        .trim()
        .toLowerCase()
        .replace(/_/g, "-");
}

function resolveLanguageCode(input = "") {
    const text = normalizeLanguageText(input);

    if (!text) {
        return "en";
    }

    if (LANGUAGE_ALIASES[text]) {
        return LANGUAGE_ALIASES[text];
    }

    if (AGENT_LANGUAGE_LABEL_CODES[text]) {
        return AGENT_LANGUAGE_LABEL_CODES[text];
    }

    const candidates = [text];
    const parts = text.split("-");
    if (parts.length > 1) {
        candidates.push(parts.slice(0, 2).join("-"));
        candidates.push(parts[0]);
    }

    for (const candidate of candidates) {
        if (LANGUAGE_ALIASES[candidate]) {
            return LANGUAGE_ALIASES[candidate];
        }

        if (AGENT_LANGUAGE_LABEL_CODES[candidate]) {
            return AGENT_LANGUAGE_LABEL_CODES[candidate];
        }

        if (DATASHEET_LABELS[candidate]) {
            return candidate;
        }
    }

    const match = LANGUAGE_PATTERNS.find(entry =>
        entry.patterns.some(pattern =>
            text === pattern ||
            text.startsWith(`${pattern} -`) ||
            text.startsWith(`${pattern}-`) ||
            text.startsWith(`${pattern} (`) ||
            text.includes(` ${pattern} `) ||
            text.endsWith(` ${pattern}`)
        )
    );

    return match && match.code ? match.code : "en";
}

function getDatasheetLabels(input = "") {
    const code = resolveLanguageCode(input);
    return {
        ...DATASHEET_LABELS.en,
        ...(DATASHEET_LABELS[code] || {})
    };
}

const QUOTATION_LABELS = {
    en: {
        quotation: "Quotation",
        preparedFor: "Prepared for",
        introduction: "Introduction",
        recommendedProducts: "Recommended Products",
        notes: "Notes",
        pricingNote: "Pricing Note",
        disclaimer: "Disclaimer",
        product: "Product",
        sku: "SKU",
        price: "Price",
        priceOnRequest: "On request"
    },
    it: {
        quotation: "Preventivo",
        preparedFor: "Preparato per",
        introduction: "Introduzione",
        recommendedProducts: "Prodotti consigliati",
        notes: "Note",
        pricingNote: "Nota sui prezzi",
        disclaimer: "Disclaimer",
        product: "Prodotto",
        sku: "SKU",
        price: "Prezzo",
        priceOnRequest: "Su richiesta"
    },
    de: {
        quotation: "Angebot",
        preparedFor: "Erstellt für",
        introduction: "Einleitung",
        recommendedProducts: "Empfohlene Produkte",
        notes: "Hinweise",
        pricingNote: "Preishinweis",
        disclaimer: "Haftungsausschluss",
        product: "Produkt",
        sku: "SKU",
        price: "Preis",
        priceOnRequest: "Auf Anfrage"
    },
    fr: {
        quotation: "Devis",
        preparedFor: "Préparé pour",
        introduction: "Introduction",
        recommendedProducts: "Produits recommandés",
        notes: "Notes",
        pricingNote: "Note tarifaire",
        disclaimer: "Avertissement",
        product: "Produit",
        sku: "SKU",
        price: "Prix",
        priceOnRequest: "Sur demande"
    },
    es: {
        quotation: "Presupuesto",
        preparedFor: "Preparado para",
        introduction: "Introducción",
        recommendedProducts: "Productos recomendados",
        notes: "Notas",
        pricingNote: "Nota de precios",
        disclaimer: "Aviso legal",
        product: "Producto",
        sku: "SKU",
        price: "Precio",
        priceOnRequest: "Bajo petición"
    },
    ja: {
        quotation: "お見積もり",
        preparedFor: "宛先",
        introduction: "はじめに",
        recommendedProducts: "推奨製品",
        notes: "備考",
        pricingNote: "価格に関する注記",
        disclaimer: "免責事項",
        product: "製品",
        sku: "SKU",
        price: "価格",
        priceOnRequest: "応相談"
    }
};

function getQuotationLabels(input = "") {
    const code = resolveLanguageCode(input);
    return {
        ...QUOTATION_LABELS.en,
        ...(QUOTATION_LABELS[code] || {})
    };
}

function normalizeSpecLabelKey(label = "") {
    return String(label || "")
        .replace(/&amp;/gi, "&")
        .replace(/&times;/gi, "x")
        .replace(/[×✕]/g, "x")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

function lookupSpecLabel(map, key) {
    if (!map || !key) {
        return null;
    }
    return map[key] || null;
}

/**
 * Translate a technical-specification row label into the customer language.
 * Keeps model/part codes (e.g. PA-21Y) and never alters values.
 */
function translateSpecificationLabel(label, language = "") {
    const original = String(label || "").trim();
    if (!original) {
        return original;
    }

    const code = resolveLanguageCode(language);
    const enMap = SPECIFICATION_LABELS.en || {};
    const langMap = SPECIFICATION_LABELS[code] || {};
    const key = normalizeSpecLabelKey(original);

    const pickTranslated = (lookupKey) => {
        const langHit = lookupSpecLabel(langMap, lookupKey);
        const enHit = lookupSpecLabel(enMap, lookupKey);
        if (code === "en") {
            return enHit || null;
        }
        // Ignore English values copied via `{ ...en, overrides }` language packs.
        if (langHit && langHit !== enHit) {
            return langHit;
        }
        return null;
    };

    const exact = pickTranslated(key);
    if (exact) {
        return exact;
    }

    // "Independent/Indipendent Linearity"
    if (/^ind\.?e?pendent\s+linearity$/i.test(original) || /^indipendent\s+linearity$/i.test(original)) {
        return (
            pickTranslated("independent linearity") ||
            pickTranslated("indipendent linearity") ||
            pickTranslated("linearity") ||
            original
        );
    }

    // "Life cycles at 250 mm/sec" (exact key first, then generic)
    if (/^life cycles?\b/i.test(original)) {
        const lifeExact =
            pickTranslated(key) ||
            pickTranslated("life cycles at 250 mm/sec") ||
            pickTranslated("life cycles");
        if (lifeExact) {
            return lifeExact;
        }
    }

    // "Ranges available PA-21Y" / "Temperatura Ranges available" / "Temperature ranges available"
    const rangesMatch = original.match(
        /^(temperatura\s+ranges?\s+available|temperature\s+ranges?\s+available|ranges?\s+available)(?:\s+(.+))?$/i
    );
    if (rangesMatch) {
        const modelCode = String(rangesMatch[2] || "").trim();
        const baseKey = /temp/i.test(rangesMatch[1])
            ? "temperature ranges available"
            : "ranges available";
        const base =
            pickTranslated(baseKey) ||
            lookupSpecLabel(enMap, baseKey) ||
            original;
        return modelCode ? `${base} ${modelCode}` : base;
    }

    // "Temperature Range VLP" / "Temperature Range"
    const tempMatch = original.match(/^temperature range(?:\s+(.+))?$/i);
    if (tempMatch) {
        const modelCode = String(tempMatch[1] || "").trim();
        const base =
            pickTranslated("temperature range") ||
            "Temperature Range";
        return modelCode ? `${base} ${modelCode}` : base;
    }

    // "VXP Mechanical Stroke"
    const strokeMatch = original.match(/^(.+?)\s+mechanical stroke$/i);
    if (strokeMatch) {
        const modelCode = String(strokeMatch[1] || "").trim();
        const base =
            pickTranslated("mechanical stroke") ||
            "Mechanical Stroke";
        return modelCode ? `${modelCode} ${base}` : base;
    }

    // "Dimensions (L x W x H)" variants
    if (/^dimensions\s*\(/i.test(original)) {
        return (
            pickTranslated("dimensions (l x w x h)") ||
            pickTranslated("dimensions") ||
            original
        );
    }

    return original;
}

function isRtlLanguage(input = "") {
    return RTL_LANGUAGES.has(resolveLanguageCode(input));
}

function getDocumentDir(input = "") {
    return isRtlLanguage(input) ? "rtl" : "ltr";
}

function getNotoSansFont(input = "") {
    return NOTO_SANS_FONTS[resolveLanguageCode(input)] || "Noto Sans";
}

function getNotoSansFontStack(input = "") {
    const code = resolveLanguageCode(input);
    const primary = getNotoSansFont(code);
    const extras = FONT_FALLBACKS[code] || [];
    const names = [primary, ...extras, "Noto Sans", "sans-serif"];
    return names
        .filter((name, index) => names.indexOf(name) === index)
        .map((name) => (name === "sans-serif" ? name : `'${name}'`))
        .join(", ");
}

function getGoogleFontsHref(input = "") {
    const code = resolveLanguageCode(input);
    const families = ["Noto+Sans:wght@400;700"];
    if (GOOGLE_FONT_FAMILIES[code]) {
        families.push(GOOGLE_FONT_FAMILIES[code]);
    }
    return `https://fonts.googleapis.com/css2?${families
        .map((family) => `family=${family}`)
        .join("&")}&display=swap`;
}

function resolveCommunicationLanguage({
    agentLanguage = "",
    contactLanguage = "",
    fallback = "en"
} = {}) {
    const agent = String(agentLanguage || "").trim();
    const contact = String(contactLanguage || "").trim();
    return agent || contact || fallback;
}

function applyEmailFont(html = "", language = "") {
    const code = resolveLanguageCode(language);
    const fontStack = getNotoSansFontStack(code);
    const dir = getDocumentDir(code);
    const align = dir === "rtl" ? "right" : "left";
    return (
        `<div lang="${code}" dir="${dir}" ` +
        `style="font-family:${fontStack};direction:${dir};text-align:${align};unicode-bidi:isolate;">` +
        `${String(html || "")}</div>`
    );
}

module.exports = {
    resolveLanguageCode,
    resolveCommunicationLanguage,
    AGENT_LANGUAGE_LABEL_CODES,
    isRtlLanguage,
    getDocumentDir,
    getDatasheetLabels,
    getQuotationLabels,
    translateSpecificationLabel,
    getNotoSansFont,
    getNotoSansFontStack,
    getGoogleFontsHref,
    applyEmailFont
};
