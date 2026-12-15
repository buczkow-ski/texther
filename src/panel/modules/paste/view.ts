// spec: FEATURES §10 (Paste Image tab DOM view)
import { createButton, createSegmented, createSlider, createToggle } from '../../components/controls';
import { type I18n } from '../../i18n/index';
import { type PasteController } from './controller';
import { type PasteFitMode } from './state';

export function renderPasteView(container: HTMLElement, ctrl: PasteController, i18n: I18n): void {
  const s = ctrl.getState();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-paste';

  const card = document.createElement('div');
  card.className = 'tx-card tx-col';

  card.appendChild(
    createSegmented<PasteFitMode>({
      value: s.fitMode,
      options: [
        { value: 'none', label: '100%' },
        { value: 'fit', label: i18n.t('paste.fit') },
        { value: 'fill', label: i18n.t('paste.fill') },
      ],
      onChange: (mode) => ctrl.dispatch({ type: 'setFitMode', mode }),
    }).el,
  );

  card.appendChild(
    createSlider({
      label: i18n.t('paste.duration'),
      min: 1,
      max: 30,
      value: s.durationSec,
      unit: 's',
      commitOnChange: true,
      onChange: (sec) => ctrl.dispatch({ type: 'setDurationSec', sec }),
    }).el,
  );

  card.appendChild(
    createToggle({
      label: i18n.t('paste.smartWin'),
      checked: s.smartPasteWin,
      disabled: s.busy,
      onChange: (value) => void ctrl.setSmartPasteWin(value).catch(() => {}),
    }).el,
  );

  card.appendChild(
    createButton({
      label: i18n.t('paste.run'),
      variant: 'primary',
      disabled: s.busy,
      loading: s.busy,
      onClick: () => void ctrl.pasteFromClipboard().catch(() => {}),
    }).el,
  );

  root.appendChild(card);
  container.appendChild(root);
}
