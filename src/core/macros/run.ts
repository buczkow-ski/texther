// spec: FEATURES §7.6 (Macro runner with onError stop|continue, AbortSignal, nested depth guard)
import type { CommandContext, CommandRegistry, CommandResult } from '../search/registry';
import { runCommand } from '../search/registry';
import { MAX_MACRO_DEPTH, type MacroStep, type TxMacro } from './schema';

export type MacroStepStatus = 'running' | 'ok' | 'error' | 'skipped';

export interface MacroStepReport {
  stepIndex: number;
  stepId: string;
  type: MacroStep['type'];
  status: Exclude<MacroStepStatus, 'running'>;
  error?: string;
}

export interface MacroRunReport {
  macroId: string;
  ok: boolean;
  cancelled: boolean;
  completedSteps: number;
  failedSteps: number;
  skippedSteps: number;
  steps: MacroStepReport[];
}

export type MacroStepExecutor = (
  step: MacroStep,
  ctx: CommandContext,
) => Promise<CommandResult>;

export interface RunMacroHooks {
  onStep(index: number, status: MacroStepStatus, err?: string): void;
  signal: AbortSignal;
  registry?: CommandRegistry;
  macros?: ReadonlyMap<string, TxMacro>;
  executeStep?: MacroStepExecutor;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  maxDepth?: number;
}

function defaultSleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function runMacroInternal(
  macro: TxMacro,
  ctx: CommandContext,
  hooks: RunMacroHooks,
  depth: number,
  ancestors: ReadonlySet<string>,
): Promise<MacroRunReport> {
  const maxDepth = hooks.maxDepth ?? MAX_MACRO_DEPTH;
  const sleep = hooks.sleep ?? defaultSleep;
  const stepReports: MacroStepReport[] = [];
  let completedSteps = 0;
  let failedSteps = 0;
  let skippedSteps = 0;
  let cancelled = false;
  let stoppedEarly = false;

  const nextAncestors = new Set(ancestors);
  nextAncestors.add(macro.id);

  for (let i = 0; i < macro.steps.length; i++) {
    const step = macro.steps[i]!;

    if (hooks.signal.aborted) {
      cancelled = true;
      break;
    }

    if (!step.enabled) {
      skippedSteps += 1;
      hooks.onStep(i, 'skipped');
      stepReports.push({ stepIndex: i, stepId: step.id, type: step.type, status: 'skipped' });
      continue;
    }

    hooks.onStep(i, 'running');

    let stepOk = false;
    let stepErr: string | undefined;

    try {
      if (step.type === 'delay') {
        await sleep(step.ms, hooks.signal);
        stepOk = true;
      } else if (step.type === 'macro') {
        if (nextAncestors.has(step.macroId)) {
          stepErr = `Cycle detected calling macro "${step.macroId}"`;
        } else if (depth + 1 > maxDepth) {
          stepErr = `Nested macro depth exceeds maximum of ${maxDepth}`;
        } else {
          const child = hooks.macros?.get(step.macroId);
          if (!child) {
            stepErr = `Nested macro "${step.macroId}" not found`;
          } else {
            const childReport = await runMacroInternal(
              child,
              ctx,
              {
                ...hooks,
                // Nested step callbacks don't overwrite top-level indices
                onStep: () => undefined,
              },
              depth + 1,
              nextAncestors,
            );
            if (childReport.cancelled) {
              cancelled = true;
              break;
            }
            stepOk = childReport.ok;
            if (!stepOk) {
              stepErr = `Nested macro "${child.name}" failed (${childReport.failedSteps} failed step(s))`;
            }
          }
        }
      } else if (step.type === 'command' && hooks.registry && !hooks.executeStep) {
        const r = await runCommand(hooks.registry, step.commandId, step.args, {
          ...ctx,
          source: 'macro',
          signal: hooks.signal,
        });
        if (r.ok) {
          stepOk = true;
        } else {
          stepErr = r.error.message;
        }
      } else if (hooks.executeStep) {
        const res = await hooks.executeStep(step, {
          ...ctx,
          source: 'macro',
          signal: hooks.signal,
        });
        stepOk = res.ok;
        if (!res.ok) stepErr = res.error ?? `Step ${step.id} failed`;
      } else {
        stepErr = `No executor configured for step type "${step.type}"`;
      }
    } catch (e) {
      if (hooks.signal.aborted) {
        cancelled = true;
        break;
      }
      stepErr = e instanceof Error ? e.message : String(e);
    }

    if (cancelled) break;

    if (stepOk) {
      completedSteps += 1;
      hooks.onStep(i, 'ok');
      stepReports.push({ stepIndex: i, stepId: step.id, type: step.type, status: 'ok' });
    } else {
      failedSteps += 1;
      const errMsg = stepErr ?? 'Step failed';
      hooks.onStep(i, 'error', errMsg);
      stepReports.push({
        stepIndex: i,
        stepId: step.id,
        type: step.type,
        status: 'error',
        error: errMsg,
      });
      if (step.onError === 'stop') {
        stoppedEarly = true;
        break;
      }
    }
  }

  return {
    macroId: macro.id,
    ok: !cancelled && failedSteps === 0 && !stoppedEarly,
    cancelled,
    completedSteps,
    failedSteps,
    skippedSteps,
    steps: stepReports,
  };
}

export async function runMacro(
  macro: TxMacro,
  ctx: CommandContext,
  hooks: RunMacroHooks,
): Promise<MacroRunReport> {
  return runMacroInternal(macro, ctx, hooks, 1, new Set<string>());
}
