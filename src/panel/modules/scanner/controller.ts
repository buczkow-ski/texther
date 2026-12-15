// spec: FEATURES §13 (Scanner controller: runs all 9 QA checks on SequenceSnapshot + jump + export report)
import { runScanner, type ScannerFinding, type ScannerSequenceSnapshot } from '../../../core/scanner/checks/index';
import { buildScannerReport, formatScannerReportMarkdown } from '../../../core/scanner/report';
import { type ToolContext } from '../types';
import {
  createInitialScannerState,
  reduceScannerState,
  type ScannerAction,
  type ScannerState,
} from './state';

export interface ScannerController {
  getState(): ScannerState;
  dispatch(action: ScannerAction): void;
  subscribe(fn: () => void): () => void;
  scan(): Promise<ScannerFinding[]>;
  jumpTo(finding: ScannerFinding): Promise<void>;
  exportReport(): Promise<string>;
}

export function createScannerController(ctx: ToolContext): ScannerController {
  let state = createInitialScannerState();
  let running = false;
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  const dispatch = (action: ScannerAction): void => {
    state = reduceScannerState(state, action);
    notify();
  };

  const scan = async (): Promise<ScannerFinding[]> => {
    if (running) return state.findings;
    running = true;
    dispatch({ type: 'setBusy', busy: true });
    try {
      return await ctx.busy.run(
        ctx.i18n.t('scanner.run'),
        async () => {
          const active = await ctx.host.call('sequence.active');
          if (!active) {
            ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
            return [];
          }
          const snap = await ctx.host.call('sequence.snapshot', {
            sequenceId: active.sequenceId,
            components: true,
            markers: true,
          });
          const findings = runScanner(snap as unknown as ScannerSequenceSnapshot);
          dispatch({ type: 'setFindings', findings });
          ctx.toast.info(
            ctx.i18n.t('scanner.title'),
            findings.length === 0
              ? ctx.i18n.t('scanner.clean')
              : ctx.i18n.t('scanner.findingsCount', { count: findings.length }),
          );
          return findings;
        },
        { owner: 'scanner' },
      );
    } finally {
      running = false;
      dispatch({ type: 'setBusy', busy: false });
    }
  };

  const jumpTo = async (finding: ScannerFinding): Promise<void> => {
    await ctx.host.call('sequence.playhead.set', { ticks: finding.startTicks });
  };

  const exportReport = async (): Promise<string> => {
    const active = await ctx.host.call('sequence.active');
    if (!active) return '';
    const snap = (await ctx.host.call('sequence.snapshot', {
      sequenceId: active.sequenceId,
    })) as unknown as ScannerSequenceSnapshot;
    const report = buildScannerReport(snap, state.findings, {
      scannedAt: new Date(ctx.clock.now()).toISOString(),
    });
    const md = formatScannerReportMarkdown(report, snap);
    const outPath = ctx.fs.join(ctx.paths.cacheDir, 'texther-scanner-report.md');
    await ctx.fs.mkdir(ctx.paths.cacheDir);
    await ctx.fs.writeText(outPath, md);
    ctx.toast.success(ctx.i18n.t('common.export'), outPath);
    return md;
  };

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    scan,
    jumpTo,
    exportReport,
  };
}
