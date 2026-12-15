// spec: FEATURES §11 (Timer tab DOM view — distinct Today, Projects, Clients, Reports subtabs)
import { formatTimerCurrency, type CurrencyCode } from '../../../core/timer/currencies';
import { buildTimerReport, type DateRangePreset } from '../../../core/timer/reports';
import { createButton, createSegmented, createToggle } from '../../components/controls';
import { createSelect } from '../../components/overlays';
import { type I18n } from '../../i18n/index';
import { type TimerController } from './controller';
import { type TimerSubtab } from './state';

const COMMON_CURRENCIES: readonly CurrencyCode[] = ['USD', 'EUR', 'PLN', 'GBP', 'CAD', 'AUD', 'CHF', 'CZK'];

function formatDurationMinutes(minutes: number): string {
  const totalSec = Math.max(0, Math.round(minutes * 60));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

function formatEarningsSummary(
  earningsByCurrency: Partial<Record<CurrencyCode, number>>,
  streamerMode: boolean,
  locale: string,
): string {
  if (streamerMode) return '••••';
  const entries = Object.entries(earningsByCurrency) as [CurrencyCode, number][];
  if (entries.length === 0) return '—';
  const intlLoc = locale === 'pl' ? 'pl-PL' : 'en-US';
  return entries.map(([cur, amt]) => formatTimerCurrency(amt, cur, intlLoc)).join(' · ');
}

export function renderTimerView(container: HTMLElement, ctrl: TimerController, i18n: I18n): void {
  const s = ctrl.getState();
  const nowMs = ctrl.getNowMs();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-timer';

  root.appendChild(
    createSegmented<TimerSubtab>({
      value: s.subtab,
      accent: true,
      options: [
        { value: 'today', label: i18n.t('timer.today') },
        { value: 'projects', label: i18n.t('timer.projects') },
        { value: 'clients', label: i18n.t('timer.clients') },
        { value: 'reports', label: i18n.t('timer.reports') },
      ],
      onChange: (subtab) => ctrl.dispatch({ type: 'setSubtab', subtab }),
    }).el,
  );

  if (s.subtab === 'today') {
    const activeCard = document.createElement('div');
    activeCard.className = 'tx-card tx-col';

    const activeProj = s.activeProjectKey
      ? s.db.projects.find((p) => p.key === s.activeProjectKey)
      : undefined;
    const activeClient = activeProj?.clientId
      ? s.db.clients.find((c) => c.id === activeProj.clientId)
      : undefined;

    const topRow = document.createElement('div');
    topRow.className = 'tx-row tx-row--between';

    const statusCol = document.createElement('div');
    statusCol.className = 'tx-col tx-tool-timer__meta';
    const projTitle = document.createElement('div');
    projTitle.className = 'tx-label';
    projTitle.textContent =
      activeProj?.name ?? s.activeProjectKey ?? i18n.t('timer.noActiveProject');
    const subMeta = document.createElement('div');
    subMeta.className = 'tx-caption';
    const statusLabel = s.paused ? i18n.t('timer.paused') : i18n.t('timer.tracking');
    subMeta.textContent = activeClient
      ? `${statusLabel} · ${activeClient.name}`
      : `${i18n.t('timer.activeProject')} · ${statusLabel}`;
    statusCol.append(projTitle, subMeta);

    const pauseBtn = createButton({
      label: s.paused ? i18n.t('timer.resume') : i18n.t('timer.pause'),
      variant: s.paused ? 'primary' : 'secondary',
      onClick: () => ctrl.togglePause(),
    });
    topRow.append(statusCol, pauseBtn.el);
    activeCard.appendChild(topRow);

    const todayReport = buildTimerReport(s.db, { preset: 'today' }, { nowMs });
    const statsRow = document.createElement('div');
    statsRow.className = 'tx-row tx-row--between tx-tool-timer__stats';

    const timeStat = document.createElement('div');
    timeStat.className = 'tx-col';
    const timeLbl = document.createElement('span');
    timeLbl.className = 'tx-caption';
    timeLbl.textContent = i18n.t('timer.totalTime');
    const timeVal = document.createElement('strong');
    timeVal.className = 'tx-mono';
    timeVal.textContent = formatDurationMinutes(todayReport.totals.durationMin);
    timeStat.append(timeLbl, timeVal);

    const earnStat = document.createElement('div');
    earnStat.className = 'tx-col';
    const earnLbl = document.createElement('span');
    earnLbl.className = 'tx-caption';
    earnLbl.textContent = i18n.t('timer.earnings');
    const earnVal = document.createElement('strong');
    earnVal.className = 'tx-mono';
    earnVal.textContent = formatEarningsSummary(
      todayReport.totals.earningsByCurrency,
      s.streamerMode,
      i18n.locale,
    );
    earnStat.append(earnLbl, earnVal);

    statsRow.append(timeStat, earnStat);
    activeCard.appendChild(statsRow);

    activeCard.appendChild(
      createToggle({
        label: i18n.t('timer.streamerMode'),
        checked: s.streamerMode,
        onChange: (value) => ctrl.dispatch({ type: 'setStreamerMode', value }),
      }).el,
    );
    root.appendChild(activeCard);

    const listCard = document.createElement('div');
    listCard.className = 'tx-card tx-col';
    const sessHeader = document.createElement('div');
    sessHeader.className = 'tx-caption';
    sessHeader.textContent = i18n.t('timer.sessionsCount', { count: todayReport.rows.length });
    listCard.appendChild(sessHeader);

    if (todayReport.rows.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tx-caption';
      empty.textContent = i18n.t('timer.noSessions');
      listCard.appendChild(empty);
    } else {
      for (const r of todayReport.rows) {
        const row = document.createElement('div');
        row.className = 'tx-row tx-row--between tx-tool-timer__row';
        const left = document.createElement('span');
        left.className = 'tx-label';
        left.textContent = r.client ? `${r.project} (${r.client})` : r.project;
        const right = document.createElement('span');
        right.className = 'tx-mono tx-caption';
        right.textContent = `${formatDurationMinutes(r.durationMin)} · ${r.app}`;
        row.append(left, right);
        listCard.appendChild(row);
      }
    }
    root.appendChild(listCard);
  } else if (s.subtab === 'projects') {
    const allReport = buildTimerReport(s.db, {}, { groupBy: 'project', nowMs });
    const groupByKey = new Map(allReport.groups.map((g) => [g.key, g]));

    const header = document.createElement('div');
    header.className = 'tx-caption';
    header.textContent = i18n.t('timer.projectsCount', { count: s.db.projects.length });
    root.appendChild(header);

    if (s.db.projects.length === 0) {
      const card = document.createElement('div');
      card.className = 'tx-card tx-caption';
      card.textContent = i18n.t('timer.noProjects');
      root.appendChild(card);
    } else {
      for (const proj of s.db.projects) {
        const grp = groupByKey.get(proj.key);
        const card = document.createElement('div');
        card.className = 'tx-card tx-col tx-tool-timer__project-card';
        card.dataset['projectKey'] = proj.key;

        const top = document.createElement('div');
        top.className = 'tx-row tx-row--between';
        const nameEl = document.createElement('span');
        nameEl.className = 'tx-label';
        nameEl.textContent = proj.name;
        const durEl = document.createElement('span');
        durEl.className = 'tx-mono tx-caption';
        durEl.textContent = formatDurationMinutes(grp?.durationMin ?? 0);
        top.append(nameEl, durEl);
        card.appendChild(top);

        const controls = document.createElement('div');
        controls.className = 'tx-row tx-tool-timer__edit-row';

        const clientOptions = [
          { value: '', label: i18n.t('timer.noClient') },
          ...s.db.clients.map((c) => ({ value: c.id, label: c.name })),
        ];
        const clientSel = createSelect({
          options: clientOptions,
          value: proj.clientId ?? '',
          ariaLabel: i18n.t('timer.client'),
        });

        const rateInput = document.createElement('input');
        rateInput.type = 'number';
        rateInput.min = '0';
        rateInput.step = '1';
        rateInput.className = 'tx-input tx-tool-timer__rate-input';
        rateInput.placeholder = i18n.t('timer.rate');
        rateInput.setAttribute('aria-label', i18n.t('timer.rate'));
        rateInput.value = proj.rate ? String(proj.rate.amount) : '';

        const curSel = createSelect({
          options: COMMON_CURRENCIES.map((c) => ({ value: c, label: c })),
          value: proj.rate?.currency ?? s.db.settings.defaultCurrency,
          ariaLabel: i18n.t('timer.currency'),
        });

        const saveBtn = createButton({
          label: i18n.t('common.save'),
          variant: 'secondary',
          onClick: () => {
            const rawRate = rateInput.value.trim();
            const parsedRate = rawRate === '' ? null : Number(rawRate);
            const selectedClient = (clientSel.el as HTMLSelectElement).value || null;
            const selectedCur = (curSel.el as HTMLSelectElement).value as CurrencyCode;
            void ctrl
              .updateProjectMeta(proj.key, {
                clientId: selectedClient,
                rateAmount: parsedRate,
                currency: selectedCur,
              })
              .catch(() => {});
          },
        });

        controls.append(clientSel.el, rateInput, curSel.el, saveBtn.el);
        card.appendChild(controls);
        root.appendChild(card);
      }
    }
  } else if (s.subtab === 'clients') {
    const addCard = document.createElement('div');
    addCard.className = 'tx-card tx-col';

    const nameInp = document.createElement('input');
    nameInp.type = 'text';
    nameInp.className = 'tx-input';
    nameInp.placeholder = i18n.t('timer.clientName');
    nameInp.setAttribute('aria-label', i18n.t('timer.clientName'));

    const addRow = document.createElement('div');
    addRow.className = 'tx-row tx-tool-timer__edit-row';

    const rateInp = document.createElement('input');
    rateInp.type = 'number';
    rateInp.min = '0';
    rateInp.step = '1';
    rateInp.className = 'tx-input tx-tool-timer__rate-input';
    rateInp.placeholder = i18n.t('timer.rate');
    rateInp.setAttribute('aria-label', i18n.t('timer.rate'));

    const curSel = createSelect({
      options: COMMON_CURRENCIES.map((c) => ({ value: c, label: c })),
      value: s.db.settings.defaultCurrency,
      ariaLabel: i18n.t('timer.currency'),
    });

    const addBtn = createButton({
      label: i18n.t('timer.addClient'),
      variant: 'primary',
      onClick: () => {
        const rawRate = rateInp.value.trim();
        const parsedRate = rawRate === '' ? null : Number(rawRate);
        const cur = (curSel.el as HTMLSelectElement).value as CurrencyCode;
        void ctrl.addClient(nameInp.value, parsedRate, cur).catch(() => {});
      },
    });

    addRow.append(rateInp, curSel.el, addBtn.el);
    addCard.append(nameInp, addRow);
    root.appendChild(addCard);

    if (s.db.clients.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tx-card tx-caption';
      empty.textContent = i18n.t('timer.noClients');
      root.appendChild(empty);
    } else {
      const listCard = document.createElement('div');
      listCard.className = 'tx-card tx-col';
      for (const client of s.db.clients) {
        const row = document.createElement('div');
        row.className = 'tx-row tx-row--between tx-tool-timer__row';
        const info = document.createElement('div');
        info.className = 'tx-col';
        const nameEl = document.createElement('span');
        nameEl.className = 'tx-label';
        nameEl.textContent = client.name;
        const rateEl = document.createElement('span');
        rateEl.className = 'tx-caption tx-mono';
        if (client.defaultRate) {
          rateEl.textContent = s.streamerMode
            ? '••••'
            : `${formatTimerCurrency(
                client.defaultRate.amount,
                client.defaultRate.currency,
                i18n.locale === 'pl' ? 'pl-PL' : 'en-US',
              )} / ${client.defaultRate.per}`;
        } else {
          rateEl.textContent = '—';
        }
        info.append(nameEl, rateEl);

        const delBtn = createButton({
          icon: 'trash',
          variant: 'ghost',
          ariaLabel: i18n.t('common.delete'),
          onClick: () => {
            void ctrl.deleteClient(client.id).catch(() => {});
          },
        });
        row.append(info, delBtn.el);
        listCard.appendChild(row);
      }
      root.appendChild(listCard);
    }
  } else {
    // reports subtab
    const filterCard = document.createElement('div');
    filterCard.className = 'tx-card tx-col';

    filterCard.appendChild(
      createSelect({
        value: s.reportPreset,
        ariaLabel: i18n.t('timer.reports'),
        options: [
          { value: 'today', label: i18n.t('timer.rangeToday') },
          { value: 'this-week', label: i18n.t('timer.rangeThisWeek') },
          { value: 'this-month', label: i18n.t('timer.rangeThisMonth') },
          { value: 'all', label: i18n.t('timer.rangeAll') },
        ],
        onChange: (val) => ctrl.dispatch({ type: 'setReportPreset', preset: val as DateRangePreset }),
      }).el,
    );

    filterCard.appendChild(
      createToggle({
        label: i18n.t('timer.streamerMode'),
        checked: s.streamerMode,
        onChange: (value) => ctrl.dispatch({ type: 'setStreamerMode', value }),
      }).el,
    );

    const report = buildTimerReport(
      s.db,
      { preset: s.reportPreset },
      { groupBy: 'project', nowMs },
    );

    const summary = document.createElement('div');
    summary.className = 'tx-caption';
    const projCountStr = i18n.t('timer.projectsCount', { count: s.db.projects.length });
    const sessCountStr = i18n.t('timer.sessionsCount', { count: report.totals.sessionCount });
    const earnStr = formatEarningsSummary(
      report.totals.earningsByCurrency,
      s.streamerMode,
      i18n.locale,
    );
    summary.textContent = `${projCountStr} · ${sessCountStr} · ${formatDurationMinutes(report.totals.durationMin)} · ${earnStr}`;
    filterCard.appendChild(summary);

    const exportRow = document.createElement('div');
    exportRow.className = 'tx-row';
    exportRow.append(
      createButton({
        label: i18n.t('timer.csvStandard'),
        variant: 'secondary',
        onClick: () => {
          void ctrl.exportCsv('standard').catch(() => {});
        },
      }).el,
      createButton({
        label: i18n.t('timer.csvPolishExcel'),
        variant: 'primary',
        onClick: () => {
          void ctrl.exportCsv('excel-pl').catch(() => {});
        },
      }).el,
    );
    filterCard.appendChild(exportRow);
    root.appendChild(filterCard);

    if (report.groups.length > 0) {
      const breakdownCard = document.createElement('div');
      breakdownCard.className = 'tx-card tx-col';
      for (const grp of report.groups) {
        const row = document.createElement('div');
        row.className = 'tx-row tx-row--between tx-tool-timer__row';
        const left = document.createElement('span');
        left.className = 'tx-label';
        left.textContent = grp.label;
        const right = document.createElement('span');
        right.className = 'tx-mono tx-caption';
        const grpEarn = formatEarningsSummary(grp.earningsByCurrency, s.streamerMode, i18n.locale);
        right.textContent = `${formatDurationMinutes(grp.durationMin)} · ${grpEarn}`;
        row.append(left, right);
        breakdownCard.appendChild(row);
      }
      root.appendChild(breakdownCard);
    }
  }

  container.appendChild(root);
}
