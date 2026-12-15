// spec: FEATURES §9 (Auto Censor tab DOM view)
import { CENSOR_LANGUAGES } from '../../../core/censor/data/languages';
import { createButton, createSegmented } from '../../components/controls';
import { createSelect } from '../../components/overlays';
import { type I18n } from '../../i18n/index';
import { type CensorController } from './controller';

function formatHitTime(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

export function renderCensorView(container: HTMLElement, ctrl: CensorController, i18n: I18n): void {
  const s = ctrl.getState();
  const enabledCount = s.hits.filter((_, idx) => !s.disabledHitIndices.includes(idx)).length;
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-censor';

  const card = document.createElement('div');
  card.className = 'tx-card tx-col';

  card.appendChild(
    createSelect({
      ariaLabel: i18n.t('transcribe.language'),
      value: s.language,
      options: CENSOR_LANGUAGES.map((l) => ({ value: l.code, label: `${l.name} (${l.code})` })),
      onChange: (language) => ctrl.dispatch({ type: 'setLanguage', language }),
    }).el,
  );

  card.appendChild(
    createSegmented<'volume' | 'cut'>({
      value: s.method,
      options: [
        { value: 'volume', label: i18n.t('censor.methodVolume') },
        { value: 'cut', label: i18n.t('censor.methodCut') },
      ],
      onChange: (method) => ctrl.dispatch({ type: 'setMethod', method }),
    }).el,
  );

  card.appendChild(
    createSegmented<'beep' | 'silence'>({
      value: s.sound,
      options: [
        { value: 'beep', label: i18n.t('censor.soundBeep') },
        { value: 'silence', label: i18n.t('censor.soundSilence') },
      ],
      onChange: (sound) => ctrl.dispatch({ type: 'setSound', sound }),
    }).el,
  );

  const count = document.createElement('div');
  count.className = 'tx-caption';
  count.textContent = i18n.t('censor.hitsCount', { count: enabledCount });
  card.appendChild(count);

  if (s.hits.length > 0) {
    const list = document.createElement('div');
    list.className = 'tx-tool-censor__hits';
    s.hits.forEach((hit, index) => {
      const included = !s.disabledHitIndices.includes(index);
      const item = document.createElement('label');
      item.className = 'tx-tool-censor__hit';
      if (!included) item.dataset['disabled'] = 'true';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = included;
      cb.disabled = s.busy;
      cb.addEventListener('change', () => {
        ctrl.dispatch({ type: 'toggleHit', index });
      });

      const ts = document.createElement('span');
      ts.className = 'tx-mono tx-tool-censor__hit-time';
      ts.textContent = formatHitTime(hit.start);

      const term = document.createElement('span');
      term.className = 'tx-tool-censor__hit-term';
      term.textContent = hit.term;

      item.append(cb, ts, term);
      list.appendChild(item);
    });
    card.appendChild(list);
  }

  const row = document.createElement('div');
  row.className = 'tx-row';
  row.append(
    createButton({
      label: i18n.t('censor.scan'),
      variant: 'secondary',
      disabled: s.busy,
      loading: s.busy,
      onClick: () => void ctrl.scan().catch(() => {}),
    }).el,
    createButton({
      label: i18n.t('censor.apply'),
      variant: 'primary',
      disabled: s.busy || enabledCount === 0,
      onClick: () => void ctrl.apply().catch(() => {}),
    }).el,
  );
  card.appendChild(row);

  root.appendChild(card);
  container.appendChild(root);
}
