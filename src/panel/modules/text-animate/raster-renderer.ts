// spec: FEATURES §1.5, LOCALIZATION §3.5 (Canvas 2D raster caption renderer + Polish diacritics glyph coverage check)
import {
  applyReelsStyleOverrides,
  POLISH_CAPABLE_FONT_FALLBACKS,
  SAFE_AREAS,
  type ReelsStyle,
  type SafeAreaPreset,
} from '../../../core/captions/data/reels-styles';
import { type CardLine } from '../../../core/captions/reels-layout';

export const POLISH_DIACRITICS = 'ąćęłńóśźżĄĆĘŁŃÓŚŹŻ';

const KNOWN_POLISH_FONTS = new Set([
  ...POLISH_CAPABLE_FONT_FALLBACKS.map((family) => family.toLowerCase()),
  'roboto',
  'open sans',
  'lato',
  'poppins',
  'helvetica',
  'noto sans',
  'source sans 3',
  'rubik',
  'oswald',
  'bebas neue',
]);

// Minimal valid 1x1 transparent PNG fallback for headless/test environments without canvas PNG encoding
const FALLBACK_PNG_1X1 = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, 0x00, 0x00,
  0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4, 0x89, 0x00, 0x00, 0x00,
  0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00, 0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d,
  0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function dataUrlToPngBytes(dataUrl: string): Uint8Array | null {
  const prefix = 'data:image/png;base64,';
  if (!dataUrl.startsWith(prefix)) return null;
  const b64 = dataUrl.slice(prefix.length);
  if (!b64) return null;
  try {
    if (typeof atob === 'function') {
      const bin = atob(b64);
      if (bin.length < 24) return null;
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      if (out[0] === 0x89 && out[1] === 0x50 && out[2] === 0x4e && out[3] === 0x47) {
        return out;
      }
    }
  } catch {
    // ignore decode failure in headless envs
  }
  return null;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

interface GlyphProbe {
  width: number;
  hash: number;
  hasPixels: boolean;
}

function probeGlyph(
  ctx: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  fontSpec: string,
  text: string,
): GlyphProbe {
  ctx.font = fontSpec;
  const m = ctx.measureText(text);
  const width = Number.isFinite(m?.width) ? m.width : 0;
  let hash = 2166136261;
  let hasPixels = false;
  if (
    typeof ctx.clearRect === 'function' &&
    typeof ctx.fillText === 'function' &&
    typeof ctx.getImageData === 'function'
  ) {
    try {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#000000';
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(text, 4, Math.max(20, canvas.height - 8));
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      for (let i = 3; i < data.length; i += 4) {
        const a = data[i] ?? 0;
        if (a !== 0) hasPixels = true;
        hash ^= a;
        hash = Math.imul(hash, 16777619) >>> 0;
      }
    } catch {
      // ignore headless canvas getImageData errors
    }
  }
  return { width, hash, hasPixels };
}

function probesDiffer(a: GlyphProbe, b: GlyphProbe): boolean {
  if (Math.abs(a.width - b.width) > 0.1) return true;
  if ((a.hasPixels || b.hasPixels) && a.hash !== b.hash) return true;
  return false;
}

/**
 * Checks whether a font family renders Polish diacritics (ąćęłńóśźż).
 * Compares Canvas 2D metrics & pixel hashes of `"fontFamily", monospace` / `"fontFamily", serif`
 * against bare `monospace` / `serif` fallbacks, with a deterministic allowlist fallback for headless environments.
 */
export function checkPolishGlyphCoverage(fontFamily: string): boolean {
  const norm = fontFamily.trim().toLowerCase();
  if (!norm) return false;
  if (typeof document === 'undefined') {
    return KNOWN_POLISH_FONTS.has(norm);
  }
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 36;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.measureText !== 'function') {
    return KNOWN_POLISH_FONTS.has(norm);
  }

  const cleanFamily = fontFamily.trim().replace(/"/g, '');
  const fontMono = `24px "${cleanFamily}", monospace`;
  const fontSerif = `24px "${cleanFamily}", serif`;

  const monoProbe = probeGlyph(ctx, canvas, '24px monospace', 'WMil');
  if (monoProbe.width <= 0) {
    return KNOWN_POLISH_FONTS.has(norm);
  }
  const serifProbe = probeGlyph(ctx, canvas, '24px serif', 'WMil');
  const fontAscii = probeGlyph(ctx, canvas, fontMono, 'acelnoszz');
  const monoAscii = probeGlyph(ctx, canvas, '24px monospace', 'acelnoszz');
  const fontDiacAll = probeGlyph(ctx, canvas, fontMono, POLISH_DIACRITICS);
  const monoDiacAll = probeGlyph(ctx, canvas, '24px monospace', POLISH_DIACRITICS);
  const fontSerifAll = probeGlyph(ctx, canvas, fontSerif, POLISH_DIACRITICS);
  const serifDiacAll = probeGlyph(ctx, canvas, '24px serif', POLISH_DIACRITICS);

  const canDistinguishFonts =
    probesDiffer(monoProbe, serifProbe) ||
    probesDiffer(fontAscii, monoAscii) ||
    probesDiffer(fontDiacAll, monoDiacAll) ||
    probesDiffer(fontSerifAll, serifDiacAll) ||
    monoProbe.hasPixels;

  if (!canDistinguishFonts) {
    return KNOWN_POLISH_FONTS.has(norm);
  }

  for (const ch of POLISH_DIACRITICS) {
    const fMono = probeGlyph(ctx, canvas, fontMono, ch);
    const bMono = probeGlyph(ctx, canvas, '24px monospace', ch);
    if (probesDiffer(fMono, bMono)) continue;

    const fSerif = probeGlyph(ctx, canvas, fontSerif, ch);
    const bSerif = probeGlyph(ctx, canvas, '24px serif', ch);
    if (probesDiffer(fSerif, bSerif)) continue;

    return false;
  }
  return true;
}

export interface RenderCaptionCardOptions {
  lines: readonly string[];
  fontFamily: string;
  fontSizePx: number;
  color: string;
  strokeColor?: string;
  width: number;
  height: number;
  styledLines?: readonly CardLine[];
  activeWordId?: number | null;
  style?: ReelsStyle;
  safeArea?: SafeAreaPreset;
}

function luminance(hex: string): number {
  const linear = (index: number): number => {
    const v = parseInt(hex.slice(index, index + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(1) + 0.7152 * linear(3) + 0.0722 * linear(5);
}

function contrastingText(background: string, preferred: string): string {
  const bg = luminance(background);
  const fg = luminance(preferred);
  const contrast = (Math.max(bg, fg) + 0.05) / (Math.min(bg, fg) + 0.05);
  if (contrast >= 4.5 || !Number.isFinite(contrast)) return preferred;
  return bg > 0.179 ? '#000000' : '#FFFFFF';
}

function textFill(
  ctx: CanvasRenderingContext2D,
  style: ReelsStyle,
  width: number,
  height: number,
): string | CanvasGradient {
  const { gradient } = style;
  if (!gradient || typeof ctx.createLinearGradient !== 'function') return style.fill;
  const angle = ((gradient.angleDeg ?? 0) * Math.PI) / 180;
  const x = Math.cos(angle);
  const y = Math.sin(angle);
  const radius = (Math.abs(x) * width + Math.abs(y) * height) / 2;
  try {
    const fill = ctx.createLinearGradient(-x * radius, -y * radius, x * radius, y * radius);
    fill.addColorStop(0, gradient.from);
    fill.addColorStop(1, gradient.to);
    return fill;
  } catch {
    // Some lightweight canvas implementations expose only a stub gradient API.
    return style.fill;
  }
}

/** Draw the same card for the editor, preset swatches and exported PNGs. */
export function renderCardToCanvas(
  canvas: HTMLCanvasElement,
  opts: RenderCaptionCardOptions,
  scale = Math.max(0.5, Math.min(opts.width, opts.height) / 1080),
): boolean {
  const width = Math.max(64, Math.round(opts.width));
  const height = Math.max(64, Math.round(opts.height));
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.measureText !== 'function') return false;
  if (opts.style && typeof ctx.translate !== 'function') return false;
  ctx.clearRect(0, 0, width, height);
  ctx.lineJoin = 'round';
  ctx.miterLimit = 2;

  // Plain caption-editor lines carry explicit colors alongside a base preset.
  let style = opts.style;
  if (style && !opts.styledLines?.length) {
    style = applyReelsStyleOverrides(style, {
      fontSizePx: opts.fontSizePx,
      ...(opts.color !== style.fill ? { fillColor: opts.color } : {}),
    });
    if (style.stroke && opts.strokeColor) style.stroke = { ...style.stroke, color: opts.strokeColor };
  }
  const fontWeight = style?.font.weight ?? 800;
  const lineHeightFactor = style?.font.lineHeight ?? 1.2;
  const safe = SAFE_AREAS[opts.safeArea ?? style?.position.safeArea ?? 'none'];
  const safeHorizPx = width * Math.max(0.05, safe.left, safe.right);
  const availW = Math.max(width * 0.5, width - safeHorizPx * 2);

  let fontSize = Math.max(16, Math.round((style?.font.sizePx ?? opts.fontSizePx) * scale));
  const makeFontSpec = (sz: number): string =>
    `${style?.italic ? 'italic ' : ''}${fontWeight} ${sz}px "${opts.fontFamily.replace(/"/g, '')}", "Segoe UI", Arial, sans-serif`;

  ctx.textBaseline = 'middle';

  const clampCenterY = (blockHeight: number, extraPadY: number): number => {
    const halfBlock = blockHeight / 2 + extraPadY;
    const minY = height * safe.top + halfBlock;
    const maxY = height * (1 - safe.bottom) - halfBlock;
    const rawCenterY = height * ((style?.position.yPercent ?? 70) / 100);
    if (minY > maxY) {
      return (minY + maxY) / 2;
    }
    return Math.max(minY, Math.min(maxY, rawCenterY));
  };

  if (style) {
    const source = opts.styledLines?.length
      ? opts.styledLines
      : opts.lines.map((text, id) => ({ words: [{ id, text, keyword: false }] }));
    const styledLines = source.map((line) => ({
      words: line.words.map((word) => ({
        ...word,
        text: style.uppercase ? word.text.toUpperCase() : word.text,
      })),
    }));
    if ('letterSpacing' in ctx) ctx.letterSpacing = `${style.font.letterSpacing * scale}px`;
    const outerWidth = (style.outerStroke?.widthPx ?? 0) * scale;
    const hasBox = style.highlight.style === 'box' || style.keyword.style === 'box';
    const strokeColor = style.stroke?.color ?? opts.strokeColor;
    const strokeWidthAt = (sz: number): number =>
      style.stroke ? Math.max(2, style.stroke.widthPx * scale) : Math.max(2, sz * 0.08);
    const measureStyled = (sz: number) => {
      const spec = makeFontSpec(sz);
      ctx.font = spec;
      const sw = (strokeColor ? strokeWidthAt(sz) : 0) + outerWidth * 2;
      const isScaleHighlight = style.highlight.style === 'scale';
      // Reserve enough horizontal space for bold glyphs + stroke + optional active-word scale pop
      const baseSpace = Math.max(ctx.measureText(' ').width || 0, sz * 0.34);
      const spaceWidth =
        Math.max(baseSpace, hasBox ? sz * 0.44 : 0) + sw + (isScaleHighlight ? sz * 0.14 : 0);
      const requestedScale = isScaleHighlight ? (style.highlight.scale ?? 1.14) : 1;
      const lines = styledLines.map((line) => {
        const words = line.words.map((w) => {
          const isActive =
            opts.activeWordId !== null && opts.activeWordId !== undefined && w.id === opts.activeWordId;
          const baseWidth = ctx.measureText(w.text).width;
          // Clamp active-word scale overhang so long scaled words never collide with neighboring words
          let wordScale = 1;
          if (isActive && requestedScale > 1) {
            const maxOverhangEachSide = Math.max(0, (spaceWidth - sw) * 0.34);
            const maxSafeScale = baseWidth > 0 ? 1 + (maxOverhangEachSide * 2) / baseWidth : requestedScale;
            wordScale = Math.min(requestedScale, Math.max(1.0, maxSafeScale));
          }
          return { word: w, isActive, wordScale, baseWidth };
        });
        // Lay out words using unscaled baseWidth so active-word scale never shifts neighboring words
        const totalW =
          words.reduce((acc, item) => acc + item.baseWidth, 0) + Math.max(0, words.length - 1) * spaceWidth;
        return { words, totalW };
      });
      const maxLineW = lines.reduce((m, l) => Math.max(m, l.totalW), 0);
      return { spec, spaceWidth, lines, maxLineW };
    };

    const bgPadX = style.background ? style.background.paddingPx * scale : 0;
    let measured = measureStyled(fontSize);
    const overhang = hasBox || style.highlight.style === 'scale' ? fontSize * 0.18 : 0;
    const outline = outerWidth + (strokeColor ? strokeWidthAt(fontSize) / 2 : 0);
    const maxTextW = Math.max(48, availW - 2 * Math.max(bgPadX, overhang + outline));
    if (measured.maxLineW > maxTextW && measured.maxLineW > 0) {
      fontSize = Math.max(16, Math.floor(fontSize * (maxTextW / measured.maxLineW)));
      measured = measureStyled(fontSize);
    }

    const { spec: fontSpec, spaceWidth, lines: measuredLines, maxLineW } = measured;
    const lineHeight = fontSize * (hasBox ? Math.max(lineHeightFactor, 1.3) : lineHeightFactor);
    const blockHeight = measuredLines.length * lineHeight;
    const bgPadY = style.background ? style.background.paddingPx * scale * 0.6 : 0;
    const centerY = clampCenterY(blockHeight, Math.max(bgPadY, outline));
    const startY = centerY - ((measuredLines.length - 1) * lineHeight) / 2;

    if (style.background && maxLineW > 0) {
      const pad = style.background.paddingPx * scale;
      ctx.save();
      ctx.fillStyle = style.background.color;
      drawRoundedRect(
        ctx,
        width / 2 - maxLineW / 2 - pad,
        centerY - blockHeight / 2 - pad * 0.6,
        maxLineW + pad * 2,
        blockHeight + pad * 1.2,
        style.background.radiusPx * scale,
      );
      ctx.fill();
      ctx.restore();
    }

    const strokeWidth = strokeColor ? strokeWidthAt(fontSize) : 0;

    measuredLines.forEach((line, lineIdx) => {
      const y = startY + lineIdx * lineHeight;
      let cursorX = width / 2 - line.totalW / 2;

      for (let wi = 0; wi < line.words.length; wi++) {
        const item = line.words[wi]!;
        const wordCenterX = cursorX + item.baseWidth / 2;
        const isKeyword = !item.isActive && item.word.keyword;

        const showPill =
          (item.isActive && style.highlight.style === 'box') || (isKeyword && style.keyword.style === 'box');
        if (showPill) {
          const padX = fontSize * 0.18;
          const padY = fontSize * 0.12;
          const pillColor = item.isActive ? style.highlight.color : style.keyword.color;
          const radius = (style.highlight.radiusPx ?? 12) * scale;
          ctx.save();
          ctx.fillStyle = pillColor;
          drawRoundedRect(
            ctx,
            cursorX - padX,
            y - fontSize * 0.52 - padY,
            item.baseWidth + padX * 2,
            fontSize * 1.04 + padY * 2,
            radius,
          );
          ctx.fill();
          ctx.restore();
        }

        if (item.isActive && style.highlight.style === 'underline') {
          const ulH = Math.max(3, fontSize * 0.09);
          ctx.save();
          ctx.fillStyle = style.highlight.color;
          drawRoundedRect(ctx, cursorX, y + fontSize * 0.44, item.baseWidth, ulH, ulH / 2);
          ctx.fill();
          ctx.restore();
        }

        ctx.save();
        ctx.translate(wordCenterX, y);
        if (item.wordScale !== 1) {
          ctx.scale(item.wordScale, item.wordScale);
        }
        ctx.font = fontSpec;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        if (item.isActive && style.highlight.style === 'glow') {
          ctx.shadowColor = style.highlight.color;
          ctx.shadowBlur = 24 * scale;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 0;
        } else if (style.shadow && !showPill) {
          ctx.shadowColor = style.shadow.color;
          ctx.shadowBlur = style.shadow.blur * scale;
          ctx.shadowOffsetX = style.shadow.dx * scale;
          ctx.shadowOffsetY = style.shadow.dy * scale;
        }

        if (style.outerStroke && !showPill) {
          ctx.strokeStyle = style.outerStroke.color;
          ctx.lineWidth = strokeWidth + outerWidth * 2;
          ctx.strokeText(item.word.text, 0, 0);
          ctx.shadowColor = 'transparent';
        }
        if (strokeColor && !showPill) {
          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = strokeWidth;
          ctx.strokeText(item.word.text, 0, 0);
          ctx.shadowColor = 'transparent';
          ctx.shadowBlur = 0;
          ctx.shadowOffsetX = 0;
          ctx.shadowOffsetY = 0;
        }

        if (showPill) {
          const color = item.isActive ? style.highlight.color : style.keyword.color;
          ctx.fillStyle = contrastingText(color, style.highlight.textColor ?? '#111827');
        } else if (item.isActive) {
          ctx.fillStyle = style.highlight.textColor ?? style.highlight.color;
        } else if (isKeyword) {
          ctx.fillStyle = style.keyword.color;
        } else {
          ctx.fillStyle = textFill(ctx, style, item.baseWidth, fontSize);
        }
        ctx.fillText(item.word.text, 0, 0);
        ctx.restore();

        cursorX += item.baseWidth + spaceWidth;
      }
    });
  } else {
    ctx.font = makeFontSpec(fontSize);
    const maxPlainW = opts.lines.reduce((m, line) => Math.max(m, ctx.measureText(line).width), 0);
    if (maxPlainW > availW && maxPlainW > 0) {
      fontSize = Math.max(16, Math.floor(fontSize * (availW / maxPlainW)));
      ctx.font = makeFontSpec(fontSize);
    }
    const lineHeight = fontSize * lineHeightFactor;
    const centerY = clampCenterY(opts.lines.length * lineHeight, 0);
    ctx.textAlign = 'center';
    const startY = centerY - ((opts.lines.length - 1) * lineHeight) / 2;
    opts.lines.forEach((line, idx) => {
      const y = startY + idx * lineHeight;
      if (opts.strokeColor) {
        ctx.strokeStyle = opts.strokeColor;
        ctx.lineWidth = Math.max(2, fontSize * 0.08);
        ctx.strokeText(line, width / 2, y);
      }
      ctx.fillStyle = opts.color;
      ctx.fillText(line, width / 2, y);
    });
  }
  return true;
}

export function renderReelsPreview(
  canvas: HTMLCanvasElement,
  style: ReelsStyle,
  styledLines: readonly CardLine[],
  activeWordId: number | null,
  swatch = false,
): void {
  // Use a compact 1080-wide stage so type remains readable on narrow panels.
  const text = styledLines.map((line) => line.words.map((word) => word.text).join(' '));
  canvas.textContent = text.join(' ');
  renderCardToCanvas(
    canvas,
    {
      lines: text,
      styledLines,
      activeWordId,
      style: swatch ? { ...style, position: { yPercent: 50, safeArea: 'none' } } : style,
      fontFamily: style.font.family,
      fontSizePx: style.font.sizePx,
      color: style.fill,
      width: swatch ? 440 : 1080,
      height: swatch ? 156 : 600,
    },
    1,
  );
}

export function renderCaptionCardPngBytes(opts: RenderCaptionCardOptions): Uint8Array {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    if (renderCardToCanvas(canvas, opts) && typeof canvas.toDataURL === 'function') {
      const encoded = dataUrlToPngBytes(canvas.toDataURL('image/png'));
      if (encoded) return encoded;
    }
  }
  return FALLBACK_PNG_1X1;
}
