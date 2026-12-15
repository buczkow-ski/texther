// spec: FEATURES §9.4 (RIFF 16-bit PCM WAV generator & header parser)
import { err, ok, type Result } from '../util/result';

export interface BeepWavOptions {
  /** Duration in seconds (default 10 s for reusable censor beep). */
  durationSec?: number;
  /** Sample rate in Hz (default 48000). */
  sampleRate?: number;
  /** Tone frequency in Hz (default 1000). */
  frequencyHz?: number;
  /** Peak level in dBFS (default -14). */
  levelDbFs?: number;
  /** Number of channels (1 = mono, 2 = stereo; default 1). */
  channels?: 1 | 2;
  /** Optional short fade in/out in ms to avoid clicks (default 2). */
  fadeMs?: number;
}

export interface WavHeaderInfo {
  audioFormat: number; // 1 = PCM
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bitsPerSample: number;
  dataOffset: number;
  dataByteLength: number;
  sampleCount: number; // per channel
  durationSec: number;
}

function writeAscii(view: DataView, offset: number, str: string): void {
  for (let i = 0; i < str.length; i++) {
    view.setUint8(offset + i, str.charCodeAt(i));
  }
}

function readAscii(view: DataView, offset: number, length: number): string {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += String.fromCharCode(view.getUint8(offset + i));
  }
  return out;
}

/**
 * Generates a valid RIFF WAVE 16-bit signed PCM buffer containing a sine tone.
 * Default: 1 kHz sine at -14 dBFS, 48 kHz, mono, 10 s (FEATURES §9.4).
 */
export function generateBeepWav(opts: BeepWavOptions = {}): Uint8Array {
  const durationSec = opts.durationSec ?? 10;
  const sampleRate = Math.round(opts.sampleRate ?? 48000);
  const frequencyHz = opts.frequencyHz ?? 1000;
  const levelDbFs = opts.levelDbFs ?? -14;
  const channels = opts.channels ?? 1;
  const fadeMs = opts.fadeMs ?? 2;

  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new RangeError(`durationSec must be positive, got ${durationSec}`);
  }
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError(`sampleRate must be positive, got ${sampleRate}`);
  }

  const bitsPerSample = 16;
  const bytesPerSample = bitsPerSample / 8;
  const sampleCount = Math.round(durationSec * sampleRate);
  const blockAlign = channels * bytesPerSample;
  const byteRate = sampleRate * blockAlign;
  const dataByteLength = sampleCount * blockAlign;
  const totalLength = 44 + dataByteLength;

  const buffer = new ArrayBuffer(totalLength);
  const view = new DataView(buffer);

  // RIFF header
  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, totalLength - 8, true);
  writeAscii(view, 8, 'WAVE');

  // fmt  chunk
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);

  // data chunk
  writeAscii(view, 36, 'data');
  view.setUint32(40, dataByteLength, true);

  const amplitude = Math.min(1, Math.pow(10, levelDbFs / 20)) * 32767;
  const omega = (2 * Math.PI * frequencyHz) / sampleRate;
  const fadeSamples = Math.min(Math.floor(sampleCount / 2), Math.round((fadeMs / 1000) * sampleRate));

  let offset = 44;
  for (let i = 0; i < sampleCount; i++) {
    let env = 1;
    if (fadeSamples > 0) {
      if (i < fadeSamples) env = i / fadeSamples;
      else if (i >= sampleCount - fadeSamples) env = (sampleCount - 1 - i) / fadeSamples;
    }
    const sample = Math.max(-32768, Math.min(32767, Math.round(Math.sin(omega * i) * amplitude * env)));
    for (let ch = 0; ch < channels; ch++) {
      view.setInt16(offset, sample, true);
      offset += 2;
    }
  }

  return new Uint8Array(buffer);
}

/**
 * Parses a RIFF WAVE header and locates the `fmt ` and `data` chunks.
 */
export function parseWavHeader(bytes: Uint8Array): Result<WavHeaderInfo, string> {
  if (bytes.byteLength < 44) {
    return err(`WAV buffer too short (${bytes.byteLength} bytes)`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  if (readAscii(view, 0, 4) !== 'RIFF') {
    return err('Missing RIFF header');
  }
  if (readAscii(view, 8, 4) !== 'WAVE') {
    return err('Missing WAVE format identifier');
  }

  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let byteRate = 0;
  let blockAlign = 0;
  let bitsPerSample = 0;
  let foundFmt = false;
  let dataOffset = -1;
  let dataByteLength = 0;

  let offset = 12;
  while (offset + 8 <= bytes.byteLength) {
    const chunkId = readAscii(view, offset, 4);
    const chunkSize = view.getUint32(offset + 4, true);
    const bodyStart = offset + 8;

    if (chunkId === 'fmt ') {
      if (chunkSize < 16 || bodyStart + 16 > bytes.byteLength) {
        return err('Truncated fmt chunk');
      }
      audioFormat = view.getUint16(bodyStart, true);
      channels = view.getUint16(bodyStart + 2, true);
      sampleRate = view.getUint32(bodyStart + 4, true);
      byteRate = view.getUint32(bodyStart + 8, true);
      blockAlign = view.getUint16(bodyStart + 12, true);
      bitsPerSample = view.getUint16(bodyStart + 14, true);
      foundFmt = true;
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataByteLength = chunkSize;
      break;
    }

    // Chunks are word-aligned (padded to even byte boundary)
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }

  if (!foundFmt) return err('Missing fmt chunk');
  if (dataOffset === -1) return err('Missing data chunk');
  if (blockAlign <= 0 || sampleRate <= 0 || channels <= 0) {
    return err('Invalid WAV audio parameters');
  }
  if (dataOffset + dataByteLength > bytes.byteLength) {
    return err('WAV data chunk extends past end of buffer');
  }

  const sampleCount = Math.floor(dataByteLength / blockAlign);
  const durationSec = sampleCount / sampleRate;

  return ok({
    audioFormat,
    channels,
    sampleRate,
    byteRate,
    blockAlign,
    bitsPerSample,
    dataOffset,
    dataByteLength,
    sampleCount,
    durationSec,
  });
}
