/// <reference types="vite/client" />
// spec: FEATURES §5, §6 (Library controller: bundled catalog + ANIMATION_CATALOG fallback, User Library folder/file indexing, audio/video placement, MOGRT param inspection)
import {
  type ComponentInfo,
  type MogrtParam,
  type MogrtValue,
  type ParamWriteOp,
} from '../../../bridge/host-types';
import { ANIMATION_CATALOG, getAnimationById } from '../../../core/animation/catalog/index';
import {
  compileRecipe,
  type ClipRefShape,
  type ParamRefShape,
  type ParamWriteOp as CompiledParamWriteOp,
} from '../../../core/animation/compile';
import { type ChannelId } from '../../../core/animation/recipe';
import {
  filterLibraryItems,
  type LibraryItem,
  planLibraryInsert,
  validateLibraryCatalog,
} from '../../../core/library/catalog';
import {
  addUserFolder,
  addUserItem,
  computeOnTimelineMap,
  createEmptyUserLibraryIndex,
  detectKindByExtension,
  validateUserLibraryIndex,
  type UserLibraryIndex,
} from '../../../core/library/user-index';
import type { BakeValue } from '../../../core/animation/bake';
import {
  compileLibraryPreset,
  libraryChannelTarget,
  validateLibraryPreset,
  type LibraryChannel,
} from '../../../core/library/preset-apply';
import {
  findComponentByEffect,
  findLocalizedParam,
  getEffectLocalizedNames,
  resolveEffectMatchName,
} from '../../../core/premiere/effect-names';
import { frameRateFromWire } from '../../../core/time/framerate';
import { secondsToTicks, ticksToSeconds } from '../../../core/time/ticks';
import { createId } from '../../../core/util/ids';
import { type ToolContext } from '../types';
import {
  createInitialLibraryState,
  reduceLibraryState,
  type LibraryAction,
  type LibraryItemView,
  type LibraryState,
} from './state';

export interface LibraryController {
  getState(): LibraryState;
  dispatch(action: LibraryAction): void;
  subscribe(fn: () => void): () => void;
  togglePreview(item: LibraryItemView): Promise<void>;
  stopPreview(): void;
  refresh(): Promise<void>;
  addFolder(dirPath?: string): Promise<number>;
  importFiles(filePaths?: string[]): Promise<number>;
  insertItem(item: LibraryItemView): Promise<boolean>;
  inspectSelectedMogrts(): Promise<MogrtParam[]>;
  applyBulkEdit(): Promise<number>;
}

// The browser demo has an in-memory filesystem. Vite resolves these bundled assets
// at build time. CEP instead uses the installed extension directory.
const demo = typeof __TEXTHER_DEMO__ !== 'undefined' && __TEXTHER_DEMO__;
const demoSources = demo
  ? import.meta.glob<string>('../../../../assets/library/{catalog,presets/*}.json', {
      query: '?raw',
      import: 'default',
      eager: true,
    })
  : {};
const demoUrls = demo
  ? import.meta.glob<string>('../../../../assets/library/{overlays,previews,sfx}/*', {
      query: '?url',
      import: 'default',
      eager: true,
    })
  : {};
const demoRoot = '../../../../assets/library/';

function fileUrl(path: string): string {
  const clean = path.replace(/\\/g, '/');
  const escaped = clean
    .split('/')
    .map((part, i) => (i === 0 && /^[a-z]:$/i.test(part) ? part : encodeURIComponent(part)))
    .join('/');
  return (clean.startsWith('//') ? 'file:' : clean.startsWith('/') ? 'file://' : 'file:///') + escaped;
}

function isAbsolutePath(p: string): boolean {
  return p.startsWith('/') || p.startsWith('\\\\') || /^[a-zA-Z]:[\\/]/.test(p);
}

function showCepOpenDialog(opts: {
  allowMultiple: boolean;
  chooseDirectory: boolean;
  title: string;
}): string[] {
  const cep = (
    globalThis as unknown as {
      cep?: {
        fs?: {
          showOpenDialog(
            multi: boolean,
            chooseDir: boolean,
            title: string,
            initial: string,
            types?: string[],
          ): { err?: number; data?: string[] };
        };
      };
    }
  ).cep;
  if (cep?.fs?.showOpenDialog) {
    const res = cep.fs.showOpenDialog(opts.allowMultiple, opts.chooseDirectory, opts.title, '');
    if (res && res.err === 0 && Array.isArray(res.data)) {
      return res.data.filter((x) => typeof x === 'string' && x.trim().length > 0);
    }
  }
  return [];
}

function isAudioItem(item: LibraryItemView, resolvedPath: string): boolean {
  if (item.kind === 'audio' || item.kind === 'sfx') return true;
  const detected = detectKindByExtension(resolvedPath);
  return detected === 'audio' || detected === 'sfx';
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

function filterAnimationFallback(query: string): LibraryItemView[] {
  const q = query.trim().toLowerCase();
  return ANIMATION_CATALOG.filter((anim) => {
    if (!q) return true;
    return (
      anim.name.toLowerCase().includes(q) ||
      anim.category.toLowerCase().includes(q) ||
      anim.id.toLowerCase().includes(q)
    );
  }).map((anim) => ({
    id: anim.id,
    name: anim.name,
    category: anim.category,
    path: '',
    kind: 'preset',
    animationId: anim.id,
  }));
}

// A tab can be remounted while the previous controller is still saving its stars.
const favoriteWrites = new WeakMap<ToolContext['store'], Promise<void>>();

export function createLibraryController(ctx: ToolContext): LibraryController {
  let state = createInitialLibraryState();
  const listeners = new Set<() => void>();
  const notify = (): void => {
    for (const fn of listeners) fn();
  };

  let playback: { audio: HTMLAudioElement; url?: string } | null = null;
  const favoritesFile = 'library/favorites.json';
  const favoritesReady = (favoriteWrites.get(ctx.store) ?? Promise.resolve())
    .then(() => ctx.store.readJson<unknown>(favoritesFile, () => []))
    .then((raw) => {
      if (Array.isArray(raw)) {
        state = reduceLibraryState(state, {
          type: 'setFavorites',
          ids: raw.filter((id): id is string => typeof id === 'string'),
        });
      }
    })
    .catch(() => {});

  const dispatch = (action: LibraryAction): void => {
    if (playback && ['setSection', 'setMode', 'setQuery', 'setCategory'].includes(action.type)) stopPreview();
    state = reduceLibraryState(state, action);
    if (action.type === 'toggleFavorite') {
      const ids = [...state.favoriteIds];
      const save = (favoriteWrites.get(ctx.store) ?? Promise.resolve())
        .then(() => ctx.store.writeJson(favoritesFile, ids))
        .catch(() => ctx.toast.error(ctx.i18n.t('library.saveFavoritesFailed')));
      favoriteWrites.set(ctx.store, save);
    }
    notify();
  };

  function stopPreview(): void {
    if (!playback) return;
    const previous = playback;
    playback = null;
    previous.audio.onended = previous.audio.onerror = null;
    previous.audio.pause();
    previous.audio.removeAttribute('src');
    if (previous.url) URL.revokeObjectURL(previous.url);
    dispatch({ type: 'setPlaying', id: null });
  }

  const togglePreview = async (item: LibraryItemView): Promise<void> => {
    const same = state.playingId === item.id;
    stopPreview();
    if (same) return;
    const audio = new Audio();
    playback = { audio };
    dispatch({ type: 'setPlaying', id: item.id });
    const failed = (): void => {
      if (playback?.audio !== audio) return;
      stopPreview();
      ctx.toast.error(ctx.i18n.t('library.previewFailed'), item.name);
    };
    audio.onended = () => {
      if (playback?.audio === audio) stopPreview();
    };
    audio.onerror = failed;
    try {
      if (item.audioUrl) audio.src = item.audioUrl;
      else {
        const path = resolveItemPath(item);
        const bytes = await ctx.fs.readBinary(path);
        if (playback?.audio !== audio) return;
        const type = /\.wav$/i.test(path) ? 'audio/wav' : /\.mp3$/i.test(path) ? 'audio/mpeg' : '';
        playback.url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
        audio.src = playback.url;
      }
      await audio.play();
    } catch {
      failed();
    }
  };

  const readUserIndex = async (): Promise<UserLibraryIndex> => {
    const raw = await ctx.store.readJson<unknown>('library/user-index.json', createEmptyUserLibraryIndex);
    const res = validateUserLibraryIndex(raw);
    return res.ok ? res.value : createEmptyUserLibraryIndex();
  };

  const resolveItemPath = (item: LibraryItemView): string => {
    if (!item.path) return '';
    if (isAbsolutePath(item.path)) return item.path;
    if (state.section === 'animations') {
      return ctx.fs.join(ctx.paths.extensionRoot, 'assets', 'library', item.path);
    }
    return ctx.fs.join(ctx.paths.dataDir, 'library', item.path);
  };

  const catalogView = (it: LibraryItem): LibraryItemView => {
    const baseDir = ctx.fs.join(ctx.paths.extensionRoot, 'assets', 'library');
    const resolve = (path: string) => (isAbsolutePath(path) ? path : ctx.fs.join(baseDir, path));
    const posterPath = it.kind === 'media' && /\.png$/i.test(it.file) ? it.file : it.preview.poster;
    const presetSource = demoSources[demoRoot + it.file];
    const audioUrl = it.kind === 'sfx' ? demoUrls[demoRoot + it.file] : undefined;
    return {
      id: it.id,
      name: it.name,
      category: it.category,
      path: resolve(it.file),
      kind: it.kind,
      durationSec: it.durationSec,
      poster: demoUrls[demoRoot + posterPath] ?? fileUrl(resolve(posterPath)),
      ...(it.preview.animationCss ? { animationCss: it.preview.animationCss } : {}),
      ...(it.meta ? { meta: it.meta } : {}),
      ...(presetSource ? { presetSource } : {}),
      ...(audioUrl ? { audioUrl } : {}),
    };
  };

  let refreshId = 0;
  const refresh = async (): Promise<void> => {
    const id = ++refreshId;
    await favoritesReady;
    if (state.section === 'animations') {
      const catalogPath = ctx.fs.join(ctx.paths.extensionRoot, 'assets', 'library', 'catalog.json');
      let catalogItems: LibraryItemView[] | undefined;
      try {
        const source = demoSources[demoRoot + 'catalog.json'] ?? (await ctx.fs.readText(catalogPath));
        const validated = validateLibraryCatalog(JSON.parse(source));
        if (validated.ok && validated.value.items.length > 0) {
          catalogItems = filterLibraryItems(validated.value, { query: state.query }).map(catalogView);
        }
      } catch {
        // Missing or unreadable bundled catalog.
      }
      if (id === refreshId)
        dispatch({ type: 'setItems', items: catalogItems ?? filterAnimationFallback(state.query) });
    } else {
      const idx = await readUserIndex();
      let onTimelineCounts: Record<string, number> = {};
      try {
        const active = await ctx.host.call('sequence.active');
        if (active && idx.items.length > 0) {
          const projItems = await ctx.host.call('project.findItems', {});
          const nodeIds = projItems.map((pi) => pi.nodeId);
          if (nodeIds.length > 0) {
            const usage = await ctx.host.call('project.itemUsage', { nodeIds });
            onTimelineCounts = computeOnTimelineMap(
              idx.items,
              projItems.map((pi) => ({ nodeId: pi.nodeId, mediaPath: pi.mediaPath })),
              usage,
              active.sequenceId,
            );
          }
        }
      } catch {
        // Optional timeline usage decoration
      }

      const q = state.query.trim().toLowerCase();
      const items: LibraryItemView[] = idx.items
        .filter(
          (it) =>
            !q ||
            it.name.toLowerCase().includes(q) ||
            it.kind.toLowerCase().includes(q) ||
            it.tags.some((t) => t.toLowerCase().includes(q)),
        )
        .map((it) => {
          const count = onTimelineCounts[it.id] ?? 0;
          return {
            id: it.id,
            name: it.name,
            category: it.kind,
            path: it.path,
            kind: it.kind,
            onTimeline: count > 0,
            ...(count > 0 ? { onTimelineCount: count } : {}),
          };
        });
      if (id === refreshId) dispatch({ type: 'setItems', items });
    }
  };

  const importFiles = async (explicitPaths?: string[]): Promise<number> => {
    const picked =
      explicitPaths && explicitPaths.length > 0
        ? explicitPaths
        : showCepOpenDialog({
            allowMultiple: true,
            chooseDirectory: false,
            title: ctx.i18n.t('library.importFiles'),
          });
    if (picked.length === 0) return 0;

    let idx = await readUserIndex();
    const existingPaths = new Set(idx.items.map((it) => it.path.replace(/\\/g, '/').toLowerCase()));
    const nowIso = new Date(ctx.clock.now()).toISOString();
    let added = 0;

    for (const rawPath of picked) {
      const p = rawPath.trim();
      if (!p) continue;
      const norm = p.replace(/\\/g, '/').toLowerCase();
      if (existingPaths.has(norm)) continue;
      const kind = detectKindByExtension(p);
      if (!kind) continue;
      const st = await ctx.fs.stat(p).catch(() => null);
      const addedRes = addUserItem(idx, {
        id: createId('ulib'),
        folderId: null,
        name: ctx.fs.basename(p) || p,
        tags: [],
        addedAt: nowIso,
        kind,
        path: p,
        copied: false,
        meta: { sizeBytes: st?.size ?? 0 },
      });
      if (addedRes.ok) {
        idx = addedRes.value;
        existingPaths.add(norm);
        added++;
      }
    }

    if (added > 0) {
      await ctx.store.writeJson('library/user-index.json', idx);
      ctx.bus.emit('com.texther.library.changed', { scope: 'user' });
      await refresh();
      ctx.toast.success(ctx.i18n.t('library.user'), `+${added}`);
    }
    return added;
  };

  const collectFolderFiles = async (
    dirPath: string,
    depth: number,
    out: { path: string; folderName: string }[],
  ): Promise<void> => {
    if (depth > 3) return;
    let entries: string[];
    try {
      entries = await ctx.fs.listDir(dirPath);
    } catch {
      return;
    }
    const folderName = ctx.fs.basename(dirPath);
    for (const entry of entries) {
      const full = ctx.fs.join(dirPath, entry);
      const st = await ctx.fs.stat(full).catch(() => null);
      if (st?.isDirectory) {
        await collectFolderFiles(full, depth + 1, out);
      } else {
        out.push({ path: full, folderName });
      }
    }
  };

  const addFolder = async (explicitDir?: string): Promise<number> => {
    const dir =
      explicitDir?.trim() ||
      showCepOpenDialog({
        allowMultiple: false,
        chooseDirectory: true,
        title: ctx.i18n.t('library.addFolder'),
      })[0];
    if (!dir) return 0;

    const files: { path: string; folderName: string }[] = [];
    await collectFolderFiles(dir, 0, files);

    let idx = await readUserIndex();
    const folderId = createId('ufold');
    const folderName = ctx.fs.basename(dir) || dir;
    const folderRes = addUserFolder(idx, {
      id: folderId,
      name: folderName,
      parentId: null,
    });
    if (folderRes.ok) {
      idx = folderRes.value;
    }

    const existingPaths = new Set(idx.items.map((it) => it.path.replace(/\\/g, '/').toLowerCase()));
    const nowIso = new Date(ctx.clock.now()).toISOString();
    let added = 0;

    for (const f of files) {
      const norm = f.path.replace(/\\/g, '/').toLowerCase();
      if (existingPaths.has(norm)) continue;
      const kind = detectKindByExtension(f.path, { folderName: f.folderName });
      if (!kind) continue;
      const st = await ctx.fs.stat(f.path).catch(() => null);
      const itemRes = addUserItem(idx, {
        id: createId('ulib'),
        folderId: folderRes.ok ? folderId : null,
        name: ctx.fs.basename(f.path) || f.path,
        tags: [],
        addedAt: nowIso,
        kind,
        path: f.path,
        copied: false,
        meta: { sizeBytes: st?.size ?? 0 },
      });
      if (itemRes.ok) {
        idx = itemRes.value;
        existingPaths.add(norm);
        added++;
      }
    }

    await ctx.store.writeJson('library/user-index.json', idx);
    ctx.bus.emit('com.texther.library.changed', { scope: 'user' });
    await refresh();
    ctx.toast.success(ctx.i18n.t('library.addFolder'), `${folderName} (+${added})`);
    return added;
  };

  const applyNativePreset = async (item: LibraryItemView, sequenceId: string): Promise<boolean> => {
    const source = item.presetSource ?? (await ctx.fs.readText(resolveItemPath(item)));
    const validated = validateLibraryPreset(JSON.parse(source));
    if (!validated.ok) {
      ctx.toast.error(ctx.i18n.t('library.invalidPreset'), item.name, validated.error.join('\n'));
      return false;
    }
    const preset = validated.value;
    const snap = await ctx.host.call('sequence.snapshot', { sequenceId });
    const playhead = BigInt(snap.playheadTicks);
    const clips = snap.videoTracks
      .filter((track) => !track.locked)
      .sort((a, b) => b.index - a.index)
      .flatMap((track) => track.clips);
    const clip =
      clips.find((c) => c.selected) ??
      clips.find((c) => !c.disabled && BigInt(c.startTicks) <= playhead && playhead < BigInt(c.endTicks));
    if (!clip) {
      ctx.toast.warning(ctx.i18n.t('library.noTarget'));
      return false;
    }
    const inspect = () => ctx.host.call('clip.components', { clip: clip.ref, withValues: true });
    let components = await inspect();
    const missing = preset.requiredEffects.filter((name) => !findComponentByEffect(components, name));
    if (missing.length) {
      const available = await ctx.host.call('effect.list', { kind: 'video' }).catch(() => []);
      for (const matchName of missing) {
        const installed = available.find(
          (fx) => fx.matchName === matchName || resolveEffectMatchName(fx.displayName) === matchName,
        );
        const displayName = installed?.displayName ?? getEffectLocalizedNames(matchName)[0]!;
        await ctx.host.call('effect.add', {
          clips: [clip.ref],
          effect: { kind: 'video', matchName, displayName },
        });
      }
      components = await inspect();
    }

    const refs = new Map<LibraryChannel, ParamRefShape>();
    const currentValues: Partial<Record<LibraryChannel, BakeValue>> = {};
    for (const { channel } of preset.channels) {
      const { matchName, param } = libraryChannelTarget(channel);
      const component = findComponentByEffect(components, matchName);
      const prop = component && findLocalizedParam(component, param);
      if (!component || !prop) {
        ctx.toast.error(ctx.i18n.t('library.missingParam'), item.name, channel);
        return false;
      }
      refs.set(channel, {
        ...clip.ref,
        componentIndex: component.index,
        matchName: component.matchName,
        paramIndex: prop.index,
        displayName: prop.displayName,
      });
      const v = prop.value;
      if (typeof v === 'number' && Number.isFinite(v)) currentValues[channel] = v;
      else if (Array.isArray(v) && v.length === 2 && v.every(Number.isFinite))
        currentValues[channel] = [v[0]!, v[1]!];
    }
    const { ops } = compileLibraryPreset(preset, {
      clipStartTicks: clip.startTicks,
      clipEndTicks: clip.endTicks,
      playheadTicks: snap.playheadTicks,
      frameRate: frameRateFromWire(snap.sequence.frameRate),
      currentValues,
      resolveParam: (channel) => refs.get(channel) ?? null,
    });
    if (!ops.length) return false;
    const result = await ctx.host.call('param.write', { ops: ops.map(toHostParamWriteOp) });
    if (!result.applied) return false;
    ctx.toast.success(ctx.i18n.t('tab.library'), item.name);
    return true;
  };

  const insertItem = async (item: LibraryItemView): Promise<boolean> => {
    stopPreview();
    try {
      return await insertResolved(item);
    } catch (error) {
      ctx.toast.error(ctx.i18n.t('library.insertFailed'), item.name, String(error));
      return false;
    }
  };

  const insertResolved = async (item: LibraryItemView): Promise<boolean> => {
    const active = await ctx.host.call('sequence.active');
    if (!active) {
      ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
      return false;
    }

    if (item.kind === 'preset' && /\.json$/i.test(item.path)) {
      return applyNativePreset(item, active.sequenceId);
    }

    // Fallback ANIMATION_CATALOG preset -> apply animation recipe to selected clip(s)
    if (item.kind === 'preset' && item.animationId) {
      const recipe = getAnimationById(item.animationId);
      if (!recipe) return false;
      const snap = await ctx.host.call('sequence.snapshot', {
        sequenceId: active.sequenceId,
        components: true,
      });
      const selected = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected));
      if (selected.length === 0) {
        ctx.bus.emit('com.texther.command.run', {
          commandId: `animation.${item.animationId}`,
          source: 'ui',
        });
        ctx.toast.info(ctx.i18n.t('tab.library'), item.name);
        return true;
      }
      const fr = frameRateFromWire(snap.sequence.frameRate);
      const ops: ParamWriteOp[] = [];
      for (const clip of selected) {
        const comps =
          clip.components && clip.components.length > 0
            ? clip.components
            : await ctx.host.call('clip.components', { clip: clip.ref, withValues: false });
        const resolveParam = buildClipResolveParam(clip.ref, comps);
        const compiled = compileRecipe(recipe, {
          direction: 'in',
          frames: 12,
          intensity: 1,
          clip: { startTicks: BigInt(clip.startTicks), endTicks: BigInt(clip.endTicks) },
          frameRate: fr,
          clipRef: clip.ref,
          resolveParam,
        });
        for (const cop of compiled) ops.push(toHostParamWriteOp(cop));
      }
      if (ops.length > 0) {
        await ctx.host.call('param.write', { ops });
      }
      ctx.toast.success(ctx.i18n.t('tab.library'), item.name);
      return true;
    }

    const resolvedPath = resolveItemPath(item);
    if (!resolvedPath) return false;

    const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
    const ticks = snap.playheadTicks;
    const playheadSec = ticksToSeconds(BigInt(ticks));

    const mogrt = /\.mogrt$/i.test(resolvedPath);
    const audio = !mogrt && isAudioItem(item, resolvedPath);
    const tracks = audio ? snap.audioTracks : snap.videoTracks;
    const durationSec = item.durationSec ?? (mogrt ? 3 : 5);
    const selected = tracks.find((track) => track.clips.some((c) => c.selected));
    const plan = planLibraryInsert(
      {
        kind: mogrt
          ? item.kind === 'transition-mogrt'
            ? 'transition-mogrt'
            : 'mogrt'
          : audio
            ? 'sfx'
            : 'media',
        durationSec,
      },
      {
        playheadSec,
        ...(selected ? { selectedTrackIndex: selected.index } : {}),
        videoTracks: tracks.map((t) => ({
          index: t.index,
          locked: t.locked,
          clips: t.clips.map((c) => ({
            startSec: ticksToSeconds(c.startTicks),
            endSec: ticksToSeconds(c.endTicks),
          })),
        })),
      },
    );
    const duration = item.durationSec ? { durationTicks: String(secondsToTicks(item.durationSec)) } : {};
    const addTrack = () =>
      ctx.host.call('sequence.addTracks', audio ? { video: 0, audio: 1 } : { video: 1, audio: 0 });
    if (mogrt) {
      if (plan.needsNewTrack) await addTrack();
      await ctx.host.call('mogrt.import', {
        path: resolvedPath,
        startTicks: item.kind === 'transition-mogrt' ? String(secondsToTicks(plan.startSec)) : ticks,
        videoTrack: plan.trackIndex,
        audioTrack: 0,
        ...duration,
      });
    } else {
      const [imported] = await ctx.host.call('project.importFiles', {
        paths: [resolvedPath],
        binPath: 'Texther/Library',
      });
      if (!imported) {
        ctx.toast.error(ctx.i18n.t('library.insertFailed'), item.name);
        return false;
      }
      if (plan.needsNewTrack) await addTrack();
      await ctx.host.call('clip.place', {
        sequenceId: active.sequenceId,
        itemNodeId: imported.nodeId,
        trackType: audio ? 'audio' : 'video',
        trackIndex: plan.trackIndex,
        startTicks: ticks,
        mode: 'overwrite',
        ...duration,
      });
    }

    ctx.toast.success(ctx.i18n.t('tab.library'), item.name);
    return true;
  };

  const inspectSelectedMogrts = async (): Promise<MogrtParam[]> => {
    const active = await ctx.host.call('sequence.active');
    if (!active) {
      dispatch({ type: 'setMogrtInspection', count: 0, params: [] });
      return [];
    }
    const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
    const mogrts = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected && c.isMogrt));
    if (mogrts.length === 0) {
      dispatch({ type: 'setMogrtInspection', count: 0, params: [] });
      return [];
    }
    const params = await ctx.host.call('mogrt.params', { clip: mogrts[0]!.ref }).catch(() => []);
    dispatch({ type: 'setMogrtInspection', count: mogrts.length, params });
    return params;
  };

  const applyBulkEdit = async (): Promise<number> => {
    const active = await ctx.host.call('sequence.active');
    if (!active) {
      ctx.toast.warning(ctx.i18n.t('notice.noSequence'));
      return 0;
    }
    const snap = await ctx.host.call('sequence.snapshot', { sequenceId: active.sequenceId });
    const mogrts = snap.videoTracks.flatMap((t) => t.clips.filter((c) => c.selected && c.isMogrt));
    let updated = 0;
    for (const clip of mogrts) {
      const params = await ctx.host.call('mogrt.params', { clip: clip.ref }).catch(() => []);
      const values: { name: string; value: MogrtValue }[] = [];

      if (state.bulkText.trim()) {
        const textParams = params.filter(
          (p) => p.type === 'text' || /text/i.test(p.name) || /text/i.test(p.displayName),
        );
        if (textParams.length > 0) {
          for (const tp of textParams) {
            values.push({ name: tp.name, value: state.bulkText });
          }
        } else {
          values.push({ name: 'Text', value: state.bulkText });
        }
      }

      if (state.bulkFont.trim()) {
        const fontParams = params.filter((p) => /font/i.test(p.name) || /font/i.test(p.displayName));
        for (const fp of fontParams) {
          values.push({ name: fp.name, value: state.bulkFont.trim() });
        }
      }

      if (values.length > 0) {
        await ctx.host.call('mogrt.setParams', { clip: clip.ref, values });
        updated++;
      }
    }
    ctx.toast.success(ctx.i18n.t('library.edit'), `${updated}`);
    return updated;
  };

  void refresh().catch(() => {});

  return {
    getState: () => state,
    dispatch,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    refresh,
    togglePreview,
    stopPreview,
    addFolder,
    importFiles,
    insertItem,
    inspectSelectedMogrts,
    applyBulkEdit,
  };
}
