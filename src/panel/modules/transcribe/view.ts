// spec: FEATURES §2, §2.9, LOCALIZATION §3 (Transcribe & Caption Editor DOM view)
import { type CaptionSetSegment } from '../../../core/captionset/model';
import { WHISPER_LANGUAGES } from '../../../core/transcript/data/whisper-languages';
import { createButton, createSegmented } from '../../components/controls';
import { createNotice, createSelect } from '../../components/overlays';
import { createVirtualList } from '../../components/virtual-list';
import { type I18n } from '../../i18n/index';
import { type TranscribeController } from './controller';
import { type CaptionRenderFormat } from './state';

const activeVirtualCleanups = new WeakMap<HTMLElement, () => void>();

export function cleanupTranscribeView(container: HTMLElement): void {
  const cleanup = activeVirtualCleanups.get(container);
  if (cleanup) {
    cleanup();
    activeVirtualCleanups.delete(container);
  }
}

export function renderTranscribeView(
  container: HTMLElement,
  ctrl: TranscribeController,
  i18n: I18n,
): void {
  cleanupTranscribeView(container);
  const s = ctrl.getState();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-transcribe';

  const card = document.createElement('div');
  card.className = 'tx-card tx-col';

  card.appendChild(
    createSegmented<'fast' | 'precise'>({
      value: s.model,
      options: [
        { value: 'fast', label: i18n.t('transcribe.modelFast') },
        { value: 'precise', label: i18n.t('transcribe.modelPrecise') },
      ],
      onChange: (model) => ctrl.dispatch({ type: 'setModel', model }),
    }).el,
  );

  card.appendChild(
    createSelect({
      ariaLabel: i18n.t('transcribe.language'),
      value: s.language,
      options: [
        { value: 'auto', label: i18n.t('transcribe.languageAuto') },
        ...WHISPER_LANGUAGES.map((l) => ({ value: l.code, label: `${l.nativeName} (${l.code})` })),
      ],
      onChange: (language) => ctrl.dispatch({ type: 'setLanguage', language }),
    }).el,
  );

  if (s.language === 'pl' || i18n.locale === 'pl') {
    card.appendChild(createNotice({ kind: 'info', text: i18n.t('transcribe.polishHint') }).el);
  }

  card.appendChild(
    createSegmented<'whole' | 'inout'>({
      value: s.rangeMode,
      options: [
        { value: 'whole', label: i18n.t('transcribe.rangeWhole') },
        { value: 'inout', label: i18n.t('transcribe.rangeInOut') },
      ],
      onChange: (rangeMode) => ctrl.dispatch({ type: 'setRangeMode', rangeMode }),
    }).el,
  );

  const glossaryInput = document.createElement('input');
  glossaryInput.type = 'text';
  glossaryInput.className = 'tx-input';
  glossaryInput.placeholder = i18n.t('transcribe.glossary');
  glossaryInput.value = s.glossary;
  // Update silently in-place so blurring to click Transcribe never wipes DOM and eats the click
  const syncGlossary = (): void => ctrl.setGlossaryInPlace(glossaryInput.value);
  glossaryInput.addEventListener('input', syncGlossary);
  glossaryInput.addEventListener('change', syncGlossary);
  card.appendChild(glossaryInput);

  card.appendChild(
    createButton({
      label: i18n.t('transcribe.run'),
      variant: 'primary',
      disabled: s.busy,
      onClick: () => void ctrl.runTranscribe().catch(() => {}),
    }).el,
  );
  root.appendChild(card);

  // Caption Editor for shared Caption Sets
  const editorCard = document.createElement('div');
  editorCard.className = 'tx-card tx-col';

  const headerRow = document.createElement('div');
  headerRow.className = 'tx-row tx-row--between';
  const title = document.createElement('span');
  title.className = 'tx-section';
  title.textContent = i18n.t('captions.editorTitle');
  headerRow.appendChild(title);

  if (s.captionSets.length > 0) {
    headerRow.appendChild(
      createSelect({
        ariaLabel: i18n.t('captions.editorTitle'),
        value: s.activeSetId ?? s.captionSets[0]!.id,
        options: s.captionSets.map((cs) => ({ value: cs.id, label: `${cs.name} (r${cs.revision})` })),
        onChange: (id) => ctrl.dispatch({ type: 'selectSet', id }),
      }).el,
    );
  }
  editorCard.appendChild(headerRow);

  if (s.externalUpdateBanner) {
    const banner = createNotice({
      kind: 'warn',
      text: s.externalUpdateBanner.byClient
        ? `${i18n.t('captions.conflictBanner')} (${i18n.t('captions.editedByAgent', { client: s.externalUpdateBanner.byClient })})`
        : i18n.t('captions.conflictBanner'),
      actionLabel: i18n.t('captions.reload'),
      onAction: () => {
        ctrl.dispatch({ type: 'clearDrafts' });
        void ctrl.refreshSets().catch(() => {});
      },
    });
    editorCard.appendChild(banner.el);
  }

  const activeSet = s.captionSets.find((cs) => cs.id === s.activeSetId);
  if (activeSet) {
    const vList = createVirtualList<CaptionSetSegment>({
      items: activeSet.segments,
      rowHeight: 68,
      height: Math.min(280, Math.max(84, activeSet.segments.length * 68)),
      renderRow: (seg) => {
        const row = document.createElement('div');
        row.className = 'tx-row tx-tool-transcribe__row';
        const tc = document.createElement('span');
        tc.className = 'tx-mono tx-caption tx-tool-transcribe__tc';
        tc.textContent = `${seg.start.toFixed(1)}s`;
        const textarea = document.createElement('textarea');
        textarea.rows = 2;
        textarea.className = 'tx-input tx-tool-transcribe__textarea';
        textarea.value = ctrl.getState().draftEdits[seg.id] ?? seg.text;
        textarea.setAttribute('data-segment-id', seg.id);
        // Save draft edits silently in-place so blur-clicking Render never wipes DOM
        const syncDraft = (): void => ctrl.setDraftEditInPlace(seg.id, textarea.value);
        textarea.addEventListener('input', syncDraft);
        textarea.addEventListener('change', syncDraft);
        row.append(tc, textarea);
        return row;
      },
    });
    vList.el.classList.add('tx-tool-transcribe__segments');
    activeVirtualCleanups.set(container, () => vList.destroy());
    editorCard.appendChild(vList.el);

    if (s.canCreateCaptionTrack) {
      editorCard.appendChild(
        createSegmented<CaptionRenderFormat>({
          value: s.renderFormat,
          options: [
            { value: 'raster', label: i18n.t('captions.formatRaster') },
            { value: 'srt', label: i18n.t('captions.formatSrt') },
          ],
          onChange: (renderFormat) => ctrl.dispatch({ type: 'setRenderFormat', renderFormat }),
        }).el,
      );
    }

    editorCard.appendChild(
      createButton({
        label: i18n.t('captions.renderTimeline'),
        variant: 'primary',
        disabled: s.busy,
        onClick: () => void ctrl.saveDraftsAndRender().catch(() => {}),
      }).el,
    );
  }

  root.appendChild(editorCard);
  container.appendChild(root);
}
