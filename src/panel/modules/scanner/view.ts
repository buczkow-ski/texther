// spec: FEATURES §13 (Scanner tab DOM view)
import { createButton } from '../../components/controls';
import { createEmptyState } from '../../components/overlays';
import { type I18n } from '../../i18n/index';
import { type ScannerController } from './controller';

export function renderScannerView(container: HTMLElement, ctrl: ScannerController, i18n: I18n): void {
  const s = ctrl.getState();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-scanner';

  const row = document.createElement('div');
  row.className = 'tx-row';
  row.append(
    createButton({
      label: i18n.t('scanner.run'),
      variant: 'primary',
      disabled: s.busy,
      loading: s.busy,
      onClick: () => void ctrl.scan().catch(() => {}),
    }).el,
    createButton({
      label: i18n.t('common.export'),
      variant: 'secondary',
      disabled: s.busy || s.findings.length === 0,
      onClick: () => void ctrl.exportReport().catch(() => {}),
    }).el,
  );
  root.appendChild(row);

  if (s.scanned && s.findings.length === 0) {
    root.appendChild(
      createEmptyState({
        icon: 'check',
        title: i18n.t('scanner.title'),
        body: i18n.t('scanner.clean'),
      }).el,
    );
  } else if (s.findings.length > 0) {
    const count = document.createElement('div');
    count.className = 'tx-caption';
    count.textContent = i18n.t('scanner.findingsCount', { count: s.findings.length });
    root.appendChild(count);

    const list = document.createElement('div');
    list.className = 'tx-col tx-tool-scanner__findings';
    for (const f of s.findings) {
      list.appendChild(
        createButton({
          label: `[${f.severity.toUpperCase()}] ${f.checkId}: ${f.message}`,
          variant: 'ghost',
          onClick: () => void ctrl.jumpTo(f).catch(() => {}),
        }).el,
      );
    }
    root.appendChild(list);
  }

  container.appendChild(root);
}
