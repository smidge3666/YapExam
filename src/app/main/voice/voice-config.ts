import { E } from "@shared/errors.js";
import type { DeepgramProfile } from "@shared/types.js";
import type { VoiceCode } from "@shared/voice.js";
import type { NativeTransportFault } from "../pi-native-transport.js";

export const VOICE_CONFIG = Object.freeze({
  sampleRateHz: 16000, channels: 1, nominalFrameMs: 100,
  maxChunkBytes: 32 * 1024, backlogMs: 1000, maxHoldMs: 120_000,
  connectMs: 10_000, drainMs: 3000, closeMs: 1000,
  keepAliveMs: 5_000, idleSleepMs: 180_000, maxUtteranceMs: 120_000, maxSessionMs: 3_600_000,
  maxMessageBytes: 128 * 1024, maxWords: 4000, maxText: 24_000, maxSegments: 512,
  formatterMs: 60_000,
} as const);

export function listenUrl(profile: DeepgramProfile): URL {
  if (profile !== "nova-3-multilingual") throw new VoiceFault(E.VOICE_PROFILE);
  const url = new URL("wss://api.deepgram.com/v1/listen");
  url.search = new URLSearchParams({
    model: "nova-3", language: "multi", channels: String(VOICE_CONFIG.channels),
    encoding: "linear16", sample_rate: String(VOICE_CONFIG.sampleRateHz), interim_results: "true",
  }).toString();
  return url;
}

const messages: Record<VoiceCode, string> = {
  [E.VOICE_AUTH]: "Deepgram credentials are unavailable or were declined. Check Providers.",
  [E.VOICE_PROFILE]: "Select a transcription profile in Providers.",
  [E.VOICE_QUOTA]: "Deepgram declined the request due to quota or rate limits. Try again later.",
  [E.VOICE_SERVER]: "The speech service is temporarily unavailable. Record again later.",
  [E.VOICE_NETWORK]: "The speech connection failed. Check your connection and record again.",
  [E.VOICE_TIMEOUT]: "The speech connection timed out. Record again.",
  [E.VOICE_PROTOCOL]: "The speech service returned an invalid or incomplete result. Record again.",
  [E.VOICE_PCM]: "The recording did not arrive intact. Record again.",
  [E.VOICE_BACKPRESSURE]: "The speech connection fell behind. Record again.",
  [E.VOICE_NO_SPEECH]: "No final speech was received. Record again.",
  [E.VOICE_PERMISSION]: "Microphone access was denied. Check permissions and record again.",
  [E.VOICE_DEVICE]: "The microphone was disconnected. Check the device and record again.",
  [E.VOICE_INTERRUPTED]: "An unsaved voice operation was interrupted. Record again to make a new draft.",
  [E.ANSWER_BUSY]: "Another operation is active, or analysis needs Continue. Finish it before trying again.",
  [E.ANSWER_STALE]: "This question or recording is no longer current. Reopen the current question.",
  [E.ANSWER_SCHEMA]: "The speech policy is unavailable or invalid. Check the subject schema.",
  [E.ANSWER_REVIEW]: "Review the current wording and spoken-language assessment before continuing.",
  [E.ANSWER_CONFLICT]: "This answer has changed or this submission was already used. Reload the saved answer.",
  [E.ANSWER_ROUTE]: "Check the Formatter provider connection, account model access and thinking setting in Providers.",
  [E.ANSWER_PROMPT]: "The Formatter instructions are missing or invalid. Check the Formatter prompt.",
  [E.ANSWER_FORMAT]: "Normalize did not finish. Check provider usage allowance and rate limits, then retry explicitly or edit the answer yourself.",
  [E.ANSWER_WRITE]: "The answer store could not complete the operation. Reopen the session and try again.",
};

export class VoiceFault extends Error {
  constructor(readonly code: VoiceCode, readonly nativeFault?: NativeTransportFault) { super(nativeFault?.message ?? messages[code]); }
}
/** A user-aborted start is control flow, not a provider fault. */
export class CancelledStart extends VoiceFault {
  constructor() { super(E.VOICE_INTERRUPTED); }
}
export function asVoiceFault(error: unknown, fallback: VoiceCode): VoiceFault {
  return error instanceof VoiceFault ? error : new VoiceFault(fallback);
}
