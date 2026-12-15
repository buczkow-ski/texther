// spec: FEATURES §9.4, PLAN Phase 9 (RIFF 16-bit PCM WAV generator & parser)
import { describe, expect, it } from 'vitest';
import { generateBeepWav, parseWavHeader } from '../../../src/core/audio/wav';

describe('FEATURES §9.4 — RIFF 16-bit PCM WAV generator & header parser', () => {
  it('generates a valid RIFF WAVE 1 kHz -14 dBFS beep with exact sample count and duration', () => {
    const wav = generateBeepWav({ durationSec: 1.5, sampleRate: 48000, frequencyHz: 1000, levelDbFs: -14, channels: 1 });
    const parsed = parseWavHeader(wav);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.value.audioFormat).toBe(1);
    expect(parsed.value.channels).toBe(1);
    expect(parsed.value.sampleRate).toBe(48000);
    expect(parsed.value.bitsPerSample).toBe(16);
    expect(parsed.value.sampleCount).toBe(72000);
    expect(parsed.value.durationSec).toBeCloseTo(1.5, 6);
    expect(wav.byteLength).toBe(44 + 72000 * 2);

    // Check peak amplitude corresponds to -14 dBFS (~6538 / 32767)
    const view = new DataView(wav.buffer, wav.byteOffset + parsed.value.dataOffset, parsed.value.dataByteLength);
    let maxAbs = 0;
    for (let i = 0; i < parsed.value.sampleCount; i++) {
      const v = Math.abs(view.getInt16(i * 2, true));
      if (v > maxAbs) maxAbs = v;
    }
    const expectedPeak = Math.pow(10, -14 / 20) * 32767;
    expect(maxAbs).toBeGreaterThan(expectedPeak * 0.98);
    expect(maxAbs).toBeLessThanOrEqual(expectedPeak * 1.02);
  });

  it('supports stereo output and rejects malformed buffers', () => {
    const stereo = generateBeepWav({ durationSec: 0.25, sampleRate: 44100, channels: 2 });
    const parsed = parseWavHeader(stereo);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.value.channels).toBe(2);
      expect(parsed.value.blockAlign).toBe(4);
      expect(parsed.value.sampleCount).toBe(11025);
    }

    expect(parseWavHeader(new Uint8Array(10)).ok).toBe(false);
    expect(parseWavHeader(new Uint8Array(64)).ok).toBe(false);
  });
});
