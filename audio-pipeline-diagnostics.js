/**
 * Realtime audio stream diagnostics for Twilio <-> ElevenLabs bridging.
 * Tracks chunk timing, sample continuity, and asserts against duration drift.
 */

const TWILIO_ULAW_RATE = 8000;
const EXPECTED_CHUNK_MS = 20;
const DURATION_TOLERANCE_MS = 5;
const SEND_INTERVAL_TOLERANCE_MS = 20;

function parsePcmRate(format) {
  if (!format) return null;
  if (format === "ulaw_8000") return 8000;
  const match = String(format).match(/pcm[_-]?(\d+)/i);
  return match ? Number(match[1]) : null;
}

function sampleCountFromPayload(base64Payload, format) {
  const bytes = Buffer.from(base64Payload || "", "base64").length;
  if (!bytes) return 0;
  if (format === "ulaw_8000" || !format) return bytes; // 1 byte / sample
  // PCM16 mono
  return Math.floor(bytes / 2);
}

function durationMsFromSamples(sampleCount, sampleRate) {
  if (!sampleRate) return 0;
  return (sampleCount / sampleRate) * 1000;
}

class AudioPipelineDiagnostics {
  /**
   * @param {{ callSid?: string, label?: string, expectedChunkMs?: number }} opts
   */
  constructor(opts = {}) {
    this.label = opts.label || "audio";
    this.callSid = opts.callSid || "unknown";
    this.expectedChunkMs = opts.expectedChunkMs || EXPECTED_CHUNK_MS;
    this.inputFormat = "ulaw_8000";
    this.inputRate = TWILIO_ULAW_RATE;

    this.chunkNumber = 0;
    this.sequenceNumber = 0;
    this.lastTwilioSequence = null;
    this.lastSendAt = null;
    this.lastTimestampMs = null;
    this.totalSamplesSent = 0;
    this.droppedFrames = 0;
    this.duplicateFrames = 0;
    this.seenSequences = new Set();
    this.warnings = [];
    this.startedAt = Date.now();
    this.outboundQueueLength = 0;
    this.pendingQueueLength = 0;
    this.playbackQueueLength = 0;
    this.agentAudioPackets = 0;
    this.agentFramesQueued = 0;
    this.agentFramesSent = 0;
    this.lastAgentFrameSendHr = null;
  }

  setInputFormat(format) {
    this.inputFormat = format || "ulaw_8000";
    this.inputRate = parsePcmRate(this.inputFormat) || TWILIO_ULAW_RATE;
  }

  setQueueLengths({ pending = 0, outbound = 0, playback = this.playbackQueueLength } = {}) {
    this.pendingQueueLength = pending;
    this.outboundQueueLength = outbound;
    this.playbackQueueLength = playback;
  }

  setPlaybackQueueLength(length = 0) {
    this.playbackQueueLength = length;
  }

  /**
   * Record an inbound Twilio media frame and outbound ElevenLabs send.
   * @returns {{ ok: boolean, warnings: string[], meta: object }}
   */
  onOutboundChunk({
    payloadBase64,
    twilioTimestamp,
    twilioSequence,
    sendTime = Date.now(),
    receiveTime = Date.now(),
  }) {
    this.chunkNumber += 1;
    this.sequenceNumber += 1;

    const sampleCount = sampleCountFromPayload(payloadBase64, this.inputFormat === "ulaw_8000" ? "ulaw_8000" : this.inputFormat);
    // Twilio payload is always ulaw_8000; conversion happens after measurement of source.
    const sourceSamples = sampleCountFromPayload(payloadBase64, "ulaw_8000");
    const durationMs = durationMsFromSamples(sourceSamples, TWILIO_ULAW_RATE);
    const warnings = [];

    // Chunk duration assertion (±5ms)
    if (Math.abs(durationMs - this.expectedChunkMs) > DURATION_TOLERANCE_MS) {
      const msg = `chunk duration ${durationMs.toFixed(2)}ms differs from expected ${this.expectedChunkMs}ms by >${DURATION_TOLERANCE_MS}ms`;
      warnings.push(msg);
      this.#warn(msg);
    }

    // Send interval assertion (±20ms over expected)
    // Use high-res time: Date.now() often collapses multiple WS frames into the same ms.
    const nowHr = typeof performance !== "undefined" ? performance.now() : sendTime;
    if (this.lastSendHr == null) this.lastSendHr = nowHr;

    if (this.lastSendAt != null) {
      const intervalMs = nowHr - this.lastSendHr;
      if (intervalMs > this.expectedChunkMs + SEND_INTERVAL_TOLERANCE_MS) {
        const msg = `websocket send interval ${intervalMs.toFixed(1)}ms exceeds expected ${this.expectedChunkMs}ms by >${SEND_INTERVAL_TOLERANCE_MS}ms (gap / non-continuous)`;
        warnings.push(msg);
        this.#warn(msg);
      } else if (intervalMs < 2 && this.chunkNumber > 1) {
        // True burst: many frames in <2ms after a backlog. Ignore single same-ms collisions.
        this.burstStreak = (this.burstStreak || 0) + 1;
        if (this.burstStreak >= 3) {
          const msg = `websocket send interval ${intervalMs.toFixed(1)}ms too small — likely burst flush of buffered audio`;
          warnings.push(msg);
          this.#warn(msg);
        }
      } else {
        this.burstStreak = 0;
      }
    }

    this.lastSendHr = nowHr;

    // Twilio timestamp monotonicity
    const ts = twilioTimestamp != null ? Number(twilioTimestamp) : null;
    if (ts != null && !Number.isNaN(ts)) {
      if (this.lastTimestampMs != null && ts < this.lastTimestampMs) {
        const msg = `timestamps went backwards: ${ts} < ${this.lastTimestampMs}`;
        warnings.push(msg);
        this.#warn(msg);
      }
      // Detect missing samples via timestamp jumps (>1 frame)
      if (this.lastTimestampMs != null) {
        const delta = ts - this.lastTimestampMs;
        const expectedDelta = sourceSamples; // Twilio timestamp is in sample units @ 8kHz
        if (delta > expectedDelta * 1.5) {
          const missing = delta - expectedDelta;
          this.droppedFrames += 1;
          const msg = `samples missing: timestamp jumped by ${delta} (expected ~${expectedDelta}), missing ~${missing} samples`;
          warnings.push(msg);
          this.#warn(msg);
        }
      }
      this.lastTimestampMs = ts;
    }

    // Duplicate sequence numbers
    if (twilioSequence != null) {
      const seq = Number(twilioSequence);
      if (this.seenSequences.has(seq)) {
        this.duplicateFrames += 1;
        const msg = `duplicate sequence number: ${seq}`;
        warnings.push(msg);
        this.#warn(msg);
      } else {
        this.seenSequences.add(seq);
      }
      // Keep set bounded
      if (this.seenSequences.size > 5000) {
        this.seenSequences.clear();
      }
      this.lastTwilioSequence = seq;
    }

    this.totalSamplesSent += sourceSamples;
    this.lastSendAt = sendTime;

    const elapsedMs = sendTime - this.startedAt;
    const expectedElapsedFromSamples = durationMsFromSamples(this.totalSamplesSent, TWILIO_ULAW_RATE);
    const clockDriftMs = expectedElapsedFromSamples - elapsedMs;

    const meta = {
      chunkNumber: this.chunkNumber,
      sequenceNumber: this.sequenceNumber,
      twilioSequence: twilioSequence ?? null,
      timestamp: ts,
      sampleCount: sourceSamples,
      durationMs: Number(durationMs.toFixed(3)),
      websocketSendTime: sendTime,
      receiveTime,
      queueLength: {
        pending: this.pendingQueueLength,
        outbound: this.outboundQueueLength,
        playback: this.playbackQueueLength,
      },
      droppedFrames: this.droppedFrames,
      duplicateFrames: this.duplicateFrames,
      clockDriftMs: Number(clockDriftMs.toFixed(2)),
      inputFormat: this.inputFormat,
      inputRate: this.inputRate,
    };

    if (this.chunkNumber <= 5 || this.chunkNumber % 50 === 0 || warnings.length) {
      console.log(`[audio-diag ${this.label}]`, JSON.stringify(meta));
    }

    return { ok: warnings.length === 0, warnings, meta };
  }

  onDroppedPending(count, reason) {
    this.droppedFrames += count;
    const msg = `dropped ${count} pending frames before continuous stream start (${reason})`;
    this.#warn(msg);
    console.log(`[audio-diag ${this.label}]`, msg);
  }

  onDroppedRealtimeFrames(count, reason) {
    this.droppedFrames += count;
    const msg = `dropped ${count} realtime frames (${reason})`;
    this.#warn(msg);
    console.log(`[audio-diag ${this.label}]`, msg);
  }

  onAgentAudioQueued({
    packetBytes = 0,
    framesQueued = 0,
    residualBytes = 0,
    queueLength = 0,
    receiveTime = Date.now(),
  } = {}) {
    this.agentAudioPackets += 1;
    this.agentFramesQueued += framesQueued;
    this.playbackQueueLength = queueLength;

    if (this.agentAudioPackets <= 5 || this.agentAudioPackets % 20 === 0) {
      console.log(`[audio-diag ${this.label} agent-queued]`, JSON.stringify({
        packetNumber: this.agentAudioPackets,
        packetBytes,
        framesQueued,
        residualBytes,
        queueLength,
        receiveTime,
      }));
    }
  }

  onAgentFrameSent({ queueLength = 0, sendTime = Date.now() } = {}) {
    this.agentFramesSent += 1;
    this.playbackQueueLength = queueLength;
    const warnings = [];
    const nowHr = typeof performance !== "undefined" ? performance.now() : sendTime;

    if (this.lastAgentFrameSendHr != null) {
      const intervalMs = nowHr - this.lastAgentFrameSendHr;
      if (intervalMs > this.expectedChunkMs + SEND_INTERVAL_TOLERANCE_MS) {
        const msg = `twilio playback send interval ${intervalMs.toFixed(1)}ms exceeds expected ${this.expectedChunkMs}ms by >${SEND_INTERVAL_TOLERANCE_MS}ms (agent voice gap)`;
        warnings.push(msg);
        this.#warn(msg);
      } else if (intervalMs < 2 && this.agentFramesSent > 1) {
        this.agentBurstStreak = (this.agentBurstStreak || 0) + 1;
        if (this.agentBurstStreak >= 3) {
          const msg = `twilio playback send interval ${intervalMs.toFixed(1)}ms too small — likely agent playback burst`;
          warnings.push(msg);
          this.#warn(msg);
        }
      } else {
        this.agentBurstStreak = 0;
      }
    }

    this.lastAgentFrameSendHr = nowHr;

    if (this.agentFramesSent <= 5 || this.agentFramesSent % 50 === 0 || warnings.length) {
      console.log(`[audio-diag ${this.label} agent-sent]`, JSON.stringify({
        frameNumber: this.agentFramesSent,
        queueLength,
        sendTime,
        warnings,
      }));
    }
  }

  summary() {
    const elapsedMs = Date.now() - this.startedAt;
    const audioDurationMs = durationMsFromSamples(this.totalSamplesSent, TWILIO_ULAW_RATE);
    return {
      callSid: this.callSid,
      chunks: this.chunkNumber,
      totalSamplesSent: this.totalSamplesSent,
      audioDurationMs: Number(audioDurationMs.toFixed(2)),
      wallClockMs: elapsedMs,
      durationMismatchMs: Number((audioDurationMs - elapsedMs).toFixed(2)),
      droppedFrames: this.droppedFrames,
      duplicateFrames: this.duplicateFrames,
      playbackQueueLength: this.playbackQueueLength,
      agentAudioPackets: this.agentAudioPackets,
      agentFramesQueued: this.agentFramesQueued,
      agentFramesSent: this.agentFramesSent,
      warningCount: this.warnings.length,
      recentWarnings: this.warnings.slice(-10),
    };
  }

  #warn(msg) {
    const entry = { t: new Date().toISOString(), msg };
    this.warnings.push(entry);
    console.warn(`[audio-diag WARN ${this.label}]`, msg);
  }
}

module.exports = {
  AudioPipelineDiagnostics,
  parsePcmRate,
  sampleCountFromPayload,
  durationMsFromSamples,
  TWILIO_ULAW_RATE,
  EXPECTED_CHUNK_MS,
  DURATION_TOLERANCE_MS,
  SEND_INTERVAL_TOLERANCE_MS,
};
