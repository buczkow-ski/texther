// spec: FEATURES §1, §3, §4 (Text Animate tab state: Reels Captions 5-step wizard, Animated Captions, Manual Animations)
import { ANIMATION_CATALOG } from '../../../core/animation/catalog/index';
import { type AnimationCategory } from '../../../core/animation/recipe';
import {
  applyReelsStyleOverrides,
  getReelsStylePreset,
  POLISH_CAPABLE_FONT_FALLBACKS,
  REELS_STYLE_PRESETS,
  type ReelsStyle,
  type ReelsStyleOverrides,
} from '../../../core/captions/data/reels-styles';
import { isAutoFiller } from '../../../core/captions/data/fillers';
import { pickKeywords } from '../../../core/captions/keywords';
import { buildCards, type Card } from '../../../core/captions/reels-layout';
import { type FrameRate } from '../../../core/time/framerate';
import { type TranscriptJson } from '../../../core/transcript/schema';

export type ReelsCustomizations = Omit<ReelsStyleOverrides, 'uppercase' | 'fontFamily'>;
type CaptionSource = Pick<TranscriptJson, 'language'> & {
  words: readonly Pick<TranscriptJson['words'][number], 'i' | 'text' | 'start' | 'end'>[];
};

export type TextAnimateSubtool = 'reels' | 'animated' | 'manual';

export interface TextAnimateState {
  subtool: TextAnimateSubtool;
  // Reels Captions (word-by-word TikTok / Reels captions)
  reelsStep: number;
  reelsStyleId: string;
  reelsCategory: NonNullable<ReelsStyle['category']> | 'all';
  reelsOverrides: ReelsCustomizations;
  reelsPreviewSource: CaptionSource | null;
  reelsFont: string;
  reelsLanguage: string;
  reelsWordsPerCard: number;
  reelsHighlightMode: 'active-word' | 'both' | 'none';
  reelsUppercase: boolean;
  reelsRemoveFillers: boolean;
  reelsAutoKeywords: boolean;
  reelsSafeArea: 'tiktok' | 'reels' | 'shorts' | 'none';
  reelsFontHasPolishGlyphs: boolean;
  reelsWordCount: number | null;
  reelsTranscriptStale: boolean;
  reelsHasPreviousRun: boolean;
  reelsBusy: boolean;
  availableFonts: string[];
  // Animated Captions
  animatedWordsPerPage: number;
  animatedPresetId: string;
  // Manual Animations
  manualCategory: AnimationCategory;
  manualRecipeId: string;
  manualDirection: 'in' | 'out' | 'inout' | 'loop';
  manualFrames: number;
  manualIntensity: number;
}

export type TextAnimateAction =
  | { type: 'setSubtool'; subtool: TextAnimateSubtool }
  | { type: 'setReelsStep'; step: number }
  | { type: 'setReelsStyle'; styleId: string; font?: string; hasPolish?: boolean }
  | { type: 'setReelsOverrides'; overrides: ReelsCustomizations }
  | { type: 'setReelsCategory'; category: TextAnimateState['reelsCategory'] }
  | { type: 'setReelsFont'; font: string; hasPolish: boolean }
  | { type: 'setReelsLanguage'; language: string }
  | { type: 'setReelsWordsPerCard'; value: number }
  | { type: 'setReelsHighlightMode'; mode: 'active-word' | 'both' | 'none' }
  | { type: 'setReelsUppercase'; value: boolean }
  | { type: 'setReelsRemoveFillers'; value: boolean }
  | { type: 'setReelsAutoKeywords'; value: boolean }
  | { type: 'setReelsSafeArea'; area: 'tiktok' | 'reels' | 'shorts' | 'none' }
  | { type: 'setReelsWordCount'; count: number | null }
  | {
      type: 'setReelsTranscriptStatus';
      count: number | null;
      stale: boolean;
      hasPreviousRun: boolean;
      source?: CaptionSource;
    }
  | { type: 'setReelsBusy'; busy: boolean }
  | { type: 'setAvailableFonts'; fonts: string[] }
  | { type: 'setAnimatedWordsPerPage'; value: number }
  | { type: 'setManualCategory'; category: AnimationCategory }
  | { type: 'setManualRecipe'; recipeId: string }
  | { type: 'setManualDirection'; direction: 'in' | 'out' | 'inout' | 'loop' }
  | { type: 'setManualFrames'; frames: number }
  | { type: 'setManualIntensity'; intensity: number };

const DEFAULT_FONT_SUGGESTIONS: string[] = Array.from(
  new Set([...POLISH_CAPABLE_FONT_FALLBACKS, ...REELS_STYLE_PRESETS.map((s) => s.font.family)]),
).sort((a, b) => a.localeCompare(b));

export function createInitialTextAnimateState(): TextAnimateState {
  const firstStyle = REELS_STYLE_PRESETS[0];
  return {
    subtool: 'reels',
    reelsStep: 0,
    reelsStyleId: firstStyle?.id ?? 'bold-pop',
    reelsCategory: 'all',
    reelsOverrides: {},
    reelsPreviewSource: null,
    reelsFont: firstStyle?.font.family ?? 'Montserrat',
    reelsLanguage: 'auto',
    reelsWordsPerCard: 3,
    reelsHighlightMode: 'active-word',
    reelsUppercase: false,
    reelsRemoveFillers: true,
    reelsAutoKeywords: true,
    reelsSafeArea: firstStyle?.position.safeArea ?? 'reels',
    reelsFontHasPolishGlyphs: true,
    reelsWordCount: null,
    reelsTranscriptStale: false,
    reelsHasPreviousRun: false,
    reelsBusy: false,
    availableFonts: [...DEFAULT_FONT_SUGGESTIONS],
    animatedWordsPerPage: 1,
    animatedPresetId: 'bold-pop',
    manualCategory: 'moves',
    manualRecipeId: ANIMATION_CATALOG[0]?.id ?? 'move.slide-up',
    manualDirection: 'in',
    manualFrames: 12,
    manualIntensity: 1,
  };
}

export function reduceTextAnimateState(state: TextAnimateState, action: TextAnimateAction): TextAnimateState {
  switch (action.type) {
    case 'setSubtool':
      return { ...state, subtool: action.subtool };
    case 'setReelsStep':
      return { ...state, reelsStep: Math.max(0, Math.min(4, action.step)) };
    case 'setReelsStyle': {
      const preset = getReelsStylePreset(action.styleId);
      const nextFont = action.font ?? preset?.font.family ?? state.reelsFont;
      const nextHasPolish = action.hasPolish ?? state.reelsFontHasPolishGlyphs;
      return {
        ...state,
        reelsStyleId: action.styleId,
        reelsOverrides: {},
        reelsUppercase: preset?.uppercase ?? false,
        reelsSafeArea: preset?.position.safeArea ?? state.reelsSafeArea,
        reelsFont: nextFont,
        reelsFontHasPolishGlyphs: nextHasPolish,
      };
    }
    case 'setReelsOverrides':
      return { ...state, reelsOverrides: action.overrides };
    case 'setReelsCategory':
      return { ...state, reelsCategory: action.category };
    case 'setReelsFont':
      return { ...state, reelsFont: action.font, reelsFontHasPolishGlyphs: action.hasPolish };
    case 'setReelsLanguage':
      return { ...state, reelsLanguage: action.language };
    case 'setReelsWordsPerCard':
      return { ...state, reelsWordsPerCard: Math.max(1, Math.min(6, action.value)) };
    case 'setReelsHighlightMode':
      return { ...state, reelsHighlightMode: action.mode };
    case 'setReelsUppercase':
      return { ...state, reelsUppercase: action.value };
    case 'setReelsRemoveFillers':
      return { ...state, reelsRemoveFillers: action.value };
    case 'setReelsAutoKeywords':
      return { ...state, reelsAutoKeywords: action.value };
    case 'setReelsSafeArea':
      return { ...state, reelsSafeArea: action.area };
    case 'setReelsWordCount':
      return { ...state, reelsWordCount: action.count };
    case 'setReelsTranscriptStatus':
      return {
        ...state,
        reelsWordCount: action.count,
        reelsPreviewSource: action.source
          ? { language: action.source.language, words: action.source.words.slice(0, 24) }
          : null,
        reelsTranscriptStale: action.stale,
        reelsHasPreviousRun: action.hasPreviousRun,
      };
    case 'setReelsBusy':
      return { ...state, reelsBusy: action.busy };
    case 'setAvailableFonts': {
      const merged = Array.from(
        new Set([...DEFAULT_FONT_SUGGESTIONS, ...action.fonts.map((f) => f.trim()).filter(Boolean)]),
      ).sort((a, b) => a.localeCompare(b));
      return { ...state, availableFonts: merged };
    }
    case 'setAnimatedWordsPerPage':
      return { ...state, animatedWordsPerPage: Math.max(1, Math.min(8, action.value)) };
    case 'setManualCategory': {
      const firstInCat = ANIMATION_CATALOG.find((r) => r.category === action.category);
      return {
        ...state,
        manualCategory: action.category,
        manualRecipeId: firstInCat?.id ?? state.manualRecipeId,
      };
    }
    case 'setManualRecipe':
      return { ...state, manualRecipeId: action.recipeId };
    case 'setManualDirection':
      return { ...state, manualDirection: action.direction };
    case 'setManualFrames':
      return { ...state, manualFrames: Math.max(2, Math.min(120, action.frames)) };
    case 'setManualIntensity':
      return { ...state, manualIntensity: Math.max(0.2, Math.min(3, action.intensity)) };
  }
}

export function selectedReelsStyle(state: TextAnimateState): ReelsStyle {
  const preset = getReelsStylePreset(state.reelsStyleId) ?? REELS_STYLE_PRESETS[0]!;
  const style = applyReelsStyleOverrides(preset, {
    ...state.reelsOverrides,
    fontFamily: state.reelsFont,
    uppercase: state.reelsUppercase,
  });
  style.position.safeArea = state.reelsSafeArea;
  return style;
}

/** Preview and generation use the same grouping, case and keyword rules. */
export function layoutReelsCards(
  state: TextAnimateState,
  source: CaptionSource,
  frameRate: FrameRate,
  wordsPerCard = state.subtool === 'animated' ? state.animatedWordsPerPage : state.reelsWordsPerCard,
): Card[] {
  const { language, words } = source;
  const cards = buildCards(
    words.map((w) => ({
      id: w.i,
      text: w.text,
      start: w.start,
      end: w.end,
      hidden: state.reelsRemoveFillers && isAutoFiller(w.text, language),
      keyword: false,
    })),
    {
      language,
      maxWordsPerCard: Math.max(1, wordsPerCard),
      maxCharsPerLine: wordsPerCard <= 1 ? 24 : 18,
      maxLines: wordsPerCard <= 1 ? 1 : 2,
      uppercase: state.reelsUppercase,
      highlightMode: state.reelsHighlightMode,
    },
    frameRate,
  );
  if (state.reelsAutoKeywords && state.reelsHighlightMode === 'both') {
    for (const card of cards) {
      const flat = card.lines.flatMap((line) => line.words);
      const keywords = pickKeywords(flat, { language, maxKeywords: 1 });
      for (const word of flat) word.keyword = keywords.has(word.id);
    }
  }
  return cards;
}
