/** Offline sound design for the bundled library. All times are in seconds. */
export const SFX_SAMPLE_RATE = 48_000;
const TAU = 2 * Math.PI;
type Noise = () => number;
type Voice = (time: number, progress: number) => number;
type VoiceFactory = (noise: Noise) => Voice;

export interface BundledSfxSpec {
  readonly slug: string;
  readonly name: string;
  readonly durationSec: number;
  readonly subcategory: 'whoosh' | 'impact' | 'ui' | 'glitch' | 'utility';
  readonly direction: 'in' | 'out' | 'pan' | 'neutral';
  readonly pan: number;
  readonly tags: readonly string[];
  readonly voice: VoiceFactory;
}

// Seed each patch independently so reordering or adding patches never changes a render.
function mulberry32(slug: string): Noise {
  let seed = 0x811c9dc5;
  for (const ch of slug) seed = Math.imul(seed ^ ch.charCodeAt(0), 0x01000193);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x ^= x + Math.imul(x ^ (x >>> 7), 61 | x);
    return ((x ^ (x >>> 14)) >>> 0) / 2147483648 - 1;
  };
}

/** Trapezoidal state-variable filter. Integrator states survive cutoff modulation. */
function filter(mode: 'low' | 'band' | 'high', q = 0.707) {
  let ic1 = 0,
    ic2 = 0;
  const k = 1 / q;
  return (input: number, hz: number) => {
    const g = Math.tan((Math.PI * hz) / SFX_SAMPLE_RATE);
    const band = (ic1 + g * (input - ic2)) / (1 + g * (g + k));
    const low = ic2 + g * band;
    ic1 = 2 * band - ic1;
    ic2 = 2 * low - ic2;
    return mode === 'low' ? low : mode === 'high' ? input - k * band - low : band;
  };
}

function oscillator(shape: 'sine' | 'triangle' | 'saw' = 'sine') {
  let phase = 0;
  return (hz: number, modulation = 0) => {
    phase = (phase + hz / SFX_SAMPLE_RATE) % 1;
    if (shape === 'triangle') return 1 - 4 * Math.abs(phase - 0.5);
    if (shape === 'saw') return phase * 2 - 1;
    return Math.sin(TAU * phase + modulation);
  };
}

const glide = (from: number, to: number, u: number) => from * (to / from) ** u;
const decay = (t: number, tau: number) => Math.exp(-t / tau);
const smooth = (u: number) => {
  const x = Math.max(0, Math.min(1, u));
  return x * x * (3 - 2 * x);
};

function adsr(u: number, attack: number, drop: number, sustain: number, release: number) {
  return smooth(u / attack) * (1 - (1 - sustain) * smooth((u - attack) / drop)) * smooth((1 - u) / release);
}

// A moving band of wind over a lower Doppler sweep. The bright crest passes
// before the low mass, leaving a darker tail rather than sustained white hiss.
function wind(startHz: number, endHz: number, crest: number, width: number, weight: number): VoiceFactory {
  return (noise) => {
    const body = filter('band', 1.15),
      air = filter('high'),
      soften = filter('low');
    const rumble = filter('band', 1.5),
      bass = oscillator();
    return (_, u) => {
      const distance = (u - crest) / width;
      const gust = Math.exp(-distance * distance);
      const sweep = smooth((u - crest) / (2 * width) + 0.5);
      const hz = glide(startHz, endHz, sweep);
      const n = noise();
      const breath = soften(air(n, 2400), 3200 + 6300 * gust);
      const core = body(n, hz) * Math.sqrt(1400 / hz);
      const low = 2.4 * rumble(n, 125 + 140 * gust) + 0.13 * bass(glide(123, 48, sweep));
      return gust * (core + 0.33 * gust * breath) + weight * low * Math.exp(-0.74 * (distance - 0.12) ** 2);
    };
  };
}

function pop(bright: boolean): VoiceFactory {
  return (noise) => {
    const tone = oscillator(),
      overtone = oscillator(),
      tap = filter('band', 2);
    return (t) => {
      const hz = (bright ? 1350 : 780) * (1 - 0.77 * decay(t, bright ? 0.012 : 0.024));
      return (
        decay(t, 0.036) * (tone(hz) + 0.24 * overtone(2.03 * hz) * decay(t, 0.013)) +
        0.7 * tap(noise(), 3200) * decay(t, 0.004)
      );
    };
  };
}

function impact(deep: boolean): VoiceFactory {
  return (noise) => {
    const sub = oscillator(),
      edge = oscillator('triangle'),
      dust = filter('low'),
      crack = filter('band');
    return (t, u) => {
      const hz = deep ? 29 + 98 * decay(t, 0.21) : 43 + 160 * decay(t, 0.023);
      const boom = sub(hz) + 0.34 * edge(hz * 2.01);
      const air = dust(noise(), 280 + 2450 * decay(t, 0.11));
      const hit = crack(noise(), 1650) * decay(t, 0.022);
      return (
        boom * decay(t, deep ? 0.47 : 0.19) * smooth((1 - u) / 0.26) +
        (deep ? 0.45 : 1.4) * (air * decay(t, 0.19) + hit)
      );
    };
  };
}

function riser(baseHz: number, octaves: number): VoiceFactory {
  return (noise) => {
    const left = oscillator('saw'),
      right = oscillator('saw'),
      sub = oscillator();
    const sweep = filter('low', 1.1),
      air = filter('band');
    return (t, u) => {
      const climb = smooth(u / 0.66);
      const hz = baseHz * 2 ** (octaves * climb);
      const voices = left(hz) + right(hz * 1.013) + 0.48 * sub(hz / 2);
      const texture = sweep(voices, hz * 3.5) + air(noise(), 450 + 3400 * climb);
      const pulse = 0.89 + 0.11 * Math.sin(TAU * (3 * t + 5 * t * t));
      return texture * pulse * adsr(u, 0.54, 0.16, 0.26, 0.33);
    };
  };
}

function glitch(digital: boolean): VoiceFactory {
  return (noise) => {
    const carrier = oscillator(),
      mod = oscillator(),
      tone = filter('low');
    const notes = [510, 1020, 382, 764, 255, 0, 1530, 510, 128, 0, 382, 191];
    return (t, u) => {
      const step = u * notes.length;
      const fraction = step % 1;
      const hz = digital ? (notes[Math.floor(step)] ?? 0) : glide(1940, 81, Math.sqrt(u));
      const fm = carrier(hz, mod(2.48 * hz) * (digital ? 1.25 : 3.8 * decay(t, 0.065)));
      const gate = digital ? adsr(fraction, 0.055, 0.2, 0.72, 0.18) : 1;
      const signal = hz ? fm + 0.24 * noise() : 0;
      return tone(signal * gate, 5100 - u * 3800) * decay(u, digital ? 0.68 : 0.35);
    };
  };
}

// A spring resonance and two bands of contact noise per mechanical strike.
function mechanism(hz: number, strikes: readonly number[], ring: number): VoiceFactory {
  return (noise) => {
    const contact = filter('band', 1.8),
      caseBody = filter('band', 3);
    return (t) => {
      let fast = 0,
        slow = 0;
      for (const [i, start] of strikes.entries()) {
        const age = t - start;
        if (age < 0) continue;
        const strength = i === 1 ? 0.64 : 1;
        fast += strength * decay(age, 0.003);
        slow += strength * decay(age, 0.013);
      }
      const n = noise();
      return fast * contact(n, hz * 3.2) + slow * (caseBody(n, hz) + ring * Math.sin(TAU * hz * t));
    };
  };
}

function chime(bell: boolean): VoiceFactory {
  const partials = bell ? [784, 1571, 2113, 3228, 4274] : [1046.5, 2093, 3139.5];
  return () => (t) => {
    let signal = 0;
    for (const [i, hz] of partials.entries()) {
      const envelope = decay(t, (bell ? 0.24 : 0.115) / (1 + 0.65 * i));
      signal += (Math.sin(TAU * hz * t) * envelope) / (i + 1);
      if (!bell && t > 0.115) {
        const age = t - 0.115;
        signal += (0.85 * Math.sin(TAU * hz * 1.5 * age) * smooth(age / 0.006) * decay(age, 0.12)) / (i + 1);
      }
    }
    return signal;
  };
}

function patch(
  slug: string,
  name: string,
  durationSec: number,
  subcategory: BundledSfxSpec['subcategory'],
  voice: VoiceFactory,
  keywords: string,
  direction: BundledSfxSpec['direction'] = 'neutral',
  pan = 0,
): BundledSfxSpec {
  return {
    slug,
    name,
    durationSec,
    subcategory,
    voice,
    direction,
    pan,
    tags: [...new Set([subcategory, ...keywords.split(' '), 'dźwięk'])],
  };
}

export const BUNDLED_SFX_SPECS: readonly BundledSfxSpec[] = [
  patch(
    'whoosh-fast',
    'Whoosh Fast',
    0.38,
    'whoosh',
    wind(560, 2350, 0.43, 0.19, 0.76),
    'fast wind transition szybki przejście',
  ),
  patch(
    'whoosh-slow',
    'Whoosh Slow',
    0.95,
    'whoosh',
    wind(1350, 320, 0.49, 0.32, 1.25),
    'slow wind transition wolny wiatr przejście',
  ),
  patch(
    'whoosh-zoom-in',
    'Zoom In Whoosh',
    0.48,
    'whoosh',
    wind(310, 3400, 0.54, 0.24, 1.1),
    'zoom in riser transition przybliżenie przejście',
    'in',
  ),
  patch(
    'whoosh-zoom-in-fast',
    'Fast Zoom In',
    0.28,
    'whoosh',
    wind(510, 4300, 0.53, 0.2, 0.83),
    'zoom in fast transition szybkie przybliżenie',
    'in',
  ),
  patch(
    'whoosh-zoom-out',
    'Zoom Out Whoosh',
    0.5,
    'whoosh',
    wind(3700, 290, 0.39, 0.25, 1.25),
    'zoom out pull transition oddalenie przejście',
    'out',
  ),
  patch(
    'whoosh-zoom-out-fast',
    'Fast Zoom Out',
    0.3,
    'whoosh',
    wind(4400, 420, 0.4, 0.21, 0.95),
    'zoom out fast transition szybkie oddalenie',
    'out',
  ),
  patch(
    'whoosh-pan-left',
    'Whip Pan Left',
    0.35,
    'whoosh',
    wind(2900, 520, 0.5, 0.25, 0.85),
    'pan whip left swipe lewo przesunięcie',
    'pan',
    -0.8,
  ),
  patch(
    'whoosh-pan-right',
    'Whip Pan Right',
    0.35,
    'whoosh',
    wind(2900, 520, 0.5, 0.25, 0.85),
    'pan whip right swipe prawo przesunięcie',
    'pan',
    0.8,
  ),
  patch(
    'swoosh-transition',
    'Soft Transition Swoosh',
    0.65,
    'whoosh',
    wind(850, 370, 0.48, 0.28, 0.55),
    'swoosh pan soft transition łagodne przejście',
    'pan',
  ),
  patch('pop-bright', 'Pop Bright', 0.16, 'ui', pop(true), 'pop bright bubble bańka jasny'),
  patch('pop-soft', 'Pop Bubble Soft', 0.18, 'ui', pop(false), 'pop soft bubble bąbelek miękki'),
  patch(
    'sub-drop-deep',
    'Sub-Drop Deep',
    1.2,
    'impact',
    impact(true),
    'sub bass drop deep bas spadek',
    'out',
  ),
  patch(
    'sub-impact',
    'Cinematic Impact Hit',
    0.85,
    'impact',
    impact(false),
    'sub bass cinematic hit bas uderzenie',
  ),
  patch(
    'riser-tension',
    'Riser Tension',
    1.6,
    'whoosh',
    riser(48, 3.2),
    'riser tension build narastanie napięcie',
    'in',
  ),
  patch(
    'riser-short',
    'Short Zoom Riser',
    0.75,
    'whoosh',
    riser(86, 2.3),
    'riser short zoom narastanie przybliżenie',
    'in',
  ),
  patch('glitch-zap', 'Glitch Zap', 0.28, 'glitch', glitch(false), 'zap electric impuls elektryczny'),
  patch(
    'glitch-digital',
    'Digital Glitch Burst',
    0.42,
    'glitch',
    glitch(true),
    'digital burst zakłócenia cyfrowe',
  ),
  patch(
    'click-ui-tap',
    'UI Click Tap',
    0.09,
    'ui',
    mechanism(1520, [0, 0.014], 0.26),
    'click tap przycisk kliknięcie',
  ),
  patch(
    'click-soft-tick',
    'Soft Mechanical Tick',
    0.08,
    'ui',
    mechanism(830, [0], 0.09),
    'click soft tick mechanical tyknięcie mechaniczne',
  ),
  patch(
    'shutter-camera',
    'Camera Shutter',
    0.24,
    'ui',
    mechanism(1070, [0, 0.018, 0.082, 0.095, 0.14], 0.025),
    'camera photo shutter aparat migawka',
  ),
  patch('ding-bell', 'Ding Bell', 0.9, 'ui', chime(true), 'ding bell ring dzwonek'),
  patch('ding-notify', 'Clean Notify Chime', 0.6, 'ui', chime(false), 'ding notify chime powiadomienie'),
  patch(
    'censor-beep-1khz',
    'Censor Beep 1 kHz',
    0.5,
    'utility',
    () => (t) => Math.sin(TAU * 1000 * t),
    'censor beep 1khz broadcast cenzura sygnał',
  ),
];

/** Render interleaved stereo PCM16 with linked-channel peak normalization. */
export function synthesizeSfx(spec: BundledSfxSpec): Int16Array {
  const frames = Math.round(spec.durationSec * SFX_SAMPLE_RATE);
  const voice = spec.voice(mulberry32(spec.slug));
  const dry = new Float32Array(frames);
  const stereo = new Float32Array(frames * 2);
  const referenceTone = spec.slug === 'censor-beep-1khz';
  const dcBlock = filter('high');
  let peak = 0;
  for (let i = 0; i < frames; i++) {
    const t = i / SFX_SAMPLE_RATE,
      u = i / frames;
    const remaining = (frames - 1 - i) / SFX_SAMPLE_RATE;
    const signal = voice(t, u);
    if (referenceTone) {
      // Preserve the calibrated sine, bypassing saturation, reflections and pan.
      stereo[i * 2] = stereo[i * 2 + 1] = signal * Math.min(1, t / 0.005, remaining / 0.005);
      continue;
    }
    const clean = dcBlock(signal, 20);
    dry[i] = clean;
    // Asymmetric early reflections, 7–23 ms.
    const wetL = 0.14 * (dry[i - 349] ?? 0) - 0.08 * (dry[i - 937] ?? 0);
    const wetR = 0.14 * (dry[i - 487] ?? 0) - 0.08 * (dry[i - 1103] ?? 0);
    const pan = spec.pan * Math.tanh(7 * (u - 0.45));
    const angle = ((pan + 1) * Math.PI) / 4;
    const fade = smooth(t / 0.0015) * smooth(remaining / Math.min(0.035, spec.durationSec * 0.12));
    const l = Math.tanh(1.35 * (clean + wetL)) * Math.cos(angle) * fade;
    const r = Math.tanh(1.35 * (clean + wetR)) * Math.sin(angle) * fade;
    stereo[i * 2] = l;
    stereo[i * 2 + 1] = r;
    peak = Math.max(peak, Math.abs(l), Math.abs(r));
  }
  const gain = referenceTone ? 10 ** (-14 / 20) : 10 ** (-1.5 / 20) / peak;
  if (!Number.isFinite(gain)) throw new Error('Invalid render for ' + spec.slug);
  return Int16Array.from(stereo, (sample) => Math.round(sample * gain * 32767));
}

/** NATIVE_STACK §4. Center of the loudest 12 ms RMS block in the first 60%.
 * Comparing sliding sums of squares gives the same argmax as RMS. */
export function computePeakOffsetSec(
  samples: ArrayLike<number>,
  sampleRate: number,
  channels: number,
): number {
  if (!Number.isInteger(channels) || channels < 1 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new RangeError('Expected positive sample rate and channel count');
  }
  const frames = Math.floor(samples.length / channels);
  const limit = Math.max(1, Math.floor(frames * 0.6));
  const width = Math.min(limit, Math.max(1, Math.round(sampleRate * 0.012)));
  let sum = 0,
    best = 0,
    center = 0;
  for (let i = 0; i < limit; i++) {
    for (let ch = 0; ch < channels; ch++) {
      const index = i * channels + ch;
      sum += (samples[index] ?? 0) ** 2;
      if (i >= width) sum -= samples[index - width * channels]! ** 2;
    }
    if (i + 1 >= width && sum > best) {
      best = sum;
      center = i + 1 - Math.ceil(width / 2);
    }
  }
  return center / sampleRate;
}

/** Absolute peaks across all channels, scaled to the clip's maximum for display. */
export function computeWaveformPeaks(
  samples: ArrayLike<number>,
  channels: number,
  bucketCount: number,
): number[] {
  if (!Number.isInteger(channels) || channels < 1 || !Number.isInteger(bucketCount) || bucketCount < 1) {
    throw new RangeError('Expected positive channel and bucket counts');
  }
  const frames = Math.floor(samples.length / channels);
  const peaks = new Array<number>(bucketCount).fill(0);
  let max = 0;
  for (let i = 0; i < frames; i++) {
    const bucket = Math.floor((i * bucketCount) / frames);
    for (let ch = 0; ch < channels; ch++) {
      const value = Math.abs(samples[i * channels + ch]!);
      peaks[bucket] = Math.max(peaks[bucket]!, value);
      max = Math.max(max, value);
    }
  }
  return max > 0 ? peaks.map((value) => value / max) : peaks;
}
