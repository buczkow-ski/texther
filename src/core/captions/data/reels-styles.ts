// spec: FEATURES §1.4.3, LOCALIZATION §3.3
export type SafeAreaPreset = 'tiktok' | 'reels' | 'shorts' | 'none';

export interface SafeAreaMargins {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export interface ReelsStyle {
  id: string;
  name: string;
  category?: 'viral' | 'minimal' | 'bold' | 'cinematic' | 'retro';
  uppercase?: boolean;
  italic?: boolean;
  gradient?: { from: string; to: string; angleDeg?: number };
  outerStroke?: { color: string; widthPx: number };
  entranceAnimation?: 'none' | 'pop-in' | 'slide-up' | 'fade-scale';
  font: {
    family: string;
    weight: number;
    sizePx: number;
    letterSpacing: number;
    lineHeight: number;
  };
  fill: string;
  stroke?: { color: string; widthPx: number };
  shadow?: { color: string; blur: number; dx: number; dy: number };
  highlight: {
    style: 'color' | 'box' | 'underline' | 'scale' | 'glow';
    color: string;
    textColor?: string;
    radiusPx?: number;
    scale?: number;
  };
  keyword: {
    color: string;
    style: 'color' | 'box' | 'emoji-accent';
  };
  position: {
    yPercent: number;
    safeArea: SafeAreaPreset;
  };
  background?: {
    color: string;
    paddingPx: number;
    radiusPx: number;
  };
}

export interface ReelsStyleOverrides {
  fontSizePx?: number;
  yPercent?: number;
  fillColor?: string;
  highlightColor?: string;
  entranceAnimation?: NonNullable<ReelsStyle['entranceAnimation']>;
  uppercase?: boolean;
  fontFamily?: string;
}

/** A solid color replaces a gradient until that override is reset. */
export function applyReelsStyleOverrides(base: ReelsStyle, overrides: ReelsStyleOverrides): ReelsStyle {
  const style: ReelsStyle = {
    ...base,
    font: {
      ...base.font,
      sizePx: overrides.fontSizePx ?? base.font.sizePx,
      family: overrides.fontFamily?.trim() || base.font.family,
    },
    position: { ...base.position, yPercent: overrides.yPercent ?? base.position.yPercent },
    highlight: { ...base.highlight },
  };
  if (overrides.fillColor !== undefined) {
    style.fill = overrides.fillColor;
    delete style.gradient;
  }
  if (overrides.highlightColor !== undefined) {
    style.highlight.color = overrides.highlightColor;
    if (style.highlight.style === 'color' || style.highlight.style === 'scale') {
      style.highlight.textColor = overrides.highlightColor;
    }
  }
  if (overrides.uppercase !== undefined) style.uppercase = overrides.uppercase;
  if (overrides.entranceAnimation !== undefined) style.entranceAnimation = overrides.entranceAnimation;
  return style;
}

/** Safe areas (fractions of a 1080×1920 vertical frame that captions must avoid). */
export const SAFE_AREAS: Readonly<Record<SafeAreaPreset, SafeAreaMargins>> = {
  tiktok: { top: 0.12, bottom: 0.2, left: 0, right: 0.15 },
  reels: { top: 0.1, bottom: 0.22, left: 0, right: 0.12 },
  shorts: { top: 0.1, bottom: 0.18, left: 0, right: 0.12 },
  none: { top: 0, bottom: 0, left: 0, right: 0 },
};

/** Fonts verified to include full Polish diacritics (LOCALIZATION §3.3). */
export const POLISH_CAPABLE_FONT_FALLBACKS: readonly string[] = [
  'Montserrat',
  'Inter',
  'Segoe UI',
  'Arial',
  'Helvetica Neue',
  'Georgia',
  'Trebuchet MS',
  'Consolas',
  'Courier New',
  'Verdana',
];

/** Built-in Reels style presets (FEATURES §1.4.3) using Polish-capable fonts. */
export const REELS_STYLE_PRESETS: readonly ReelsStyle[] = [
  {
    id: 'bold-pop',
    category: 'viral',
    name: 'Bold Pop',
    font: { family: 'Montserrat', weight: 800, sizePx: 74, letterSpacing: 0.5, lineHeight: 1.15 },
    fill: '#FFFFFF',
    stroke: { color: '#000000', widthPx: 8 },
    shadow: { color: 'rgba(0,0,0,0.65)', blur: 12, dx: 0, dy: 4 },
    highlight: { style: 'scale', color: '#F59E0B', textColor: '#F59E0B', scale: 1.14 },
    keyword: { color: '#FACC15', style: 'color' },
    position: { yPercent: 68, safeArea: 'reels' },
  },
  {
    id: 'clean-white',
    category: 'minimal',
    name: 'Clean White',
    font: { family: 'Inter', weight: 700, sizePx: 64, letterSpacing: 0, lineHeight: 1.2 },
    fill: '#FFFFFF',
    shadow: { color: 'rgba(0,0,0,0.55)', blur: 10, dx: 0, dy: 3 },
    highlight: { style: 'color', color: '#38BDF8', textColor: '#38BDF8' },
    keyword: { color: '#F59E0B', style: 'color' },
    position: { yPercent: 70, safeArea: 'reels' },
  },
  {
    id: 'boxed-amber',
    category: 'bold',
    name: 'Boxed Amber',
    font: { family: 'Montserrat', weight: 800, sizePx: 68, letterSpacing: 0.4, lineHeight: 1.22 },
    fill: '#FFFFFF',
    stroke: { color: '#111827', widthPx: 4 },
    highlight: { style: 'box', color: '#F59E0B', textColor: '#111827', radiusPx: 14 },
    keyword: { color: '#FDE047', style: 'box' },
    position: { yPercent: 68, safeArea: 'tiktok' },
  },
  {
    id: 'karaoke-green',
    category: 'viral',
    name: 'Karaoke Green',
    font: { family: 'Montserrat', weight: 800, sizePx: 70, letterSpacing: 0.2, lineHeight: 1.18 },
    fill: '#F8FAFC',
    stroke: { color: '#09090B', widthPx: 7 },
    highlight: { style: 'color', color: '#22C55E', textColor: '#22C55E' },
    keyword: { color: '#4ADE80', style: 'color' },
    position: { yPercent: 68, safeArea: 'shorts' },
  },
  {
    id: 'neon',
    category: 'retro',
    name: 'Neon',
    font: { family: 'Montserrat', weight: 800, sizePx: 72, letterSpacing: 1, lineHeight: 1.16 },
    fill: '#E0F2FE',
    shadow: { color: '#06B6D4', blur: 22, dx: 0, dy: 0 },
    highlight: { style: 'glow', color: '#EC4899', textColor: '#FCE7F3' },
    keyword: { color: '#22D3EE', style: 'color' },
    position: { yPercent: 66, safeArea: 'tiktok' },
  },
  {
    id: 'minimal-lower',
    category: 'minimal',
    name: 'Minimal Lower',
    font: { family: 'Inter', weight: 600, sizePx: 54, letterSpacing: 0.2, lineHeight: 1.25 },
    fill: '#F8FAFC',
    highlight: { style: 'underline', color: '#F59E0B', textColor: '#FFFFFF' },
    keyword: { color: '#F59E0B', style: 'color' },
    position: { yPercent: 76, safeArea: 'shorts' },
    background: { color: 'rgba(15,23,42,0.72)', paddingPx: 18, radiusPx: 12 },
  },
  {
    id: 'stroke-heavy',
    category: 'bold',
    name: 'Stroke Heavy',
    font: { family: 'Arial', weight: 900, sizePx: 78, letterSpacing: 0.5, lineHeight: 1.12 },
    fill: '#FEF08A',
    stroke: { color: '#000000', widthPx: 12 },
    highlight: { style: 'color', color: '#FFFFFF', textColor: '#FFFFFF' },
    keyword: { color: '#FB7185', style: 'color' },
    position: { yPercent: 65, safeArea: 'reels' },
  },
  {
    id: 'subtle-shadow',
    category: 'cinematic',
    name: 'Subtle Shadow',
    font: { family: 'Segoe UI', weight: 700, sizePx: 62, letterSpacing: 0, lineHeight: 1.22 },
    fill: '#FFFFFF',
    shadow: { color: 'rgba(0,0,0,0.75)', blur: 16, dx: 0, dy: 6 },
    highlight: { style: 'color', color: '#A78BFA', textColor: '#A78BFA' },
    keyword: { color: '#FBBF24', style: 'emoji-accent' },
    position: { yPercent: 70, safeArea: 'none' },
  },
  {
    id: 'punch-pop',
    name: 'Punch Pop',
    category: 'viral',
    uppercase: true,
    entranceAnimation: 'pop-in',
    font: { family: 'Montserrat', weight: 900, sizePx: 86, letterSpacing: -1, lineHeight: 1.18 },
    fill: '#FFFAE9',
    stroke: { color: '#250D24', widthPx: 9 },
    shadow: { color: '#E11D63', blur: 0, dx: 4, dy: 6 },
    highlight: { style: 'scale', color: '#FF5482', scale: 1.17 },
    keyword: { color: '#FFE450', style: 'color' },
    position: { yPercent: 61, safeArea: 'tiktok' },
  },
  {
    id: 'highlighter-box',
    name: 'Highlighter Box',
    category: 'viral',
    entranceAnimation: 'slide-up',
    font: { family: 'Inter', weight: 800, sizePx: 73, letterSpacing: -0.5, lineHeight: 1.34 },
    fill: '#FFFFFF',
    stroke: { color: '#101D18', widthPx: 6 },
    highlight: { style: 'box', color: '#CCFF41', textColor: '#0A2012', radiusPx: 4 },
    keyword: { color: '#6FFFD0', style: 'color' },
    position: { yPercent: 65, safeArea: 'reels' },
  },
  {
    id: 'comic-heavy',
    name: 'Comic Heavy',
    category: 'bold',
    uppercase: true,
    italic: true,
    entranceAnimation: 'pop-in',
    font: { family: 'Trebuchet MS', weight: 900, sizePx: 84, letterSpacing: 1, lineHeight: 1.3 },
    fill: '#FFE032',
    stroke: { color: '#19152D', widthPx: 12 },
    outerStroke: { color: '#FFFFFF', widthPx: 5 },
    shadow: { color: '#19152D', blur: 0, dx: 7, dy: 8 },
    highlight: { style: 'scale', color: '#FF6446', scale: 1.12 },
    keyword: { color: '#64ECFF', style: 'color' },
    position: { yPercent: 62, safeArea: 'shorts' },
  },
  {
    id: 'glass-pill',
    name: 'Glass Pill',
    category: 'minimal',
    entranceAnimation: 'fade-scale',
    font: { family: 'Segoe UI', weight: 600, sizePx: 60, letterSpacing: 0.3, lineHeight: 1.3 },
    fill: '#FFFFFF',
    background: { color: 'rgba(24,36,55,0.64)', paddingPx: 36, radiusPx: 120 },
    highlight: { style: 'box', color: '#B3EBFF', textColor: '#112A3F', radiusPx: 60 },
    keyword: { color: '#B5FFE4', style: 'color' },
    position: { yPercent: 72, safeArea: 'reels' },
  },
  {
    id: 'cyber-neon',
    name: 'Cyber Neon',
    category: 'retro',
    uppercase: true,
    entranceAnimation: 'slide-up',
    font: { family: 'Consolas', weight: 700, sizePx: 76, letterSpacing: 2, lineHeight: 1.22 },
    fill: '#85FFFC',
    stroke: { color: '#111238', widthPx: 4 },
    shadow: { color: '#00F4FF', blur: 12, dx: 0, dy: 0 },
    highlight: { style: 'glow', color: '#CA35FF', textColor: '#FFE8FF' },
    keyword: { color: '#E2FF64', style: 'color' },
    position: { yPercent: 64, safeArea: 'shorts' },
  },
  {
    id: 'podcast-clean',
    name: 'Podcast Clean',
    category: 'minimal',
    font: { family: 'Inter', weight: 600, sizePx: 62, letterSpacing: 0, lineHeight: 1.25 },
    fill: '#F9F5EB',
    background: { color: 'rgba(17,18,23,0.88)', paddingPx: 22, radiusPx: 16 },
    highlight: { style: 'color', color: '#FFA488' },
    keyword: { color: '#FFE1B0', style: 'color' },
    position: { yPercent: 73, safeArea: 'shorts' },
  },
  {
    id: 'editorial-serif',
    name: 'Editorial Serif',
    category: 'cinematic',
    italic: true,
    entranceAnimation: 'fade-scale',
    font: { family: 'Georgia', weight: 400, sizePx: 72, letterSpacing: 0.4, lineHeight: 1.32 },
    fill: '#FFFAEB',
    shadow: { color: 'rgba(14,9,5,0.9)', blur: 8, dx: 0, dy: 3 },
    highlight: { style: 'underline', color: '#E2B070', textColor: '#FFE5A8' },
    keyword: { color: '#FFE5A8', style: 'color' },
    position: { yPercent: 72, safeArea: 'none' },
  },
  {
    id: 'typewriter-mono',
    name: 'Typewriter Mono',
    category: 'retro',
    font: { family: 'Courier New', weight: 700, sizePx: 58, letterSpacing: 1, lineHeight: 1.32 },
    fill: '#27241F',
    background: { color: '#F4EAD1', paddingPx: 20, radiusPx: 2 },
    highlight: { style: 'box', color: '#34312D', textColor: '#FFF8EA', radiusPx: 1 },
    keyword: { color: '#A12A1F', style: 'color' },
    position: { yPercent: 69, safeArea: 'shorts' },
  },
  {
    id: 'fire-outline',
    name: 'Fire Outline',
    category: 'bold',
    uppercase: true,
    entranceAnimation: 'pop-in',
    font: { family: 'Arial', weight: 900, sizePx: 82, letterSpacing: 1, lineHeight: 1.24 },
    fill: '#FFDB69',
    gradient: { from: '#FFFBAB', to: '#FF7526', angleDeg: 90 },
    stroke: { color: '#49140F', widthPx: 9 },
    outerStroke: { color: '#FF4821', widthPx: 4 },
    highlight: { style: 'glow', color: '#FF5E00', textColor: '#FFFFFF' },
    keyword: { color: '#FFF69B', style: 'color' },
    position: { yPercent: 62, safeArea: 'reels' },
  },
  {
    id: 'dual-tone',
    name: 'Dual-Tone',
    category: 'viral',
    italic: true,
    entranceAnimation: 'slide-up',
    font: { family: 'Montserrat', weight: 800, sizePx: 74, letterSpacing: -0.6, lineHeight: 1.16 },
    fill: '#80EFFF',
    stroke: { color: '#170E35', widthPx: 8 },
    highlight: { style: 'color', color: '#FF86BF' },
    keyword: { color: '#FFFFFF', style: 'color' },
    position: { yPercent: 67, safeArea: 'tiktok' },
  },
  {
    id: 'documentary-bar',
    name: 'Documentary Bar',
    category: 'cinematic',
    entranceAnimation: 'slide-up',
    font: { family: 'Helvetica Neue', weight: 500, sizePx: 56, letterSpacing: 0.6, lineHeight: 1.29 },
    fill: '#FFFFFF',
    background: { color: 'rgba(4,8,12,0.9)', paddingPx: 24, radiusPx: 0 },
    highlight: { style: 'underline', color: '#FFCF57', textColor: '#FFFFFF' },
    keyword: { color: '#FFDF8D', style: 'color' },
    position: { yPercent: 81, safeArea: 'none' },
  },
  {
    id: 'gradient-glow',
    name: 'Gradient Glow',
    category: 'cinematic',
    entranceAnimation: 'fade-scale',
    font: { family: 'Montserrat', weight: 700, sizePx: 76, letterSpacing: 0, lineHeight: 1.2 },
    fill: '#C4B5FD',
    gradient: { from: '#92F9FF', to: '#F5A0FF', angleDeg: 22 },
    shadow: { color: '#7139CF', blur: 18, dx: 0, dy: 3 },
    highlight: { style: 'glow', color: '#29E3FF', textColor: '#FFFFFF' },
    keyword: { color: '#FFDEF5', style: 'color' },
    position: { yPercent: 66, safeArea: 'reels' },
  },
  {
    id: 'viral-impact',
    name: 'Viral Impact',
    category: 'viral',
    uppercase: true,
    entranceAnimation: 'pop-in',
    font: { family: 'Verdana', weight: 900, sizePx: 90, letterSpacing: -2, lineHeight: 1.32 },
    fill: '#FFFFFF',
    stroke: { color: '#070707', widthPx: 11 },
    highlight: { style: 'box', color: '#DA1644', textColor: '#FFFFFF', radiusPx: 10 },
    keyword: { color: '#FFE949', style: 'color' },
    position: { yPercent: 58, safeArea: 'tiktok' },
  },
  {
    id: 'retro-vhs',
    name: 'Retro VHS',
    category: 'retro',
    uppercase: true,
    italic: true,
    font: { family: 'Consolas', weight: 700, sizePx: 68, letterSpacing: 3, lineHeight: 1.2 },
    fill: '#F7F9FF',
    stroke: { color: '#163B79', widthPx: 4 },
    shadow: { color: '#F92E89', blur: 0, dx: -5, dy: 2 },
    highlight: { style: 'color', color: '#5EFFF3' },
    keyword: { color: '#FFF38A', style: 'color' },
    position: { yPercent: 74, safeArea: 'shorts' },
  },
  {
    id: 'minimal-studio',
    name: 'Minimal Studio',
    category: 'minimal',
    font: { family: 'Segoe UI', weight: 500, sizePx: 52, letterSpacing: 1.4, lineHeight: 1.34 },
    fill: '#F7F8F9',
    shadow: { color: 'rgba(0,0,0,0.82)', blur: 7, dx: 0, dy: 2 },
    highlight: { style: 'underline', color: '#5FF3BB', textColor: '#FFFFFF' },
    keyword: { color: '#B5FEE8', style: 'color' },
    position: { yPercent: 77, safeArea: 'shorts' },
  },
  {
    id: 'bold-split',
    name: 'Bold Split',
    category: 'bold',
    uppercase: true,
    entranceAnimation: 'slide-up',
    font: { family: 'Inter', weight: 900, sizePx: 80, letterSpacing: -0.8, lineHeight: 1.34 },
    fill: '#FFFFFF',
    background: { color: '#212149', paddingPx: 26, radiusPx: 5 },
    highlight: { style: 'box', color: '#FFE568', textColor: '#212149', radiusPx: 2 },
    keyword: { color: '#C7B9FF', style: 'box' },
    position: { yPercent: 64, safeArea: 'reels' },
  },
];

const BY_ID = new Map<string, ReelsStyle>(REELS_STYLE_PRESETS.map((s) => [s.id, s]));

export function getReelsStylePreset(id: string): ReelsStyle | undefined {
  return BY_ID.get(id);
}

export interface LayoutBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Clamps a text block box inside the safe area for the given frame dimensions. */
export function clampBoxToSafeArea(
  box: LayoutBox,
  frame: { width: number; height: number },
  safeArea: SafeAreaPreset,
): LayoutBox {
  const m = SAFE_AREAS[safeArea];
  const minX = frame.width * m.left;
  const maxX = frame.width * (1 - m.right);
  const minY = frame.height * m.top;
  const maxY = frame.height * (1 - m.bottom);

  const availW = Math.max(0, maxX - minX);
  const availH = Math.max(0, maxY - minY);
  const w = Math.min(box.width, availW);
  const h = Math.min(box.height, availH);

  const x = Math.min(Math.max(box.x, minX), Math.max(minX, maxX - w));
  const y = Math.min(Math.max(box.y, minY), Math.max(minY, maxY - h));
  return { x, y, width: w, height: h };
}
