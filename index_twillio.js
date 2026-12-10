require("dotenv").config();

const express = require("express");
const bodyParser = require("body-parser");
const VoiceResponse = require("twilio").twiml.VoiceResponse;
const WebSocket = require("ws");
const http = require("http");
const emailWebhookRouter = require("./elevanlabswebhook");
const parsePhoneNumber = require("libphonenumber-js");
//const { sendSlackNotification } = require("./slack");

const {
  muLawToPCM,
  pcmToMuLaw,
  downsamplePcm16,
  sendMuLawToTwilioInChunks,
} = require("./audio-utils");

const app = express();
app.use(bodyParser.urlencoded({ extended: false }));
app.use(express.json());
app.use("/", emailWebhookRouter);

const PUBLIC_HOST = process.env.PUBLIC_HOST || "twilio.163.53.177.63.sslip.io";
const PUBLIC_HTTPS_BASE_URL = `https://${PUBLIC_HOST}`;
const PUBLIC_WSS_BASE_URL = `wss://${PUBLIC_HOST}`;


const ELEVEN_AGENT_IDS = {
  "1": process.env.ELEVEN_AGENT_ID_1,   
  "2": process.env.ELEVEN_AGENT_ID_2,
};

// -------------------
// TWILIO ROUTES
// -------------------
const countryLanguageMap = {
  // English
  US: "en",
  GB: "en",
  AU: "en",
  NZ: "en",
  IE: "en",
  CA: "en",

  // German
  DE: "de",
  AT: "de",

  // French
  FR: "fr",
  BE: "fr",
  LU: "fr",

  // Spanish
  ES: "es",
  MX: "es",
  AR: "es",
  CO: "es",
  CL: "es",
  PE: "es",

  // Italian
  IT: "it",

  // Portuguese
  PT: "pt",
  BR: "pt",

  // Dutch
  NL: "nl",

  // Polish
  PL: "pl",

  // Turkish
  TR: "tr",

  // Arabic
  SA: "ar",
  AE: "ar",
  QA: "ar",
  KW: "ar",
  BH: "ar",
  OM: "ar",

  // Hindi / India
  IN: "hi",

  // Chinese
  CN: "zh",

  // Japanese
  JP: "ja",

  // Korean
  KR: "ko",

  // Russian
  RU: "ru",

  // Thai
  TH: "th",

  // Vietnamese
  VN: "vi",

  // Indonesian
  ID: "id"
};

function getCountryFromPhone(phone) {
  try {
    return parsePhoneNumber(phone).country;
  } catch {
    return null;
  }
}

const languagePrompts = {
  en: "Welcome to Pageo. For product information, quotations, or new inquiries, press 1. For order status or existing customer support, press 2.",

  de: "Willkommen bei Pageo. Für Produktinformationen, Angebote oder neue Anfragen drücken Sie die 1. Für Bestellstatus oder bestehenden Kundensupport drücken Sie die 2.",

  fr: "Bienvenue chez Pageo. Pour les informations sur les produits, les devis ou les nouvelles demandes, appuyez sur 1. Pour le suivi des commandes ou l'assistance aux clients existants, appuyez sur 2.",

  es: "Bienvenido a Pageo. Para información sobre productos, cotizaciones o nuevas consultas, presione 1. Para el estado de pedidos o soporte a clientes existentes, presione 2.",

  it: "Benvenuto in Pageo. Per informazioni sui prodotti, preventivi o nuove richieste, premi 1. Per lo stato degli ordini o l'assistenza ai clienti esistenti, premi 2.",

  pt: "Bem-vindo à Pageo. Para informações sobre produtos, orçamentos ou novas consultas, pressione 1. Para status de pedidos ou suporte ao cliente existente, pressione 2.",

  nl: "Welkom bij Pageo. Voor productinformatie, offertes of nieuwe aanvragen, druk op 1. Voor orderstatus of ondersteuning voor bestaande klanten, druk op 2.",

  hi: "Pageo में आपका स्वागत है। उत्पाद जानकारी, कोटेशन या नई पूछताछ के लिए 1 दबाएं। ऑर्डर स्थिति या मौजूदा ग्राहक सहायता के लिए 2 दबाएं।"
};

app.post("/voice", (req, res) => {

  console.log(req);
  const from = req?.body?.From || "+491701234567";
  const to = req?.body?.To || "Unknown";
  const callSid = req?.body?.CallSid || "unknown";
 
  console.log({
    from,
    to,
    callSid
  });

  const country = getCountryFromPhone(from);

const language =  countryLanguageMap[country] || "en";
console.log(language+" ->Language");

  const twiml = new VoiceResponse();
  const attempt = parseInt(req.query.attempt || "0", 10) || 0;

  const gather = twiml.gather({
    numDigits: 1,
    action: `${PUBLIC_HTTPS_BASE_URL}/handle-input?attempt=${attempt}`,
    method: "POST",
    actionOnEmptyResult: true,
    timeout: 5
  });
console.log('inside voice');
  gather.say("Welcome to Pageo.For product information, quotations, or new inquiries, press 1. For order status or existing customer support, press 2.");
  twiml.redirect(`${PUBLIC_HTTPS_BASE_URL}/voice?attempt=${Math.min(attempt + 1, 1)}`);

  res.type("text/xml");
  res.send(twiml.toString());

  setImmediate(() => {
 //   sendSlackNotification(`Incoming Twilio call `);

  });
}); 

// app.post("/voice", (req, res) => {
//   const twiml = new VoiceResponse();

//   const gather = twiml.gather({
//     numDigits: 1,
//     action: "/route",
//     method: "POST",
//     timeout: 10
//   });

//   gather.say(
//     "For product inquiries, press 1. For order support, press 2."
//   );

//   twiml.say("No input received. Goodbye.");
//   twiml.hangup();

//   res.type("text/xml");
//   res.send(twiml.toString());
// });

app.post("/handle-input", (req, res) => {
  const twiml = new VoiceResponse();
  const digit = req.body.Digits;
  const attempt = parseInt(req.query.attempt || "0", 10) || 0;

  if (digit === "1" || digit === "2") {
   // twiml.say("Connecting you to AI assistant.");

    twiml.connect().stream({
      url: `${PUBLIC_WSS_BASE_URL}/twilio-stream/${digit}`
    });

  } else if (!digit) {
    if (attempt === 0) {
      twiml.redirect(`${PUBLIC_HTTPS_BASE_URL}/voice?attempt=1`);
    } else {
      twiml.say("We did not receive a selection. Please call again or send an email to pageo@pageotech.com. Goodbye.");
      twiml.hangup();
    }
  } else {
    twiml.say("Invalid input.");
    twiml.redirect(`${PUBLIC_HTTPS_BASE_URL}/voice?attempt=0`);
  }

  res.type("text/xml");
  res.send(twiml.toString());
});

// -------------------
// WEBSOCKET BRIDGE
// -------------------

const server = http.createServer(app);
const wss = new WebSocket.Server({ noServer: true });

server.on("upgrade", (request, socket, head) => {
  console.log("Upgrade request:", request.url);   
  const forwardedProto = (request.headers["x-forwarded-proto"] || "").toString().split(",")[0].trim();
  const protocol = forwardedProto || (request.socket.encrypted ? "https" : "http");
  const host = request.headers.host || "172.16.17.20:3000";
  const reqUrl = new URL(request.url, `${protocol}://${host}`);
console.log('reqUrl', reqUrl);
  const routeMatch = reqUrl.pathname.match(/^\/twilio-stream\/([^/]+)$/);
  if (routeMatch) {
    console.log("WebSocket route matched ✅");

    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit("connection", ws, request, reqUrl);
    });
  } else {
    socket.destroy();
  }
});

wss.on("connection", (twilioSocket, request, reqUrl) => {
  console.log("🔥 Twilio connected");
  const route = reqUrl.pathname.split("/").pop();
  const agentId = ELEVEN_AGENT_IDS[route] || ELEVEN_AGENT_IDS["1"];
  console.log("Selected agent route:", route, "->", agentId);
  let streamSid = null;
  let elevenReadyForAudio = false;
  let elevenInputAudioFormat = "pcm_16000";
  let elevenOutputAudioFormat = "pcm_16000";
  const pendingAudioChunks = [];
  const outboundTwilioQueue = [];
  let sentTwilioFrames = 0;
  const twilioPlaybackTimer = setInterval(() => {
    if (!streamSid || outboundTwilioQueue.length === 0) return;
    const payload = outboundTwilioQueue.shift();
    if (twilioSocket.readyState === WebSocket.OPEN) {
      twilioSocket.send(JSON.stringify({
        event: "media",
        streamSid,
        media: { payload }
      }));
      sentTwilioFrames++;
      if (sentTwilioFrames % 50 === 0) {
        console.log("Sent Twilio audio frames:", sentTwilioFrames);
      }
    }
  }, 20);

  const elevenSocket = new WebSocket(
    `wss://api.elevenlabs.io/v1/convai/conversation?agent_id=${agentId}`,
    {
      headers: {
        "xi-api-key": process.env.ELEVEN_API_KEY,
      },
    }
  );

  let isElevenReady = false;
elevenSocket.on("open", () => {
  console.log("✅ Connected to ElevenLabs");
  isElevenReady = true;

  // Step 1: Init
  elevenSocket.send(JSON.stringify({
    type: "conversation_initiation_client_data",
    conversation_config_override: {
      user_input_audio_format: "ulaw_8000",
      agent_output_audio_format: "ulaw_8000"
    }
  }));
});

elevenSocket.on("message", (msg) => {
  let response;
  try {
    response = JSON.parse(msg.toString());
  } catch (e) {
    console.log("Invalid JSON from ElevenLabs");
    return;
  }

  if (response.type === "audio" && response.audio_event) {
    console.log("ElevenLabs audio event:", {
      type: response.type,
      event_id: response.audio_event.event_id,
      audio_base_64_length: (response.audio_event.audio_base_64 || "").length
    });
  } else {
    console.log("ElevenLabs FULL:", response);
  }
  console.log("ElevenLabs type:", response.type);

  // ConvAI keepalive support
  if (response.type === "ping" && response.ping_event && response.ping_event.event_id) {
    if (elevenSocket.readyState === WebSocket.OPEN) {
      elevenSocket.send(JSON.stringify({
        type: "pong",
        event_id: response.ping_event.event_id
      }));
    }
    return;
  }

  // Mark session ready once we receive first non-ping signal
  if (response.type && response.type !== "ping") {
    elevenReadyForAudio = true;
    while (pendingAudioChunks.length > 0) {
      if (elevenSocket.readyState !== WebSocket.OPEN) break;
      elevenSocket.send(pendingAudioChunks.shift());
    }
  }

  if (
    response.type === "conversation_initiation_metadata" &&
    response.conversation_initiation_metadata_event
  ) {
    elevenInputAudioFormat =
      response.conversation_initiation_metadata_event.user_input_audio_format || elevenInputAudioFormat;
    elevenOutputAudioFormat =
      response.conversation_initiation_metadata_event.agent_output_audio_format || elevenOutputAudioFormat;
    console.log("Negotiated ElevenLabs audio formats:", {
      input: elevenInputAudioFormat,
      output: elevenOutputAudioFormat
    });

    console.log(response.conversation_initiation_metadata_event);
  }

  // Handle different ConvAI audio event shapes
  const audioBase64 =
    response.audio_chunk ||
    response.audio ||
    response.audio_base_64 ||
    (response.audio_event && response.audio_event.audio_base_64);

  if (audioBase64) {
    if (!streamSid) {
      console.log("Audio received but streamSid not ready yet");
      return;
    }

    console.log("🎧 Valid audio received");
    let muLawAudio;
    if (elevenOutputAudioFormat === "ulaw_8000") {
      muLawAudio = audioBase64;
    } else {
      const pcmBuffer = Buffer.from(audioBase64, "base64");
      const downsampledPcm = downsamplePcm16(pcmBuffer, 16000, 8000);
      muLawAudio = pcmToMuLaw(downsampledPcm.toString("base64"), 1.0);
    }
    const framed = sendMuLawToTwilioInChunks(muLawAudio);
    const framedPayloads = Array.isArray(framed) ? framed : framed.frames;
    console.log("Queued Twilio audio frames:", framedPayloads.length);
    outboundTwilioQueue.push(...framedPayloads);
  } else {
    console.log("Skipping non-audio message");
  }
});

  twilioSocket.on("message", (msg) => {
    let data;
    try {
      data = JSON.parse(msg.toString());
    } catch (e) {
      console.log("Invalid JSON from Twilio");
      return;
    }
   if (data.event === "media" && data.media && data.media.payload) {
          const payload = JSON.stringify({
            user_audio_chunk: data.media.payload
          });

          if (elevenSocket.readyState === WebSocket.OPEN) {
            elevenSocket.send(payload);
          }
        }
  });

  twilioSocket.on("close", () => {
    console.log("Twilio disconnected");
    clearInterval(twilioPlaybackTimer);
    elevenSocket.close();
  });

  elevenSocket.on("close", () => {
    console.log("ElevenLabs disconnected");
  });

  elevenSocket.on("error", (err) => {
    console.error("ElevenLabs error:", err.message);
  });
});

// -------------------
// START SERVER
// -------------------

server.listen(3000, () => {
  console.log("🚀 Server running on port 3000");
});