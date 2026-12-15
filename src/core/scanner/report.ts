// spec: FEATURES §13.2 (Scanner report builder, dismissed filtering, Markdown & JSON export)
import { frameRateFromWire } from '../time/framerate';
import { ticksToTimecode } from '../time/timecode';
import type {
  ScannerCheckId,
  ScannerFinding,
  ScannerSequenceSnapshot,
  ScannerSeverity,
} from './checks/index';

export interface ScannerReport {
  format: 'texther.scanner-report';
  version: 1;
  sequenceId: string;
  sequenceName: string;
  scannedAt: string;
  counts: {
    total: number;
    dismissed: number;
    bySeverity: Record<ScannerSeverity, number>;
    byCheck: Partial<Record<ScannerCheckId, number>>;
  };
  findings: ScannerFinding[];
}

export interface BuildScannerReportOptions {
  scannedAt: string;
  dismissed?: ReadonlySet<string>;
}

export function buildScannerReport(
  snapshot: ScannerSequenceSnapshot,
  findings: readonly ScannerFinding[],
  opts: BuildScannerReportOptions,
): ScannerReport {
  const dismissed = opts.dismissed ?? new Set<string>();
  const active: ScannerFinding[] = [];
  let dismissedCount = 0;

  const bySeverity: Record<ScannerSeverity, number> = { error: 0, warning: 0, info: 0 };
  const byCheck: Partial<Record<ScannerCheckId, number>> = {};

  for (const f of findings) {
    if (dismissed.has(f.key)) {
      dismissedCount += 1;
      continue;
    }
    active.push(f);
    bySeverity[f.severity] += 1;
    byCheck[f.checkId] = (byCheck[f.checkId] ?? 0) + 1;
  }

  return {
    format: 'texther.scanner-report',
    version: 1,
    sequenceId: snapshot.sequence.sequenceId,
    sequenceName: snapshot.sequence.name,
    scannedAt: opts.scannedAt,
    counts: {
      total: active.length,
      dismissed: dismissedCount,
      bySeverity,
      byCheck,
    },
    findings: active,
  };
}

export function formatScannerReportJson(report: ScannerReport): string {
  return JSON.stringify(report, null, 2) + '\n';
}

export function formatScannerReportMarkdown(
  report: ScannerReport,
  snapshot: Pick<ScannerSequenceSnapshot, 'sequence'>,
): string {
  const rate = frameRateFromWire(snapshot.sequence.frameRate);
  const lines: string[] = [
    `# Texther QA Scan Report — ${report.sequenceName}`,
    '',
    `- Scanned at: ${report.scannedAt}`,
    `- Total findings: ${report.counts.total} (errors: ${report.counts.bySeverity.error}, warnings: ${report.counts.bySeverity.warning}, info: ${report.counts.bySeverity.info})`,
    '',
  ];

  if (report.findings.length === 0) {
    lines.push('No issues found.');
    return lines.join('\n') + '\n';
  }

  lines.push('| Severity | Check | Timecode | Location | Details |');
  lines.push('|---|---|---|---|---|');

  for (const f of report.findings) {
    const tc = ticksToTimecode(f.startTicks, rate);
    const loc = f.breadcrumb.join(' ▸ ');
    const details = f.message.replace(/\|/g, '\\|');
    lines.push(`| ${f.severity} | \`${f.checkId}\` | \`${tc}\` | ${loc} | ${details} |`);
  }

  return lines.join('\n') + '\n';
}
