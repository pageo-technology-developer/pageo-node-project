// Twilio -> ElevenLabs
function muLawToPCM(base64Audio) {
  const muLawBuffer = Buffer.from(base64Audio, "base64");
  const pcmBuffer = Buffer.alloc(muLawBuffer.length * 2);

  for (let i = 0; i < muLawBuffer.length; i++) {
    const sample = ulawDecode(muLawBuffer[i]);
    pcmBuffer.writeInt16LE(sample, i * 2);
  }

  return pcmBuffer.toString("base64");
}

// ElevenLabs -> Twilio
function pcmToMuLaw(base64Audio, gain = 1.0) {
  const pcmBuffer = Buffer.from(base64Audio, "base64");
  const sampleCount = Math.floor(pcmBuffer.length / 2);
  const muLawBuffer = Buffer.alloc(sampleCount);

  for (let i = 0; i < sampleCount; i++) {
    const sample = pcmBuffer.readInt16LE(i * 2);
    const amplified = Math.max(-32768, Math.min(32767, Math.round(sample * gain)));
    muLawBuffer[i] = ulawEncode(amplified);
  }

  return muLawBuffer.toString("base64");
}

const ULAW_BIAS = 0x84;
const ULAW_CLIP = 32635;

function ulawEncode(sample) {
  let pcm = sample;
  let sign = 0;
  if (pcm < 0) {
    pcm = -pcm;
    sign = 0x80;
  }
  if (pcm > ULAW_CLIP) pcm = ULAW_CLIP;
  pcm += ULAW_BIAS;

  let exponent = 7;
  for (let mask = 0x4000; (pcm & mask) === 0 && exponent > 0; exponent--, mask >>= 1) {}

  const mantissa = (pcm >> (exponent + 3)) & 0x0f;
  return (~(sign | (exponent << 4) | mantissa)) & 0xff;
}

function ulawDecode(uVal) {
  const u = (~uVal) & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  let sample = ((mantissa << 3) + ULAW_BIAS) << exponent;
  sample -= ULAW_BIAS;
  return sign ? -sample : sample;
}

/**
 * Parse ElevenLabs / Twilio format strings into sample rate.
 * Examples: "ulaw_8000" -> 8000, "pcm_16000" -> 16000, "pcm_24000" -> 24000
 */
function parseAudioFormatRate(format) {
  if (!format) return null;
  const text = String(format).toLowerCase();
  if (text === "ulaw_8000" || text === "mulaw_8000") return 8000;
  const match = text.match(/(?:pcm|ulaw|mulaw)[_-]?(\d+)/i);
  return match ? Number(match[1]) : null;
}

/** Linear-interpolation resample for arbitrary PCM16 mono rates. */
function resamplePcm16(pcmBuffer, inputRate, outputRate) {
  if (!pcmBuffer || pcmBuffer.length < 2) return Buffer.alloc(0);
  if (inputRate === outputRate) return pcmBuffer;

  const inSamples = Math.floor(pcmBuffer.length / 2);
  if (inSamples <= 1) return Buffer.from(pcmBuffer);

  const outSamples = Math.max(1, Math.round((inSamples * outputRate) / inputRate));
  const out = Buffer.alloc(outSamples * 2);
  const ratio = (inSamples - 1) / Math.max(1, outSamples - 1);

  for (let i = 0; i < outSamples; i++) {
    const srcPos = i * ratio;
    const srcIndex = Math.floor(srcPos);
    const nextIndex = Math.min(srcIndex + 1, inSamples - 1);
    const frac = srcPos - srcIndex;
    const a = pcmBuffer.readInt16LE(srcIndex * 2);
    const b = pcmBuffer.readInt16LE(nextIndex * 2);
    const sample = Math.round(a + (b - a) * frac);
    out.writeInt16LE(Math.max(-32768, Math.min(32767, sample)), i * 2);
  }

  return out;
}

function upsamplePcm16(pcmBuffer, inputRate = 8000, outputRate = 16000) {
  if (inputRate === outputRate) return pcmBuffer;
  if (outputRate < inputRate) {
    return downsamplePcm16(pcmBuffer, inputRate, outputRate);
  }

  // Integer upsample with linear fill between samples when possible.
  if (outputRate % inputRate === 0) {
    const factor = outputRate / inputRate;
    const inSamples = Math.floor(pcmBuffer.length / 2);
    const out = Buffer.alloc(inSamples * factor * 2);

    for (let i = 0; i < inSamples; i++) {
      const current = pcmBuffer.readInt16LE(i * 2);
      const next =
        i + 1 < inSamples ? pcmBuffer.readInt16LE((i + 1) * 2) : current;

      for (let f = 0; f < factor; f++) {
        const sample = Math.round(current + ((next - current) * f) / factor);
        out.writeInt16LE(sample, (i * factor + f) * 2);
      }
    }

    return out;
  }

  return resamplePcm16(pcmBuffer, inputRate, outputRate);
}

function downsamplePcm16(pcmBuffer, inputRate = 16000, outputRate = 8000) {
  if (inputRate === outputRate) return pcmBuffer;
  if (inputRate % outputRate !== 0) {
    // Non-integer ratio: linear interpolation resample
    return resamplePcm16(pcmBuffer, inputRate, outputRate);
  }

  const ratio = inputRate / outputRate;
  const inSamples = Math.floor(pcmBuffer.length / 2);
  const outSamples = Math.floor(inSamples / ratio);
  const out = Buffer.alloc(outSamples * 2);

  for (let i = 0; i < outSamples; i++) {
    const srcStart = Math.floor(i * ratio);
    const srcEnd = Math.min(Math.floor((i + 1) * ratio), inSamples);
    let sum = 0;
    let count = 0;

    for (let s = srcStart; s < srcEnd; s++) {
      sum += pcmBuffer.readInt16LE(s * 2);
      count++;
    }

    const sample = count > 0 ? Math.round(sum / count) : 0;
    out.writeInt16LE(sample, i * 2);
  }
  return out;
}

/**
 * Convert Twilio mu-law (8 kHz) base64 into PCM16 base64 at the target ElevenLabs format.
 * Example formats: "pcm_16000", "pcm_24000", "pcm_8000"
 */
function muLawToPcmForFormat(base64MuLaw, targetFormat = "pcm_16000") {
  const targetRate = parseAudioFormatRate(targetFormat) || 16000;
  const pcm8kBase64 = muLawToPCM(base64MuLaw);
  const pcm8k = Buffer.from(pcm8kBase64, "base64");

  if (targetRate === 8000) {
    return pcm8k.toString("base64");
  }

  const resampled =
    targetRate > 8000
      ? upsamplePcm16(pcm8k, 8000, targetRate)
      : downsamplePcm16(pcm8k, 8000, targetRate);

  return resampled.toString("base64");
}

const TWILIO_ULAW_FRAME_BYTES = 160; // 20ms @ 8kHz, 8-bit mu-law

/**
 * Split mu-law audio into exact 20ms Twilio frames.
 * Keeps leftover bytes in residual so consecutive ElevenLabs packets
 * stitch continuously instead of dropping partial frames (audible gaps).
 *
 * @param {string} muLawBase64
 * @param {Buffer} [residual=Buffer.alloc(0)]
 * @returns {{ frames: string[], residual: Buffer }}
 */
function sendMuLawToTwilioInChunks(muLawBase64, residual = Buffer.alloc(0)) {
  const incoming = Buffer.from(muLawBase64 || "", "base64");
  const muLaw = residual?.length
    ? Buffer.concat([residual, incoming])
    : incoming;

  const frames = [];
  let offset = 0;

  while (offset + TWILIO_ULAW_FRAME_BYTES <= muLaw.length) {
    frames.push(
      muLaw.subarray(offset, offset + TWILIO_ULAW_FRAME_BYTES).toString("base64")
    );
    offset += TWILIO_ULAW_FRAME_BYTES;
  }

  return {
    frames,
    residual: muLaw.subarray(offset)
  };
}

module.exports = {
  muLawToPCM,
  pcmToMuLaw,
  downsamplePcm16,
  upsamplePcm16,
  resamplePcm16,
  muLawToPcmForFormat,
  parseAudioFormatRate,
  sendMuLawToTwilioInChunks,
  TWILIO_ULAW_FRAME_BYTES,
};
