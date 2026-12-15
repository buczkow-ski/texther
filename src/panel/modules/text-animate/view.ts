// spec: FEATURES §1, §3, §4, UI_DESIGN §6 (Text Animate tab DOM view)
import { ANIMATION_CATALOG, getAnimationById } from '../../../core/animation/catalog/index';
import { type AnimationCategory } from '../../../core/animation/recipe';
import { STANDARD_FRAME_RATES } from '../../../core/time/framerate';
import { REELS_STYLE_PRESETS, type SafeAreaPreset } from '../../../core/captions/data/reels-styles';
import { WHISPER_LANGUAGES } from '../../../core/transcript/data/whisper-languages';
import {
  createBadge,
  createButton,
  createSegmented,
  createSlider,
  createToggle,
} from '../../components/controls';
import { createNotice, createSelect } from '../../components/overlays';
import { type I18n } from '../../i18n/index';
import { isRecipeMogrtOnly, type TextAnimateController } from './controller';
import { buildPreviewCssTransform } from './preview-css';
import { renderReelsPreview } from './raster-renderer';
import {
  layoutReelsCards,
  selectedReelsStyle,
  type ReelsCustomizations,
  type TextAnimateSubtool,
} from './state';

function makeFieldRow(label: string, control: HTMLElement): HTMLElement {
  const row = document.createElement('div');
  row.className = 'tx-row tx-row--between';
  const lbl = document.createElement('span');
  lbl.className = 'tx-label';
  lbl.textContent = label;
  row.append(lbl, control);
  return row;
}

function buildStylePreview(ctrl: TextAnimateController, i18n: I18n) {
  const canvas = document.createElement('canvas');
  canvas.className = 'tx-reels-preview';
  canvas.setAttribute('role', 'img');
  const sample = i18n.t('reels.previewSample');
  const text =
    sample === 'reels.previewSample'
      ? i18n.locale === 'pl'
        ? 'Łap każdą chwilę'
        : 'Catch every moment'
      : sample;
  const fallback = {
    language: i18n.locale,
    words: text.split(' ').map((word, i) => ({ i, text: word, start: i * 0.4, end: (i + 1) * 0.4 })),
  };
  const refresh = (): void => {
    const state = ctrl.getState();
    const style = selectedReelsStyle(state);
    const frameRate = STANDARD_FRAME_RATES['30']!;
    const source = state.reelsPreviewSource;
    const card =
      (source && layoutReelsCards(state, source, frameRate)[0]) ??
      layoutReelsCards(state, fallback, frameRate)[0];
    const activeId =
      state.reelsHighlightMode === 'none' ? null : (card?.wordIds[1] ?? card?.wordIds[0] ?? null);
    renderReelsPreview(canvas, style, card?.lines ?? [], activeId);
    canvas.setAttribute('aria-label', `${style.name} — ${canvas.textContent}`);
  };
  refresh();
  return { canvas, refresh };
}

function buildGallery(ctrl: TextAnimateController, i18n: I18n): HTMLElement {
  const state = ctrl.getState();
  const gallery = document.createElement('div');
  gallery.className = 'tx-reels-gallery';
  gallery.setAttribute('role', 'group');
  gallery.setAttribute('aria-label', i18n.t('reels.style'));
  const sample = [
    {
      words: [
        { id: 0, text: 'Aa', keyword: false },
        { id: 1, text: 'Łą', keyword: false },
      ],
    },
  ];
  for (const style of REELS_STYLE_PRESETS) {
    if (state.reelsCategory !== 'all' && style.category !== state.reelsCategory) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'tx-reels-preset';
    button.dataset.styleId = style.id;
    button.setAttribute('aria-pressed', String(style.id === state.reelsStyleId));
    button.setAttribute('aria-label', style.name);
    button.title = style.name;
    const swatch = document.createElement('canvas');
    swatch.setAttribute('aria-hidden', 'true');
    renderReelsPreview(swatch, style, sample, 1, true);
    const name = document.createElement('span');
    name.textContent = style.name;
    button.append(swatch, name);
    button.addEventListener('click', () => ctrl.dispatch({ type: 'setReelsStyle', styleId: style.id }));
    gallery.appendChild(button);
  }
  return gallery;
}

function appendStyleControls(
  card: HTMLElement,
  ctrl: TextAnimateController,
  i18n: I18n,
  refresh: () => void,
): void {
  const state = ctrl.getState();
  const style = selectedReelsStyle(state);
  const update = (patch: ReelsCustomizations): void => {
    ctrl.setReelsOverridesInPlace({ ...ctrl.getState().reelsOverrides, ...patch });
    refresh();
  };
  card.append(
    createSlider({
      label: i18n.t('reels.fontSize'),
      min: 32,
      max: 120,
      unit: ' px',
      value: style.font.sizePx,
      commitOnChange: false,
      onChange: (fontSizePx) => update({ fontSizePx }),
    }).el,
    createSlider({
      label: i18n.t('reels.yPercent'),
      min: 15,
      max: 90,
      unit: '%',
      value: style.position.yPercent,
      commitOnChange: false,
      onChange: (yPercent) => update({ yPercent }),
    }).el,
  );

  for (const key of ['fillColor', 'highlightColor'] as const) {
    const label = i18n.t(key === 'fillColor' ? 'reels.fillColor' : 'reels.highlightColor');
    const controls = document.createElement('div');
    controls.className = 'tx-row';
    const input = document.createElement('input');
    input.type = 'color';
    input.className = 'tx-reels-color';
    input.value = key === 'fillColor' ? style.fill : style.highlight.color;
    input.setAttribute('aria-label', label);
    const apply = (): void => update({ [key]: input.value });
    input.addEventListener('input', apply);
    input.addEventListener('change', apply);
    const reset = createButton({
      label: i18n.t('common.reset'),
      variant: 'ghost',
      ariaLabel: `${i18n.t('common.reset')} — ${label}`,
      onClick: () => {
        const overrides = { ...ctrl.getState().reelsOverrides };
        delete overrides[key];
        ctrl.dispatch({ type: 'setReelsOverrides', overrides });
      },
    });
    controls.append(input, reset.el);
    card.appendChild(makeFieldRow(label, controls));
  }

  const entrances = ['none', 'pop-in', 'slide-up', 'fade-scale'] as const;
  card.appendChild(
    makeFieldRow(
      i18n.t('reels.entrance'),
      createSelect({
        ariaLabel: i18n.t('reels.entrance'),
        value: style.entranceAnimation ?? 'none',
        options: entrances.map((value) => ({ value, label: i18n.t(`reels.entrance.${value}`) })),
        onChange: (value) => {
          const entranceAnimation = entrances.find((option) => option === value);
          if (entranceAnimation) update({ entranceAnimation });
        },
      }).el,
    ),
  );
}

export function renderTextAnimateView(container: HTMLElement, ctrl: TextAnimateController, i18n: I18n): void {
  const s = ctrl.getState();
  const previous = container.querySelector<HTMLElement>('.tx-reels-gallery');
  const galleryScroll = previous?.dataset.category === s.reelsCategory ? previous.scrollTop : 0;
  const restoreFocus = previous?.contains(document.activeElement) ?? false;
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-text-animate';

  const subSeg = createSegmented<TextAnimateSubtool>({
    value: s.subtool,
    accent: true,
    options: [
      { value: 'reels', label: i18n.t('reels.title') },
      { value: 'animated', label: i18n.t('animated.title') },
      { value: 'manual', label: i18n.t('manual.title') },
    ],
    onChange: (subtool) => {
      ctrl.dispatch({ type: 'setSubtool', subtool });
      if (subtool === 'reels' || subtool === 'animated') {
        void ctrl.refreshTranscriptStatus().catch(() => {});
      }
    },
  });
  root.appendChild(subSeg.el);

  if (s.subtool === 'reels') {
    const trCard = document.createElement('div');
    trCard.className = 'tx-card tx-col';

    const statusRow = document.createElement('div');
    statusRow.className = 'tx-row tx-row--between';
    const hasTranscript = s.reelsWordCount !== null && s.reelsWordCount > 0;
    statusRow.appendChild(
      createBadge(
        hasTranscript
          ? i18n.t('reels.transcriptReady', { count: s.reelsWordCount ?? 0 })
          : i18n.t('reels.transcriptMissing'),
        hasTranscript ? (s.reelsTranscriptStale ? 'warn' : 'success') : 'neutral',
      ),
    );
    statusRow.appendChild(
      createButton({
        icon: 'waveform-text',
        label: i18n.t('transcribe.run'),
        variant: 'secondary',
        disabled: s.reelsBusy,
        onClick: () => void ctrl.transcribeActiveSequence().catch(() => {}),
      }).el,
    );
    trCard.appendChild(statusRow);

    if (s.reelsTranscriptStale) {
      trCard.appendChild(createNotice({ kind: 'warn', text: i18n.t('reels.transcriptStale') }).el);
    }

    trCard.appendChild(
      makeFieldRow(
        i18n.t('transcribe.language'),
        createSelect({
          ariaLabel: i18n.t('transcribe.language'),
          value: s.reelsLanguage,
          options: [
            { value: 'auto', label: i18n.t('transcribe.languageAuto') },
            ...WHISPER_LANGUAGES.map((l) => ({ value: l.code, label: `${l.nativeName} (${l.code})` })),
          ],
          onChange: (language) => {
            ctrl.dispatch({ type: 'setReelsLanguage', language });
            void ctrl.refreshTranscriptStatus().catch(() => {});
          },
        }).el,
      ),
    );
    root.appendChild(trCard);

    const card = document.createElement('div');
    card.className = 'tx-card tx-col';

    const preview = buildStylePreview(ctrl, i18n);
    const categories = ['all', 'viral', 'minimal', 'bold', 'cinematic', 'retro'] as const;
    const filters = createSelect({
      ariaLabel: i18n.t('reels.category'),
      value: s.reelsCategory,
      options: categories.map((value) => ({ value, label: i18n.t(`reels.category.${value}`) })),
      onChange: (value) => {
        const category = categories.find((option) => option === value);
        if (category) ctrl.dispatch({ type: 'setReelsCategory', category });
      },
    });
    const gallery = buildGallery(ctrl, i18n);
    gallery.dataset.category = s.reelsCategory;
    const reset = createButton({
      label: i18n.t('reels.resetPreset'),
      variant: 'ghost',
      onClick: () => ctrl.dispatch({ type: 'setReelsStyle', styleId: s.reelsStyleId }),
    });
    card.append(
      makeFieldRow(i18n.t('reels.style'), filters.el),
      gallery,
      makeFieldRow(selectedReelsStyle(s).name, reset.el),
      preview.canvas,
    );
    appendStyleControls(card, ctrl, i18n, preview.refresh);

    card.appendChild(
      createSlider({
        label: i18n.t('reels.wordsPerCard'),
        min: 1,
        max: 6,
        value: s.reelsWordsPerCard,
        commitOnChange: true,
        onChange: (value) => ctrl.dispatch({ type: 'setReelsWordsPerCard', value }),
      }).el,
    );

    card.appendChild(
      makeFieldRow(
        i18n.t('reels.highlightMode'),
        createSegmented<'active-word' | 'both' | 'none'>({
          value: s.reelsHighlightMode,
          options: [
            { value: 'active-word', label: i18n.t('reels.highlightActive') },
            { value: 'both', label: i18n.t('reels.highlightBoth') },
            { value: 'none', label: i18n.t('reels.highlightNone') },
          ],
          onChange: (mode) => ctrl.dispatch({ type: 'setReelsHighlightMode', mode }),
        }).el,
      ),
    );

    card.appendChild(
      makeFieldRow(
        i18n.t('reels.safeArea'),
        createSegmented<SafeAreaPreset>({
          value: s.reelsSafeArea,
          options: [
            { value: 'tiktok', label: 'TikTok' },
            { value: 'reels', label: 'Reels' },
            { value: 'shorts', label: 'Shorts' },
            { value: 'none', label: i18n.t('reels.safeAreaNone') },
          ],
          onChange: (area) => ctrl.dispatch({ type: 'setReelsSafeArea', area }),
        }).el,
      ),
    );

    const fontListId = 'tx-reels-font-list';
    const fontDataList = document.createElement('datalist');
    fontDataList.id = fontListId;
    for (const fam of s.availableFonts) {
      const opt = document.createElement('option');
      opt.value = fam;
      fontDataList.appendChild(opt);
    }

    const fontInput = document.createElement('input');
    fontInput.type = 'text';
    fontInput.className = 'tx-input';
    fontInput.value = s.reelsFont;
    fontInput.setAttribute('list', fontListId);
    fontInput.setAttribute('aria-label', i18n.t('reels.font'));

    const fontWarnSlot = document.createElement('div');
    const syncFontWarn = (hasPolish: boolean): void => {
      fontWarnSlot.innerHTML = '';
      if (!hasPolish) {
        fontWarnSlot.appendChild(createNotice({ kind: 'warn', text: i18n.t('reels.fontWarning') }).el);
      }
    };
    syncFontWarn(s.reelsFontHasPolishGlyphs);

    const handleFontUpdate = (): void => {
      const hasPolish = ctrl.setReelsFontInPlace(fontInput.value);
      preview.refresh();
      syncFontWarn(hasPolish);
    };
    // Update in place on input/change so blurring the font field to click Generate never wipes DOM
    fontInput.addEventListener('input', handleFontUpdate);
    fontInput.addEventListener('change', handleFontUpdate);

    card.appendChild(makeFieldRow(i18n.t('reels.font'), fontInput));
    card.appendChild(fontDataList);
    card.appendChild(fontWarnSlot);

    card.appendChild(
      createToggle({
        label: i18n.t('reels.uppercase'),
        checked: s.reelsUppercase,
        onChange: (value) => ctrl.dispatch({ type: 'setReelsUppercase', value }),
      }).el,
    );
    card.appendChild(
      createToggle({
        label: i18n.t('reels.removeFillers'),
        checked: s.reelsRemoveFillers,
        onChange: (value) => ctrl.dispatch({ type: 'setReelsRemoveFillers', value }),
      }).el,
    );
    card.appendChild(
      createToggle({
        label: i18n.t('reels.autoKeywords'),
        checked: s.reelsAutoKeywords,
        onChange: (value) => ctrl.dispatch({ type: 'setReelsAutoKeywords', value }),
      }).el,
    );

    const actions = document.createElement('div');
    actions.className = 'tx-col tx-tool-text-animate__actions';
    actions.appendChild(
      createButton({
        icon: 'captions',
        label: i18n.t('reels.generate'),
        variant: 'primary',
        disabled: s.reelsBusy,
        onClick: () => void ctrl.applyReelsCaptions().catch(() => {}),
      }).el,
    );
    if (s.reelsHasPreviousRun) {
      actions.appendChild(
        createButton({
          icon: 'captions',
          label: i18n.t('reels.regenerate'),
          variant: 'secondary',
          disabled: s.reelsBusy,
          onClick: () => void ctrl.applyReelsCaptions({ replacePrevious: true }).catch(() => {}),
        }).el,
      );
    }
    card.appendChild(actions);
    root.appendChild(card);
  } else if (s.subtool === 'animated') {
    const card = document.createElement('div');
    card.className = 'tx-card tx-col';
    card.appendChild(buildStylePreview(ctrl, i18n).canvas);
    card.appendChild(
      makeFieldRow(
        i18n.t('reels.style'),
        createSelect({
          ariaLabel: i18n.t('reels.style'),
          value: s.reelsStyleId,
          options: REELS_STYLE_PRESETS.map((st) => ({ value: st.id, label: st.name })),
          onChange: (styleId) => ctrl.dispatch({ type: 'setReelsStyle', styleId }),
        }).el,
      ),
    );
    card.appendChild(
      createSlider({
        label: i18n.t('animated.wordsPerPage'),
        min: 1,
        max: 8,
        value: s.animatedWordsPerPage,
        commitOnChange: true,
        onChange: (value) => ctrl.dispatch({ type: 'setAnimatedWordsPerPage', value }),
      }).el,
    );
    card.appendChild(
      createButton({
        icon: 'captions',
        label: i18n.t('reels.generate'),
        variant: 'primary',
        disabled: s.reelsBusy,
        onClick: () => void ctrl.applyReelsCaptions({ wordsPerCard: s.animatedWordsPerPage }).catch(() => {}),
      }).el,
    );
    root.appendChild(card);
  } else {
    const card = document.createElement('div');
    card.className = 'tx-card tx-col';

    card.appendChild(
      createSelect({
        ariaLabel: i18n.t('manual.category'),
        value: s.manualCategory,
        options: [
          { value: 'moves', label: i18n.t('manual.catMoves') },
          { value: 'effects', label: i18n.t('manual.catEffects') },
          { value: 'loops', label: i18n.t('manual.catLoops') },
          { value: 'letters', label: i18n.t('manual.catLetters') },
          { value: 'outline-glow', label: i18n.t('manual.catOutlineGlow') },
        ],
        onChange: (v) => ctrl.dispatch({ type: 'setManualCategory', category: v as AnimationCategory }),
      }).el,
    );

    const catRecipes = ANIMATION_CATALOG.filter((r) => r.category === s.manualCategory);
    const activeRecipe = getAnimationById(s.manualRecipeId) ?? catRecipes[0] ?? ANIMATION_CATALOG[0]!;
    const requiresMogrt = isRecipeMogrtOnly(activeRecipe);

    card.appendChild(
      createSelect({
        ariaLabel: i18n.t('manual.title'),
        value: activeRecipe.id,
        options: catRecipes.map((r) => ({
          value: r.id,
          label: isRecipeMogrtOnly(r) ? `${r.name} (MOGRT)` : r.name,
        })),
        onChange: (recipeId) => ctrl.dispatch({ type: 'setManualRecipe', recipeId }),
      }).el,
    );

    if (requiresMogrt) {
      card.appendChild(createNotice({ kind: 'info', text: i18n.t('manual.mogrtRequired') }).el);
    }

    // Live CSS preview box (uses preview-css.ts)
    const previewStage = document.createElement('div');
    previewStage.className = 'tx-manual-preview';
    const previewChip = document.createElement('div');
    previewChip.className = 'tx-manual-preview__chip';
    previewChip.textContent = activeRecipe.name;
    const midStyle = buildPreviewCssTransform(activeRecipe, 0.5);
    const endStyle = buildPreviewCssTransform(activeRecipe, 1);
    previewChip.style.transform = endStyle.transform;
    previewChip.style.opacity = String(endStyle.opacity);
    previewStage.addEventListener('mouseenter', () => {
      previewChip.style.transform = midStyle.transform;
      previewChip.style.opacity = String(midStyle.opacity);
    });
    previewStage.addEventListener('mouseleave', () => {
      previewChip.style.transform = endStyle.transform;
      previewChip.style.opacity = String(endStyle.opacity);
    });
    previewStage.appendChild(previewChip);
    card.appendChild(previewStage);

    card.appendChild(
      createSegmented<'in' | 'out' | 'inout' | 'loop'>({
        value: s.manualDirection,
        options: [
          { value: 'in', label: i18n.t('manual.in') },
          { value: 'out', label: i18n.t('manual.out') },
          { value: 'inout', label: i18n.t('manual.inOut') },
          { value: 'loop', label: i18n.t('manual.loop') },
        ],
        onChange: (direction) => ctrl.dispatch({ type: 'setManualDirection', direction }),
      }).el,
    );

    card.appendChild(
      createSlider({
        label: i18n.t('manual.frames'),
        min: 2,
        max: 60,
        value: s.manualFrames,
        unit: 'f',
        commitOnChange: true,
        onChange: (frames) => ctrl.dispatch({ type: 'setManualFrames', frames }),
      }).el,
    );

    card.appendChild(
      createSlider({
        label: i18n.t('manual.intensity'),
        min: 0.2,
        max: 2.5,
        step: 0.1,
        value: s.manualIntensity,
        unit: '×',
        commitOnChange: true,
        onChange: (intensity) => ctrl.dispatch({ type: 'setManualIntensity', intensity }),
      }).el,
    );

    const row = document.createElement('div');
    row.className = 'tx-row tx-tool-text-animate__manual-actions';
    row.append(
      createButton({
        label: i18n.t('common.apply'),
        variant: 'primary',
        onClick: () => void ctrl.applyManualAnimation(false).catch(() => {}),
      }).el,
      createButton({
        label: i18n.t('manual.random'),
        variant: 'secondary',
        onClick: () => void ctrl.applyManualAnimation(true).catch(() => {}),
      }).el,
      createButton({
        label: i18n.t('manual.clear'),
        variant: 'ghost',
        onClick: () => void ctrl.clearTextherAnimations().catch(() => {}),
      }).el,
    );
    card.appendChild(row);
    root.appendChild(card);
  }

  container.appendChild(root);
  const gallery = root.querySelector<HTMLElement>('.tx-reels-gallery');
  if (gallery) {
    gallery.scrollTop = galleryScroll;
    if (restoreFocus)
      gallery.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
}
