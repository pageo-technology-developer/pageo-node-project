require("dotenv").config();

const express = require("express");
const cors = require("cors");
const bodyParser = require("body-parser");
const VoiceResponse = require("twilio").twiml.VoiceResponse;
const WebSocket = require("ws");
const http = require("http");
const emailWebhookRouter = require("./elevanlabswebhook");
const emailRoutes = require("./pageo/routes/emailRoutes");
//const { startReplyPoller } = require("./pageo/services/graphWebhookService");
const {
  startReplyActionScheduler
} = require("./pageo/services/replyActionScheduler");
const parsePhoneNumber = require("libphonenumber-js");
//const { sendSlackNotification } = require("./slack");

const {
  pcmToMuLaw,
  downsamplePcm16,
  muLawToPcmForFormat,
  parseAudioFormatRate,
  sendMuLawToTwilioInChunks,
} = require("./audio-utils");
const { AudioPipelineDiagnostics } = require("./audio-pipeline-diagnostics");

const app = express();


app.use(cors({
  origin: [
    "https://pageotech.com",
    "https://www.pageotech.com"
  ],
  credentials: true
}));

app.use(bodyParser.urlencoded({ extended: false }));
app.use(express.json());
app.use("/", emailWebhookRouter);
app.use("/", emailRoutes);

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

const activeCalls = new Map();
app.post("/voice", (req, res) => {

  console.log(req?.body);
const from = req?.body?.From || "+491701234567";
// const from="+393490839659";
  const to = req?.body?.To || "Unknown";
  const callSid = req?.body?.CallSid || "unknown";
 
  const country = getCountryFromPhone(from);
console.log("Incoming request:", {
  From: req.body?.From,
  To: req.body?.To,
  Caller: req.body?.Caller,
  Called: req.body?.Called,
  CallSid: req.body?.CallSid,
  Direction: req.body?.Direction,
  UserAgent: req.get("user-agent")
});
const language =  countryLanguageMap[country] || "en";
console.log(language+" ->Language");

activeCalls.set(callSid, {
  phone: from,
  country,
  language
});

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

const prompt =
  languagePrompts[language] ||
  languagePrompts.en;

gather.say(prompt);
//   gather.say(
//   {
//     voice: "Polly.Adriano",
   
//   },
//   prompt
// );

  //gather.say("Welcome to Pageo.For product information, quotations, or new inquiries, press 1. For order status or existing customer support, press 2.");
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
  const callSid = req.body.CallSid;
  const from = req.body.From || req.body.Caller || "";
  const country = getCountryFromPhone(from);
  const existingCallInfo = activeCalls.get(callSid) || {};
  const callInfoForStream = {
    phone: existingCallInfo.phone || from,
    country: existingCallInfo.country || country || "",
    language: existingCallInfo.language || countryLanguageMap[country] || "en",
  };

  if (callSid) {
    activeCalls.set(callSid, callInfoForStream);
  }

  if (digit === "1" || digit === "2") {
   // twiml.say("Connecting you to AI assistant.");

    const stream = twiml.connect().stream({
      url: `${PUBLIC_WSS_BASE_URL}/twilio-stream/${digit}?callSid=${encodeURIComponent(callSid || "")}`
    });
    stream.parameter({ name: "callSid", value: callSid || "" });
    stream.parameter({ name: "callerPhone", value: callInfoForStream.phone || "" });
    stream.parameter({ name: "callerCountry", value: callInfoForStream.country || "" });
    stream.parameter({ name: "callerLanguage", value: callInfoForStream.language || "en" });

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
   // Twilio executes this after the stream ends.
  twiml.hangup();
  res.send(twiml.toString());
});

app.post("/hangup", (req, res) => {
  const twiml = new VoiceResponse();

  twiml.hangup();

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
  console.log("URL:", reqUrl?.pathname);
  console.log("TIME:", new Date().toISOString());
  console.log("================================");
  const route = reqUrl.pathname.split("/").pop();

  const url = new URL(request.url, "https://dummy");
  let callSid = url.searchParams.get("callSid");

  console.log("callSid:", callSid);
  const agentId = ELEVEN_AGENT_IDS[route] || ELEVEN_AGENT_IDS["1"];
  console.log("Selected agent route:", route, "->", agentId);
  let callInfo = activeCalls.get(callSid);

  console.log(callInfo);
  

  let streamSid = null;
  let twilioStarted = false;
  let elevenInitiationSent = false;
  
let isEndingCall = false;
  let elevenReadyForAudio = false;
  let elevenInputAudioFormat = "ulaw_8000";
  let elevenOutputAudioFormat = "pcm_16000";
  // Buffer only until session is ready; do NOT burst-flush (causes duration mismatch).
  let pendingTwilioMediaCount = 0;
  const inboundTwilioQueue = [];
  let outboundPcmResidual = Buffer.alloc(0);
  let outboundMuLawResidual = Buffer.alloc(0);
  const outboundTwilioQueue = [];
  let outboundTwilioFirstQueuedAt = null;
  let outboundTwilioPlaybackStarted = false;
  let sentTwilioFrames = 0;
  let lastPlayedEventId = null;
  const MAX_INBOUND_TWILIO_QUEUE_FRAMES = 10;
  const OUTBOUND_TWILIO_MIN_BUFFER_FRAMES = 5;
  const OUTBOUND_TWILIO_MAX_START_WAIT_MS = 140;

  const audioDiag = new AudioPipelineDiagnostics({
    callSid: callSid || "unknown",
    label: `call:${callSid || "unknown"}`,
  });

  const buildElevenLabsAudioPayload = (twilioMuLawPayload) => {
    const chunk =
      elevenInputAudioFormat === "ulaw_8000"
        ? twilioMuLawPayload
        : muLawToPcmForFormat(twilioMuLawPayload, elevenInputAudioFormat);
    return JSON.stringify({ user_audio_chunk: chunk });
  };
const sendOrderNumberToElevenLabs = (orderNumber) => {
  if (!orderNumber) return;

  if (elevenSocket.readyState !== WebSocket.OPEN) {
    console.error("[DTMF] ElevenLabs WebSocket is not connected");
    return;
  }

  const message = {
    type: "user_message",
    text: `My order number is ${orderNumber}`
  };

  elevenSocket.send(JSON.stringify(message));

  console.log("[DTMF] Order number forwarded to ElevenLabs:", orderNumber);
};

let isCollectingDtmf = false;
let dtmfBuffer = "";
let dtmfTimer = null;
const handleDtmfInput = (digit) => {
  if (!digit) return;

  if (digit === "#") {
    clearTimeout(dtmfTimer);

    const orderNumber = dtmfBuffer;
    dtmfBuffer = "";

    isCollectingDtmf = false;
    inboundTwilioQueue.length = 0;

    if (orderNumber) {
      console.log("[DTMF] Completed order number:", orderNumber);
      sendOrderNumberToElevenLabs(orderNumber);
    }

    return;
  }

  if (!/^[0-9]$/.test(digit)) return;

  // Stop forwarding microphone audio as soon as keypad entry starts.
  if (!isCollectingDtmf) {
    isCollectingDtmf = true;
    inboundTwilioQueue.length = 0;
    console.log("[DTMF] Audio forwarding paused");
  }

  dtmfBuffer += digit;

  clearTimeout(dtmfTimer);

  dtmfTimer = setTimeout(() => {
    const orderNumber = dtmfBuffer;
    dtmfBuffer = "";

    isCollectingDtmf = false;
    inboundTwilioQueue.length = 0;

    if (orderNumber) {
      console.log("[DTMF] Timeout completed order number:", orderNumber);
      sendOrderNumberToElevenLabs(orderNumber);
    }

    console.log("[DTMF] Audio forwarding resumed");
  }, 2000);
};


  const sendNextTwilioFrameToElevenLabs = () => {
    if (!isElevenReady || !elevenReadyForAudio) return;
    if (elevenSocket.readyState !== WebSocket.OPEN) return;

    if (inboundTwilioQueue.length > MAX_INBOUND_TWILIO_QUEUE_FRAMES) {
      const dropCount = inboundTwilioQueue.length - MAX_INBOUND_TWILIO_QUEUE_FRAMES;
      inboundTwilioQueue.splice(0, dropCount);
      audioDiag.onDroppedRealtimeFrames(
        dropCount,
        "discard_stale_realtime_queue_frames_after_event_loop_delay"
      );
    }

    const frame = inboundTwilioQueue.shift();
    if (!frame) return;

    audioDiag.setQueueLengths({
      pending: pendingTwilioMediaCount,
      outbound: inboundTwilioQueue.length,
      playback: outboundTwilioQueue.length,
    });

    const sendTime = Date.now();
    elevenSocket.send(buildElevenLabsAudioPayload(frame.payload));
    audioDiag.onOutboundChunk({
      payloadBase64: frame.payload,
      twilioTimestamp: frame.timestamp,
      twilioSequence: frame.sequence,
      sendTime,
      receiveTime: frame.receiveTime,
    });
  };

  const inboundTwilioPacer = setInterval(sendNextTwilioFrameToElevenLabs, 20);

  const clearTwilioPlayback = (reason) => {
    outboundPcmResidual = Buffer.alloc(0);
    outboundMuLawResidual = Buffer.alloc(0);
    outboundTwilioQueue.length = 0;
    outboundTwilioFirstQueuedAt = null;
    outboundTwilioPlaybackStarted = false;
    audioDiag.setPlaybackQueueLength(0);
    if (streamSid && twilioSocket.readyState === WebSocket.OPEN) {
      twilioSocket.send(JSON.stringify({ event: "clear", streamSid }));
    }
    console.log("Cleared Twilio playback:", { reason });
  };

  const sendNextAgentFrameToTwilio = () => {
    if (!streamSid) return;
    if (twilioSocket.readyState !== WebSocket.OPEN) return;
    if (outboundTwilioQueue.length === 0) {
      outboundTwilioFirstQueuedAt = null;
      outboundTwilioPlaybackStarted = false;
      audioDiag.setPlaybackQueueLength(0);
      return;
    }

    if (!outboundTwilioPlaybackStarted) {
      const waitedMs = outboundTwilioFirstQueuedAt
        ? Date.now() - outboundTwilioFirstQueuedAt
        : 0;

      if (
        outboundTwilioQueue.length < OUTBOUND_TWILIO_MIN_BUFFER_FRAMES &&
        waitedMs < OUTBOUND_TWILIO_MAX_START_WAIT_MS
      ) {
        return;
      }

      outboundTwilioPlaybackStarted = true;
    }

    const payload = outboundTwilioQueue.shift();

    const sendTime = Date.now();
    twilioSocket.send(
      JSON.stringify({
        event: "media",
        streamSid,
        media: { payload },
      })
    );
    sentTwilioFrames += 1;
    audioDiag.onAgentFrameSent({
      queueLength: outboundTwilioQueue.length,
      sendTime,
    });
  };

  const outboundTwilioPacer = setInterval(sendNextAgentFrameToTwilio, 20);

  const queueMuLawForTwilio = (muLawBase64) => {
    if (!streamSid || !muLawBase64) return;

    const framed = sendMuLawToTwilioInChunks(muLawBase64, outboundMuLawResidual);
    outboundMuLawResidual = framed.residual;
    if (framed.frames.length === 0) return;

    if (outboundTwilioQueue.length === 0) {
      outboundTwilioFirstQueuedAt = Date.now();
      outboundTwilioPlaybackStarted = false;
    }

    outboundTwilioQueue.push(...framed.frames);
    audioDiag.onAgentAudioQueued({
      packetBytes: Buffer.from(muLawBase64, "base64").length,
      framesQueued: framed.frames.length,
      residualBytes: outboundMuLawResidual.length,
      queueLength: outboundTwilioQueue.length,
    });
  };

  const convertAgentAudioToMuLaw = (audioBase64) => {
    if (elevenOutputAudioFormat === "ulaw_8000") {
      return audioBase64;
    }

    const incomingPcm = Buffer.from(audioBase64, "base64");
    const pcmBuffer = outboundPcmResidual.length
      ? Buffer.concat([outboundPcmResidual, incomingPcm])
      : incomingPcm;

    // Keep odd trailing byte so PCM16 stays sample-aligned across packets.
    const evenLength = pcmBuffer.length - (pcmBuffer.length % 2);
    outboundPcmResidual =
      evenLength < pcmBuffer.length
        ? pcmBuffer.subarray(evenLength)
        : Buffer.alloc(0);

    const alignedPcm = pcmBuffer.subarray(0, evenLength);
    if (!alignedPcm.length) return null;

    const inputRate = parseAudioFormatRate(elevenOutputAudioFormat) || 16000;
    const downsampledPcm = downsamplePcm16(alignedPcm, inputRate, 8000);
    return pcmToMuLaw(downsampledPcm.toString("base64"), 1.0);
  };

  const elevenSocket = new WebSocket(
    `wss://api.elevenlabs.io/v1/convai/conversation?agent_id=${agentId}`,
    {
      headers: {
        "xi-api-key": process.env.ELEVEN_API_KEY,
      },
    }
  );

  let isElevenReady = false;
  const sendElevenInitiation = () => {
    if (elevenInitiationSent) return;
    if (!isElevenReady || elevenSocket.readyState !== WebSocket.OPEN) return;
    if ((!callSid || !callInfo) && !twilioStarted) {
      console.log("Waiting for Twilio start event before sending ElevenLabs init data");
      return;
    }

    elevenInitiationSent = true;

    const greetings = {
      it: "Benvenuto su PAGEO. Ti aiuterò a verificare lo stato del tuo ordine. Puoi pronunciare il numero dell'ordine oppure inserirlo utilizzando la tastiera del telefono, seguito da cancelletto.",
      en: "Welcome to PAGEO. I'll help you check your order status. You can say your order number or enter it using your phone keypad, followed by the hash key.",
      fr: "Bienvenue chez PAGEO. Je vais vous aider à vérifier l'état de votre commande. Vous pouvez indiquer votre numéro de commande à voix haute ou le saisir à l'aide du clavier de votre téléphone, puis appuyer sur la touche dièse.",
      de: "Willkommen bei PAGEO. Ich helfe Ihnen, den Status Ihrer Bestellung zu überprüfen. Sie können Ihre Bestellnummer nennen oder über die Telefontastatur eingeben und anschließend die Rautetaste drücken.",
      es: "Bienvenido a PAGEO. Te ayudaré a comprobar el estado de tu pedido. Puedes decir tu número de pedido o introducirlo usando el teclado del teléfono y pulsar la tecla de almohadilla.",
      pt: "Bem-vindo à PAGEO. Vou ajudar a verificar o estado do seu pedido. Pode dizer o número do pedido ou introduzi-lo através do teclado do telefone e, em seguida, premir a tecla cardinal."
  };


const firstGreeting = greetings[callInfo?.language] || greetings.en;
    // NOTE: audio formats are agent-level settings; overrides here are ignored by ConvAI.
    // Keep agent dashboard formats = ulaw_8000 for best Twilio quality.
    elevenSocket.send(JSON.stringify({
      type: "conversation_initiation_client_data",
      dynamic_variables: {
        call_sid: callSid || "",
        twilio_call_sid: callSid || "",
        caller_phone: callInfo?.phone || "",
        caller_country: callInfo?.country || "US",
        caller_language: callInfo?.language || "EN",
        first_greeting: firstGreeting
      },
        conversation_config_override: {
            agent: {
                language: callInfo?.language
            }
        }
    }));
    console.log("Sent ElevenLabs init data:", {
      callSid: callSid || "",
      caller_phone: callInfo?.phone || "",
      caller_country: callInfo?.country || "US",
      caller_language: callInfo?.language || "EN",
    });
  };

  elevenSocket.on("open", () => {
    console.log("✅ Connected to ElevenLabs");
    isElevenReady = true;

    // Step 1: Init
    sendElevenInitiation();
  });


async function endTwilioCall(callSid) {
  if (!callSid) {
    console.error("Cannot end call: Call SID is missing");
    return;
  }

  try {
    await twilioClient.calls(callSid).update({
      status: "completed"
    });

    console.log("Twilio call ended:", callSid);
  } catch (error) {
    console.error("Failed to end Twilio call:", error.message);
  }
}

elevenSocket.on("message", async(msg) => {
  let response;
  const receiveTime = Date.now();

  try {
    response = JSON.parse(msg.toString());
    console.log('response-------------->');
    console.log(response);
  } catch (e) {
    console.log("Invalid JSON from ElevenLabs");
    return;
  }

  if (response.type === "audio" && response.audio_event) {
    console.log("ElevenLabs audio event:", {
      type: response.type,
      event_id: response.audio_event.event_id,
      audio_base_64_length: (response.audio_event.audio_base_64 || "").length,
      receiveTime,
    });
  } else if (response.type !== "ping") {
    console.log("ElevenLabs type:", response.type);
  }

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

  if (
  response.type?.includes("tool") ||
  response.type?.includes("conversation")
) {
  console.log(
    "[ELEVENLABS EVENT]",
    JSON.stringify(response, null, 2)
  );
}
  // Interruption: stop overlapping playback immediately
  if (response.type === "interruption") {
    clearTwilioPlayback("elevenlabs_interruption");
    return;
  }

  if (
    response.type === "conversation_initiation_metadata" &&
    response.conversation_initiation_metadata_event
  ) {
    elevenInputAudioFormat =
      response.conversation_initiation_metadata_event.user_input_audio_format || elevenInputAudioFormat;
    elevenOutputAudioFormat =
      response.conversation_initiation_metadata_event.agent_output_audio_format || elevenOutputAudioFormat;
    audioDiag.setInputFormat(elevenInputAudioFormat);
    console.log("Negotiated ElevenLabs audio formats:", {
      input: elevenInputAudioFormat,
      output: elevenOutputAudioFormat
    });

    // Start continuous live audio NOW. Drop any buffered pre-ready frames
    // instead of burst-flushing them (root cause of duration mismatch).
    if (!elevenReadyForAudio) {
      if (pendingTwilioMediaCount > 0) {
        audioDiag.onDroppedPending(
          pendingTwilioMediaCount,
          "discard_stale_pre_ready_buffer_to_preserve_realtime_continuity"
        );
        pendingTwilioMediaCount = 0;
      }
      elevenReadyForAudio = true;
      console.log("ElevenLabs ready for continuous audio input");
    }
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

    // ElevenLabs often streams multiple audio packets with the SAME event_id.
    // Never drop same-id continuations — that cuts speech into pieces.
    const eventId = response.audio_event && response.audio_event.event_id;
    if (eventId != null) {
      lastPlayedEventId = eventId;
    }

    const muLawAudio = convertAgentAudioToMuLaw(audioBase64);
    if (muLawAudio) {
      queueMuLawForTwilio(muLawAudio);
    }
  }
});

  twilioSocket.on("message", (msg) => {
    let data;
    const receiveTime = Date.now();
    try {
      data = JSON.parse(msg.toString());
    } catch (e) {
      console.log("Invalid JSON from Twilio");
      return;
    }

    if (data.event === "dtmf" && data.dtmf) {
      handleDtmfInput(data.dtmf.digit);
    }

    if (data.event === "start" && data.start && data.start.streamSid) {
      streamSid = data.start.streamSid;
      twilioStarted = true;

      // Capture the actual Twilio Call SID
      callSid =
        data.start.callSid ||
        data.start.customParameters?.callSid ||
        callSid ||
        null;
      const storedCallInfo = activeCalls.get(callSid) || {};
      const streamCallInfo = data.start.customParameters || {};
      callInfo = {
        phone: storedCallInfo.phone || callInfo?.phone || streamCallInfo.callerPhone || "",
        country: storedCallInfo.country || callInfo?.country || streamCallInfo.callerCountry || "",
        language: storedCallInfo.language || callInfo?.language || streamCallInfo.callerLanguage || "en",
      };
      if (callSid && callInfo) {
        activeCalls.set(callSid, callInfo);
      }
      audioDiag.callSid = callSid || "unknown";
      audioDiag.label = `call:${callSid || "unknown"}`;

      console.log("Twilio stream started:", streamSid, data.start);
      console.log("Resolved callSid:", callSid);
      sendElevenInitiation();
    }

    if (data.event === "media" && data.media && data.media.payload) {

        // Do not forward microphone audio during keypad entry.
        if (isCollectingDtmf) {
          return;
        }
      audioDiag.setQueueLengths({
        pending: pendingTwilioMediaCount,
        outbound: inboundTwilioQueue.length,
        playback: outboundTwilioQueue.length,
      });

      if (isElevenReady && elevenReadyForAudio) {
        inboundTwilioQueue.push({
          payload: data.media.payload,
          timestamp: data.media.timestamp,
          sequence: data.media.chunk ?? data.sequenceNumber,
          receiveTime,
        });
      } else {
        // Count only — do not accumulate payloads for burst flush
        pendingTwilioMediaCount += 1;
      }
    }

    if (data.event === "stop") {
      console.log("Twilio stream stop:", audioDiag.summary());
    }
  });

  twilioSocket.on("close", () => {
    console.log("Twilio disconnected", audioDiag.summary());
    clearInterval(inboundTwilioPacer);
    clearInterval(outboundTwilioPacer);
    elevenSocket.close();
  });

  

  elevenSocket.on("close", (code, reason) => {
    console.log("ElevenLabs disconnected", audioDiag.summary());
     console.error("[ELEVENLABS WS CLOSED]", {
        code,
        reason: reason.toString()
    });

    clearInterval(inboundTwilioPacer);
    clearInterval(outboundTwilioPacer);

    console.log("End Call triggered");
      if (twilioSocket.readyState === WebSocket.OPEN) {
    twilioSocket.close();
  }

  });

  elevenSocket.on("error", (err) => {
    console.error("ElevenLabs error here:", err.message);
  });
});

// -------------------
// START SERVER
// -------------------

server.listen(3000, () => {
  console.log("🚀 Server running on port 3000 from update");
/*
  if (process.env.GRAPH_REPLY_POLL_ENABLED !== "false") {  
 startReplyPoller();  // temporary stopped - please enable to get mails.
  }*/

  if (process.env.REPLY_ACTION_SCHEDULER_ENABLED !== "false") {
    //startReplyActionScheduler();
  }

  //commeneted bwlow code  to temporary stope product catalog update
  // try {
  //   const {
  //     scheduleDailyCatalogRefresh,
  //     catalogNeedsRefresh,
  //     refreshProductCatalog
  //   } = require("./pageo/services/product-catalog.service");

  //   scheduleDailyCatalogRefresh({ hour: 6, minute: 0 });

  //   if (catalogNeedsRefresh()) {
  //     refreshProductCatalog({ force: true })
  //       .then((result) => {
  //         console.log("[product-catalog] startup refresh:", result);
  //       }) 
  //       .catch((err) => {
  //         console.warn("[product-catalog] startup refresh failed:", err.message);
  //       });
  //   }
  // } catch (err) {
  //   console.warn("[product-catalog] scheduler init failed:", err.message);
  // }


const COUNTRY_NAME_TO_CODE = Object.fromEntries(
  Object.entries(require('./pageo/data/countryCodes.json')).map(([name, code]) => [
    name.toLowerCase(),
    code
  ])
);
 // console.log("COUNTRY_NAME_TO_CODE", COUNTRY_NAME_TO_CODE); 

// Run backfill every 5 minutes
/*
    setInterval(() => {
     console.log("🔄 Starting backfill...");  

     const { exec } = require("child_process");

     exec(
       "node pageo/scripts/backfills.js --mode=empty --limit=2",
       (error, stdout, stderr) => {
         if (error) {
           console.error("❌ Backfill error:", error); 
           return; 
         }

         if (stderr) {
           console.error("⚠️ Backfill stderr:", stderr);
         }

         console.log("✅ Backfill completed:", stdout);
       }
     );   

   }, 120 * 60 * 1000);   */      
  console.log("🔄 Backfill interval set to 5 minutes");
});  
