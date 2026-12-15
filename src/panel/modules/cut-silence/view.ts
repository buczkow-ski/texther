// spec: FEATURES §8 (Cut Silence tab DOM view)
import { createWaveform } from '../../components/canvases';
import { createButton, createSlider, createToggle } from '../../components/controls';
import { type I18n } from '../../i18n/index';
import { type CutSilenceController } from './controller';

export function renderCutSilenceView(
  container: HTMLElement,
  ctrl: CutSilenceController,
  i18n: I18n,
): void {
  const s = ctrl.getState();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-cut-silence';

  const card = document.createElement('div');
  card.className = 'tx-card tx-col';

  card.appendChild(
    createSlider({
      label: i18n.t('silence.threshold'),
      min: -60,
      max: -6,
      value: s.thresholdDb,
      unit: ' dB',
      commitOnChange: true,
      onChange: (value) => ctrl.dispatch({ type: 'setThresholdDb', value }),
    }).el,
  );

  card.appendChild(
    createSlider({
      label: i18n.t('silence.minDuration'),
      min: 100,
      max: 3000,
      step: 50,
      value: s.minSilenceMs,
      unit: ' ms',
      commitOnChange: true,
      onChange: (value) => ctrl.dispatch({ type: 'setMinSilenceMs', value }),
    }).el,
  );

  card.appendChild(
    createToggle({
      label: i18n.t('silence.workOnCopy'),
      checked: s.workOnCopy,
      disabled: s.busy,
      onChange: (value) => ctrl.dispatch({ type: 'setWorkOnCopy', value }),
    }).el,
  );

  if (s.peaks.length > 0) {
    card.appendChild(
      createWaveform({
        durationSec: Math.max(1, s.durationSec || s.peaks.length * 0.01),
        envelopeDb: s.peaks.map((p) => p * 60 - 60),
        thresholdDb: s.thresholdDb,
        regions: s.cuts.map((c) => ({ startSec: c.start, endSec: c.end, kind: 'silence' as const })),
      }).el,
    );
    const summary = document.createElement('div');
    summary.className = 'tx-caption';
    summary.textContent = i18n.t('silence.cutSummary', {
      count: s.cuts.length,
      duration: `${s.removedSec.toFixed(1)}s`,
    });
    card.appendChild(summary);
  }

  const row = document.createElement('div');
  row.className = 'tx-row';
  row.append(
    createButton({
      label: i18n.t('silence.analyze'),
      variant: 'secondary',
      disabled: s.busy,
      loading: s.busy,
      onClick: () => void ctrl.analyze().catch(() => {}),
    }).el,
    createButton({
      label: i18n.t('silence.apply'),
      variant: 'primary',
      disabled: s.busy || s.cuts.length === 0,
      onClick: () => void ctrl.apply().catch(() => {}),
    }).el,
  );
  card.appendChild(row);

  root.appendChild(card);
  container.appendChild(root);
}
