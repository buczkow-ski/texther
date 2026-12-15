// spec: ARCHITECTURE §7.6, FEATURES §7, PLAN §7.1 (Unified command, animation, macro & deep-link dispatcher)
import { type EventBus } from '../bridge/bus-events';
import { type HelperApi } from '../bridge/helper-api';
import { type HostClient } from '../bridge/host-api';
import { type ComponentInfo, type ParamInfo, type ParamWriteOp } from '../bridge/host-types';
import { type SettingsStore } from '../bridge/storage/settings-store';
import { type AppPaths, type FileSystem, type KvFileStore } from '../bridge/storage/types';
import { getAnimationById } from '../core/animation/catalog/index';
import {
  compileRecipe,
  type ClipRefShape,
  type ParamRefShape,
  type ParamWriteOp as CompiledParamWriteOp,
} from '../core/animation/compile';
import { type ChannelId } from '../core/animation/recipe';
import { parseDeepLink } from '../core/deeplink/parse';
import { isDestructiveDeepLink, type DeepLinkRoute } from '../core/deeplink/routes';
import { runMacro } from '../core/macros/run';
import { type TxMacro } from '../core/macros/schema';
import { validateMacro } from '../core/macros/validate';
import { isSafeId } from '../core/mcp/types';
import { type CommandSource, type TabId, type ToolId } from '../core/model/ids';
import { createEmptyNotebookSet, type NotebookSet } from '../core/notes/model';
import { computeFitTransform } from '../core/paste/fit';
import { allocateVideoTrack } from '../core/paste/track-alloc';
import {
  findComponentByEffect,
  findLocalizedParam,
  isMotionComponent,
} from '../core/premiere/effect-names';
import { BUILTIN_PREMIERE_COMMANDS } from '../core/search/data/premiere-commands';
import { frameRateFromWire } from '../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../core/time/ticks';
import { createId } from '../core/util/ids';

export interface CommandDispatchResult {
  ok: boolean;
  detail: string;
}

const TOOL_TO_TAB: Record<ToolId, TabId> = {
  'reels-captions': 'text-animate',
  transcribe: 'transcribe',
  'animated-captions': 'text-animate',
  'manual-animations': 'text-animate',
  'animations-library': 'library',
  'user-library': 'library',
  searchbar: 'search',
  'cut-silence': 'cut-silence',
  'auto-censor': 'censor',
  'paste-image': 'paste',
  timer: 'timer',
  notes: 'notes',
  scanner: 'scanner',
  tracker: 'tracker',
  zoom: 'zoom',
  'ease-keyframes': 'animator',
  'speed-ramping': 'animator',
  'anchor-control': 'animator',
  'motion-to-transform': 'animator',
};

const COMMAND_TO_TAB: Record<string, TabId> = {
  'texther.transcribe': 'transcribe',
  'texther.reels': 'text-animate',
  'texther.cutSilence': 'cut-silence',
  'texther.autoCensor': 'censor',
  'texther.pasteImage': 'paste',
  'texther.scanner': 'scanner',
  'texther.zoom': 'zoom',
  'texther.ease': 'animator',
  'texther.ramp': 'animator',
  'texther.anchor': 'animator',
  'texther.transfer': 'animator',
  'tx.tool.cut-silence.analyze': 'cut-silence',
  'tx.tool.cut-silence.apply': 'cut-silence',
  'tx.tool.censor.apply': 'censor',
  'tx.tool.zoom.applyLast': 'zoom',
  'tx.tool.transcribe.run': 'transcribe',
  'tx.tool.scanner.run': 'scanner',
};

const KYS_ACCELERATORS_WIN: Readonly<Record<string, string>> = {
  'cmd.clip.unlink': 'Ctrl+L',
  'cmd.clip.link': 'Ctrl+L',
  'cmd.clip.nest': 'Ctrl+Alt+N',
  'cmd.transition.defaultVideo': 'Ctrl+D',
  'cmd.transition.defaultAudio': 'Ctrl+Shift+D',
  'cmd.clip.speedDuration': 'Ctrl+R',
  'cmd.sequence.renderInOut': 'Enter',
  'cmd.sequence.toggleTrackLockAll': 'Ctrl+Shift+L',
};

const KYS_ACCELERATORS_MAC: Readonly<Record<string, string>> = {
  'cmd.clip.unlink': 'Cmd+L',
  'cmd.clip.link': 'Cmd+L',
  'cmd.clip.nest': 'Cmd+Alt+N',
  'cmd.transition.defaultVideo': 'Cmd+D',
  'cmd.transition.defaultAudio': 'Cmd+Shift+D',
  'cmd.clip.speedDuration': 'Cmd+R',
  'cmd.sequence.renderInOut': 'Enter',
  'cmd.sequence.toggleTrackLockAll': 'Cmd+Shift+L',
};

export function resolveKysAccelerator(
  kysName: string,
  platform: 'win' | 'mac' = 'win',
): string | null {
  const map = platform === 'mac' ? KYS_ACCELERATORS_MAC : KYS_ACCELERATORS_WIN;
  return map[kysName] ?? null;
}

const MOTION_SCALE_ALIASES = new Set([
  'scale',
  'skala',
  'skalowanie',
  'skalieren',
  'échelle',
  'echelle',
  'escala',
  'scala',
]);

function findMotionScaleParam(
  components: readonly ComponentInfo[],
): { motion: ComponentInfo; scaleParam: ParamInfo } | null {
  const motion = components.find((c) => isMotionComponent(c.matchName, c.displayName));
  if (!motion || motion.params.length === 0) return null;
  const byAlias = motion.params.find((p) => MOTION_SCALE_ALIASES.has(p.displayName.trim().toLowerCase()));
  const scaleParam = byAlias ?? motion.params.find((p) => p.index === 1) ?? motion.params[1];
  if (!scaleParam) return null;
  return { motion, scaleParam };
}

function buildClipResolveParam(
  clipRef: ClipRefShape,
  components: readonly ComponentInfo[],
): (channel: ChannelId) => ParamRefShape | null {
  const motion = findComponentByEffect(components, 'AE.ADBE Motion');
  const opacity = findComponentByEffect(components, 'AE.ADBE Opacity');
  const motionChannelToCanonical: Record<string, string> = {
    'motion.position': 'position',
    'motion.scale': 'scale',
    'motion.scaleWidth': 'scaleWidth',
    'motion.rotation': 'rotation',
    'motion.anchor': 'anchorPoint',
  };
  return (channel) => {
    const motionParamName = motionChannelToCanonical[channel];
    if (motionParamName && motion) {
      const param = findLocalizedParam(motion, motionParamName);
      if (param) {
        return {
          ...clipRef,
          componentIndex: motion.index,
          matchName: motion.matchName,
          paramIndex: param.index,
          displayName: param.displayName,
        };
      }
    }
    if (channel === 'opacity.opacity' && opacity) {
      const param = findLocalizedParam(opacity, 'opacity') ?? opacity.params[0];
      if (param) {
        return {
          ...clipRef,
          componentIndex: opacity.index,
          matchName: opacity.matchName,
          paramIndex: param.index,
          displayName: param.displayName,
        };
      }
    }
    if (channel.startsWith('effect.')) {
      const rest = channel.slice('effect.'.length);
      const lastDot = rest.lastIndexOf('.');
      if (lastDot > 0) {
        const effectKey = rest.slice(0, lastDot);
        const paramKey = rest.slice(lastDot + 1);
        const comp = findComponentByEffect(components, effectKey);
        if (comp) {
          const param = findLocalizedParam(comp, paramKey) ?? comp.params[0];
          if (param) {
            return {
              ...clipRef,
              componentIndex: comp.index,
              matchName: comp.matchName,
              paramIndex: param.index,
              displayName: param.displayName,
            };
          }
        }
      }
    }
    return null;
  };
}

function toHostParamWriteOp(op: CompiledParamWriteOp): ParamWriteOp {
  if (op.op === 'setStatic') return { op: 'setStatic', param: op.param, value: op.value };
  if (op.op === 'setTimeVarying') return { op: 'setTimeVarying', param: op.param, on: op.on };
  return {
    op: 'setKeys',
    param: op.param,
    keys: op.keys.map((k) => ({
      ticks: k.ticks,
      value: k.value,
      ...(k.interp ? { interp: k.interp } : {}),
    })),
    ...(op.clearRange ? { clearRange: op.clearRange } : {}),
  };
}

export interface CommandDispatcher {
  runCommand(commandId: string, args?: Record<string, unknown>, source?: CommandSource): Promise<CommandDispatchResult>;
  runMacroById(macroId: string, source?: CommandSource): Promise<CommandDispatchResult>;
  handleDeepLink(rawUrl: string): Promise<CommandDispatchResult>;
  destroy(): void;
}

export function createCommandDispatcher(opts: {
  host: HostClient;
  helper: HelperApi;
  settings: SettingsStore;
  bus: EventBus;
  store?: KvFileStore;
  fs?: FileSystem;
  paths?: AppPaths;
  platform?: 'win' | 'mac';
  onSelectTab?: (tab: TabId) => void;
  onOpenSearchBar?: (query?: string) => void;
  onOpenAnimator?: () => void;
  onTimerAction?: (action: 'start' | 'stop' | 'pause' | 'toggle') => void;
  onConfirmDestructive?: (summary: string) => Promise<boolean>;
  subscribeToBus?: boolean;
}): CommandDispatcher {
  const { host, helper, settings, bus, store, fs, paths } = opts;
  const platform = opts.platform ?? 'win';

  const executePasteImage = async (): Promise<CommandDispatchResult> => {
    if (!fs || !paths) {
      if (opts.onSelectTab) {
        opts.onSelectTab('paste');
        return { ok: true, detail: 'Opened tab paste' };
      }
      return { ok: false, detail: 'Paste Image requires fs/paths or panel tab handler' };
    }
    const active = await host.call('sequence.active');
    if (!active) {
      return { ok: false, detail: 'No active sequence for Paste Image' };
    }
    const proj = await host.call('project.info');
    const dir = paths.projectMediaDir(proj?.path ?? null, 'Pastes');
    await fs.mkdir(dir);
    if (helper.status().state !== 'ready') {
      try {
        await helper.start();
      } catch {
        // Proceed and let clipboardImage report error if helper unavailable
      }
    }
    const img = await helper.clipboardImage(dir, `paste-${Date.now()}`);
    if (!img) {
      bus.emit('com.texther.toast', { kind: 'warning', title: 'Paste Image', body: 'Clipboard has no image.' });
      return { ok: false, detail: 'Clipboard has no image' };
    }
    const snap = await host.call('sequence.snapshot', { sequenceId: active.sequenceId });
    const fr = frameRateFromWire(snap.sequence.frameRate);
    const startTicks = BigInt(snap.playheadTicks);
    const durTicks = secondsToTicks(5, fr, 'nearest');
    const endTicks = startTicks + durTicks;

    const alloc = allocateVideoTrack(
      snap.videoTracks.map((t) => ({
        index: t.index,
        locked: t.locked,
        clips: t.clips.map((c) => ({ startTicks: BigInt(c.startTicks), endTicks: BigInt(c.endTicks) })),
      })),
      startTicks,
      endTicks,
    );
    if (alloc.needsNewTrack) {
      await host.call('sequence.addTracks', { video: 1, audio: 0 });
    }
    const imported = await host.call('project.importFiles', {
      paths: [img.path],
      binPath: 'Texther/Pastes',
    });
    if (imported[0]) {
      const placed = await host.call('clip.place', {
        sequenceId: active.sequenceId,
        itemNodeId: imported[0].nodeId,
        trackType: 'video',
        trackIndex: alloc.trackIndex,
        startTicks: startTicks.toString(),
        durationTicks: durTicks.toString(),
        mode: 'overwrite',
      });
      const fit = computeFitTransform(
        { width: img.width, height: img.height },
        { width: snap.sequence.width, height: snap.sequence.height },
        'fit',
      );
      if (Number.isFinite(fit.scalePercent)) {
        const comps = await host.call('clip.components', { clip: placed, withValues: false });
        const found = findMotionScaleParam(comps);
        if (found) {
          await host.call('param.write', {
            ops: [
              {
                op: 'setStatic',
                param: {
                  ...placed,
                  componentIndex: found.motion.index,
                  matchName: found.motion.matchName,
                  paramIndex: found.scaleParam.index,
                  displayName: found.scaleParam.displayName,
                },
                value: fit.scalePercent,
              },
            ],
          });
        }
      }
    }
    bus.emit('com.texther.toast', { kind: 'success', title: 'Paste Image', body: img.path });
    return { ok: true, detail: `pasteImage:${img.path}` };
  };

  const executeAnimation = async (
    animationId: string,
    args: Record<string, unknown> = {},
  ): Promise<CommandDispatchResult> => {
    const recipe = getAnimationById(animationId);
    if (!recipe) {
      return { ok: false, detail: `Unknown animation: ${animationId}` };
    }
    const active = await host.call('sequence.active');
    if (!active) {
      opts.onSelectTab?.('text-animate');
      return { ok: false, detail: `No active sequence for animation ${animationId}` };
    }
    const snap = await host.call('sequence.snapshot', {
      sequenceId: active.sequenceId,
      components: true,
    });
    const selected = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
    if (selected.length === 0) {
      opts.onSelectTab?.('text-animate');
      return { ok: false, detail: `Select at least one clip to apply animation ${animationId}` };
    }
    const fr = frameRateFromWire(snap.sequence.frameRate);
    const dirArg = (args['direction'] ?? args['dir']) as 'in' | 'out' | 'both' | undefined;
    const directions: ('in' | 'out')[] =
      dirArg === 'both' ? ['in', 'out'] : dirArg === 'out' ? ['out'] : ['in'];
    const frames = Math.max(2, Math.min(120, Math.round(Number(args['frames'] ?? 12))));
    const intensity = Number(args['intensity'] ?? 1);

    const ops: ParamWriteOp[] = [];
    for (const clip of selected) {
      const comps =
        clip.components && clip.components.length > 0
          ? clip.components
          : await host.call('clip.components', { clip: clip.ref, withValues: false });
      const resolveParam = buildClipResolveParam(clip.ref, comps);
      for (const direction of directions) {
        const compiled = compileRecipe(recipe, {
          direction,
          frames,
          intensity,
          clip: { startTicks: BigInt(clip.startTicks), endTicks: BigInt(clip.endTicks) },
          frameRate: fr,
          clipRef: clip.ref,
          resolveParam,
        });
        for (const cop of compiled) {
          ops.push(toHostParamWriteOp(cop));
        }
      }
    }
    if (ops.length > 0) {
      await host.call('param.write', { ops });
    }
    bus.emit('com.texther.toast', { kind: 'success', title: recipe.name, body: `${selected.length}` });
    return { ok: true, detail: `animation:${recipe.id}:${selected.length}` };
  };

  const loadStoredMacros = async (): Promise<TxMacro[]> => {
    if (!store) return [];
    const raw = await store.readJson<unknown>('macros/index.json', () => []);
    if (!Array.isArray(raw)) return [];
    const valid: TxMacro[] = [];
    const emptyCtx = { knownCommands: new Set<string>(), macros: new Map<string, TxMacro>() };
    for (const item of raw) {
      const res = validateMacro(item, emptyCtx);
      if (res.ok) valid.push(res.value);
    }
    return valid;
  };

  const runMacroById = async (
    macroId: string,
    _source: CommandSource = 'ui',
  ): Promise<CommandDispatchResult> => {
    const macros = await loadStoredMacros();
    const target = macros.find((m) => m.id === macroId);
    if (!target) {
      return { ok: false, detail: `Macro "${macroId}" not found` };
    }
    const macroMap = new Map(macros.map((m) => [m.id, m]));
    const ac = new AbortController();
    const report = await runMacro(
      target,
      { source: 'macro', nowMs: Date.now(), signal: ac.signal },
      {
        signal: ac.signal,
        macros: macroMap,
        onStep: () => {},
        executeStep: async (step) => {
          if (step.type === 'command') {
            const res = await runCommand(step.commandId, step.args ?? {}, 'macro');
            return res.ok ? { ok: true } : { ok: false, error: res.detail };
          }
          if (step.type === 'keystroke') {
            await helper.keystroke(step.accelerator);
            return { ok: true };
          }
          if (step.type === 'animation') {
            const res = await executeAnimation(step.animationId, {
              direction: step.direction,
              frames: step.frames,
              intensity: step.intensity,
            });
            return res.ok ? { ok: true } : { ok: false, error: res.detail };
          }
          if (step.type === 'tool') {
            const res = await runCommand(`tool.${step.toolId}`, step.args ?? {}, 'macro');
            return res.ok ? { ok: true } : { ok: false, error: res.detail };
          }
          return { ok: true };
        },
      },
    );
    bus.emit('com.texther.toast', {
      kind: report.ok ? 'success' : 'error',
      title: target.name,
      body: `${report.completedSteps}/${target.steps.length}`,
    });
    return {
      ok: report.ok,
      detail: `macro:${target.id}:${report.completedSteps}/${target.steps.length}`,
    };
  };

  const runCommand = async (
    commandId: string,
    args: Record<string, unknown> = {},
    source: CommandSource = 'ui',
  ): Promise<CommandDispatchResult> => {
    // 1. Animation commands (`animation.<id>`)
    if (commandId.startsWith('animation.')) {
      return executeAnimation(commandId.slice('animation.'.length), args);
    }

    // 2. Macro commands (`macro.<id>`)
    if (commandId.startsWith('macro.')) {
      return runMacroById(commandId.slice('macro.'.length), source);
    }

    // 3. Direct real Texther tool actions
    if (commandId === 'texther.pasteImage' || commandId === 'tx.tool.paste-image.run') {
      return executePasteImage();
    }
    if (commandId === 'tx.tool.timer.toggle' || commandId === 'texther.timer.toggle') {
      opts.onTimerAction?.('toggle');
      opts.onSelectTab?.('timer');
      return { ok: true, detail: 'timer:toggle' };
    }
    if (commandId === 'tx.tool.animator.open') {
      bus.emit('com.texther.animator.open', { tab: 'ease' });
      opts.onOpenAnimator?.();
      opts.onSelectTab?.('animator');
      return { ok: true, detail: 'animator:open' };
    }
    if (commandId === 'tx.app.openTexther') {
      opts.onSelectTab?.('text-animate');
      return { ok: true, detail: 'Opened Texther panel' };
    }
    if (commandId === 'tx.tool.notes.addAtPlayhead') {
      const active = await host.call('sequence.active');
      if (active && store) {
        const ticks = await host.call('sequence.playhead.get');
        const tcSec = Math.round(ticksToSeconds(BigInt(ticks)) * 1000) / 1000;
        const nowIso = new Date().toISOString();
        const text = typeof args['text'] === 'string' && args['text'].trim() ? args['text'].trim() : 'Note';
        const key = isSafeId(active.sequenceId) ? `notes/${active.sequenceId}.json` : 'notes/default.json';
        await store.update<NotebookSet>(
          key,
          () => createEmptyNotebookSet('unsaved', `nb_${active.sequenceId}`, active.name || 'Notes'),
          (draft) => {
            const nb = draft.notebooks[0];
            if (nb) {
              nb.notes.push({
                id: createId('note'),
                tcSec,
                text,
                done: false,
                source: 'manual',
                createdAt: nowIso,
                updatedAt: nowIso,
              });
            }
          },
        );
      }
      opts.onSelectTab?.('notes');
      return { ok: true, detail: 'notes:addAtPlayhead' };
    }

    // 4. Texther tab-backed commands
    const tab = COMMAND_TO_TAB[commandId];
    if (tab) {
      if (!opts.onSelectTab) {
        return { ok: false, detail: `No panel tab handler available for ${commandId}` };
      }
      opts.onSelectTab(tab);
      return { ok: true, detail: `Opened tab ${tab}` };
    }

    // 5. Built-in Premiere commands
    const builtIn = BUILTIN_PREMIERE_COMMANDS.find((c) => c.id === commandId);
    if (builtIn) {
      if (commandId === 'ppro.project.save' || commandId === 'tx.project.save') {
        await host.call('project.save');
        return { ok: true, detail: 'project.save' };
      }
      if (commandId === 'tx.project.newBin') {
        const bin = await host.call('project.ensureBin', {
          path: typeof args['path'] === 'string' ? args['path'] : 'Texther/New Bin',
        });
        return { ok: true, detail: `project.ensureBin:${bin.nodeId}` };
      }
      if (commandId === 'tx.seq.clone' || commandId === 'tx.seq.duplicate') {
        const active = await host.call('sequence.active');
        if (!active) return { ok: false, detail: 'No active sequence to clone' };
        const cloned = await host.call('sequence.clone', { sequenceId: active.sequenceId, nameSuffix: ' (Copy)' });
        await host.call('sequence.open', { sequenceId: cloned.sequenceId });
        return { ok: true, detail: `sequence.clone:${cloned.sequenceId}` };
      }
      if (commandId === 'tx.seq.addVideoTrack') {
        await host.call('sequence.addTracks', { video: 1, audio: 0 });
        return { ok: true, detail: 'sequence.addTracks:video' };
      }
      if (commandId === 'tx.seq.addAudioTrack') {
        await host.call('sequence.addTracks', { video: 0, audio: 1 });
        return { ok: true, detail: 'sequence.addTracks:audio' };
      }
      if (commandId === 'tx.marker.add' || commandId === 'tx.marker.addWithNote') {
        const active = await host.call('sequence.active');
        if (!active) return { ok: false, detail: 'No active sequence for marker' };
        const ticks = await host.call('sequence.playhead.get');
        const created = await host.call('marker.upsert', {
          sequenceId: active.sequenceId,
          markers: [
            {
              startTicks: ticks,
              endTicks: ticks,
              name: typeof args['name'] === 'string' ? args['name'] : 'Marker',
              comments: typeof args['comment'] === 'string' ? args['comment'] : '',
              colorIndex: 4,
            },
          ],
        });
        return { ok: true, detail: `marker.upsert:${created.length}` };
      }
      if (commandId === 'tx.clip.toggleEnable') {
        const active = await host.call('sequence.active');
        if (!active) return { ok: false, detail: 'No active sequence' };
        const snap = await host.call('sequence.snapshot', { sequenceId: active.sequenceId });
        const selected = [
          ...snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected)),
          ...snap.audioTracks.flatMap((t) => t.clips.filter((c) => c.selected)),
        ];
        if (selected.length === 0) return { ok: false, detail: 'No selected clips' };
        const shouldDisable = selected.some((c) => !c.disabled);
        await host.call('clip.setDisabled', {
          clips: selected.map((c) => c.ref),
          disabled: shouldDisable,
        });
        return { ok: true, detail: `clip.setDisabled:${shouldDisable}` };
      }
      if (commandId === 'tx.clip.razorAll') {
        const active = await host.call('sequence.active');
        if (!active) return { ok: false, detail: 'No active sequence' };
        const snap = await host.call('sequence.snapshot', { sequenceId: active.sequenceId });
        const cuts = [
          ...snap.videoTracks
            .filter((t) => !t.locked)
            .map((t) => ({ trackType: 'video' as const, trackIndex: t.index, ticks: [snap.playheadTicks] })),
          ...snap.audioTracks
            .filter((t) => !t.locked)
            .map((t) => ({ trackType: 'audio' as const, trackIndex: t.index, ticks: [snap.playheadTicks] })),
        ];
        const res = await host.call('clip.razor', { cuts });
        return { ok: true, detail: `clip.razor:${res.applied}` };
      }

      if (builtIn.tiers.includes('cs')) {
        const res = await helper.controlSurface('command', builtIn.defaultKysName ?? builtIn.id);
        if (res.executed) {
          return { ok: true, detail: `controlSurface:${builtIn.defaultKysName ?? builtIn.id}` };
        }
        // Fall through to KYS keystroke if CS did not execute and command supports kys
      }
      if (builtIn.tiers.includes('kys') && builtIn.defaultKysName) {
        const accelerator = resolveKysAccelerator(builtIn.defaultKysName, platform);
        if (!accelerator) {
          return { ok: false, detail: `No keystroke accelerator mapped for ${builtIn.defaultKysName}` };
        }
        await helper.keystroke(accelerator);
        return { ok: true, detail: `keystroke:${accelerator}` };
      }
      return { ok: false, detail: `No direct execution handler wired for built-in command ${builtIn.id}` };
    }

    // 6. Generic tool.* commands
    if (commandId.startsWith('tool.')) {
      const toolId = commandId.slice(5) as ToolId;
      const mapped = TOOL_TO_TAB[toolId];
      if (mapped) {
        if (!opts.onSelectTab) {
          return { ok: false, detail: `No panel tab handler available for ${commandId}` };
        }
        opts.onSelectTab(mapped);
        return { ok: true, detail: `Opened tool ${toolId}` };
      }
    }

    if (args && typeof args['tab'] === 'string') {
      if (!opts.onSelectTab) {
        return { ok: false, detail: `No panel tab handler available for tab ${args['tab']}` };
      }
      opts.onSelectTab(args['tab'] as TabId);
      return { ok: true, detail: `Opened tab ${args['tab']}` };
    }

    return { ok: false, detail: `Unknown command: ${commandId}` };
  };

  const executeDeepLinkRoute = async (route: DeepLinkRoute): Promise<CommandDispatchResult> => {
    const s = settings.all();
    if (!s.deeplinks.enabled) {
      return { ok: false, detail: 'Deep links are disabled in settings' };
    }
    if (isDestructiveDeepLink(route)) {
      const hasConfirm = route.route === 'cmd' && route.confirm;
      if (!hasConfirm && !s.deeplinks.allowUnattended) {
        return { ok: false, detail: 'Destructive deep link missing confirm=1' };
      }
      if (opts.onConfirmDestructive && !s.deeplinks.allowUnattended) {
        const okConfirm = await opts.onConfirmDestructive(`texther:// ${route.route}`);
        if (!okConfirm) return { ok: false, detail: 'User declined destructive deep link' };
      }
    }

    switch (route.route) {
      case 'tool': {
        const tab = TOOL_TO_TAB[route.toolId];
        if (!opts.onSelectTab) {
          return { ok: false, detail: `No panel tab handler available for tool ${route.toolId}` };
        }
        opts.onSelectTab(tab);
        return { ok: true, detail: `Opened tool ${route.toolId}` };
      }
      case 'searchbar':
        opts.onOpenSearchBar?.(route.query);
        bus.emit('com.texther.searchbar.open', { ...(route.query ? { query: route.query } : {}) });
        return { ok: true, detail: 'Opened SearchBar' };
      case 'paste-image':
        return runCommand('texther.pasteImage', {}, 'deeplink');
      case 'cmd':
        return runCommand(route.commandId, route.args, 'deeplink');
      case 'macro':
        return runMacroById(route.macroId, 'deeplink');
      case 'animation':
        return executeAnimation(route.animationId, {
          ...(route.dir ? { direction: route.dir } : {}),
          ...(route.frames !== undefined ? { frames: route.frames } : {}),
          ...(route.intensity !== undefined ? { intensity: route.intensity } : {}),
        });
      case 'library':
        if (!opts.onSelectTab) return { ok: false, detail: 'No panel tab handler available' };
        opts.onSelectTab('library');
        return { ok: true, detail: `Library item ${route.itemId}` };
      case 'timer':
        opts.onTimerAction?.(route.action);
        opts.onSelectTab?.('timer');
        return { ok: true, detail: `Timer ${route.action}` };
    }
  };

  const handleDeepLink = async (rawUrl: string): Promise<CommandDispatchResult> => {
    const parsed = parseDeepLink(rawUrl);
    if (!parsed.ok) {
      return { ok: false, detail: `${parsed.error.code}: ${parsed.error.message}` };
    }
    return executeDeepLinkRoute(parsed.value);
  };

  const subscribe = opts.subscribeToBus !== false;
  const unsubCmd = subscribe
    ? bus.on('com.texther.command.run', (ev) => {
        void runCommand(ev.commandId, ev.args, ev.source).catch((err: unknown) => {
          bus.emit('com.texther.toast', {
            kind: 'error',
            title: ev.commandId,
            body: err instanceof Error ? err.message : String(err),
          });
        });
      })
    : () => {};

  const unsubMacro = subscribe
    ? bus.on('com.texther.macro.run', (ev) => {
        void runMacroById(ev.macroId, ev.source).catch((err: unknown) => {
          bus.emit('com.texther.toast', {
            kind: 'error',
            title: ev.macroId,
            body: err instanceof Error ? err.message : String(err),
          });
        });
      })
    : () => {};

  const unsubAnimator = subscribe
    ? bus.on('com.texther.animator.open', () => {
        opts.onOpenAnimator?.();
        opts.onSelectTab?.('animator');
      })
    : () => {};

  return {
    runCommand,
    runMacroById,
    handleDeepLink,
    destroy() {
      unsubCmd();
      unsubMacro();
      unsubAnimator();
    },
  };
}
