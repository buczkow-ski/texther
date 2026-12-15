// spec: FEATURES §0.6, MCP_INTEGRATION §4.3, §7.1, LOCALIZATION §2.5 (Settings modal)
import { type EventBus } from '../../bridge/bus-events';
import { HelperError } from '../../bridge/errors';
import { type HelperApi, type JobHandle } from '../../bridge/helper-api';
import { type ModelId, type ModelInfo } from '../../bridge/helper-types';
import { type SettingsStore } from '../../bridge/storage/settings-store';
import { type AppPaths, type FileSystem } from '../../bridge/storage/types';
import { type McpActivityEntry } from '../../core/mcp/types';
import { type AppSettings } from '../../core/settings/schema';
import { createBadge, createButton, createIconButton, createSegmented, createToggle } from '../components/controls';
import { createNotice, createProgress, createSelect, openModal } from '../components/overlays';
import { createI18n, resolveLocale, type I18n } from '../i18n/index';
import { type ToastController } from '../modules/types';
import { copyTextToClipboard } from './toasts';

export type { McpActivityEntry };

export type SettingsSection = 'general' | 'models' | 'mcp' | 'paths' | 'about';

export interface SettingsModalHandle {
  close(): void;
  focus(): void;
  selectSection(section: SettingsSection): void;
  setI18n(next: I18n): void;
  refreshMcp(): void;
}

export interface SettingsModalOptions {
  settings: SettingsStore;
  i18n: I18n;
  platform: 'win' | 'mac';
  extensionRoot: string;
  toast: ToastController;
  initialSection?: SettingsSection;
  bus?: EventBus;
  resolveI18n?: () => I18n;
  helper?: HelperApi;
  fs?: FileSystem;
  paths?: AppPaths;
  pickModelFile?: (title: string) => Promise<string | null>;
  getMcpActivity?: () => McpActivityEntry[];
  onUndoMcpEntry?: (id: string) => Promise<void>;
  getApprovedClients?: () => string[];
  onRevokeClient?: (name: string) => Promise<void>;
  onResetLayout?: () => void;
  onClose?: () => void;
}

interface KnownModelMeta {
  id: ModelId;
  titleKey?: string;
  fallbackTitle: string;
  file: string;
  expectedSizeBytes: number;
}

const KNOWN_MODELS: readonly KnownModelMeta[] = [
  {
    id: 'whisper-large-v3-turbo-q5_0',
    titleKey: 'transcribe.modelFast',
    fallbackTitle: 'Fast (large-v3-turbo)',
    file: 'ggml-large-v3-turbo-q5_0.bin',
    expectedSizeBytes: 574_041_195,
  },
  {
    id: 'whisper-large-v3-q5_0',
    titleKey: 'transcribe.modelPrecise',
    fallbackTitle: 'Precise (large-v3)',
    file: 'ggml-large-v3-q5_0.bin',
    expectedSizeBytes: 1_081_140_203,
  },
  {
    id: 'silero-vad-v5.1.2',
    fallbackTitle: 'Silero VAD v5.1.2',
    file: 'ggml-silero-v5.1.2.bin',
    expectedSizeBytes: 885_098,
  },
];

function formatModelSize(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${Math.round(bytes / (1024 * 1024))} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
}

export function buildClaudeCodeSnippet(platform: 'win' | 'mac', extensionRoot: string): string {
  const binPath =
    platform === 'win'
      ? `${extensionRoot}\\bin\\win-x64\\TextherHelper.exe`
      : `${extensionRoot}/bin/macos/TextherHelper.app/Contents/MacOS/TextherHelper`;
  return `claude mcp add --scope user texther -- "${binPath}" mcp`;
}

interface ActiveModelDownload {
  progress: number;
  stage: string;
  job?: JobHandle<void>;
  unsubProgress?: () => void;
}

// Persistent per-helper download state so closing & reopening Settings never orphans or duplicates a download (H2/H3)
interface HelperDownloadTracker {
  active: Map<ModelId, ActiveModelDownload>;
  listeners: Set<(kind: 'progress' | 'state', modelId: ModelId) => void>;
}

const HELPER_DOWNLOADS = new WeakMap<HelperApi, HelperDownloadTracker>();

function getDownloadTracker(helper: HelperApi): HelperDownloadTracker {
  let tracker = HELPER_DOWNLOADS.get(helper);
  if (!tracker) {
    tracker = { active: new Map(), listeners: new Set() };
    HELPER_DOWNLOADS.set(helper, tracker);
  }
  return tracker;
}

function notifyDownloadListeners(
  tracker: HelperDownloadTracker,
  kind: 'progress' | 'state',
  modelId: ModelId,
): void {
  for (const fn of tracker.listeners) fn(kind, modelId);
}

function confirmModelDelete(modelLabel: string, i18n: I18n): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      modal.close();
      resolve(ok);
    };
    const body = document.createElement('div');
    body.className = 'tx-col';
    const p = document.createElement('p');
    p.textContent = i18n.t('settings.modelDeleteConfirm', { model: modelLabel });
    body.appendChild(p);

    const footer = document.createElement('div');
    footer.append(
      createButton({ label: i18n.t('common.cancel'), variant: 'ghost', onClick: () => finish(false) }).el,
      createButton({ label: i18n.t('common.delete'), variant: 'danger', onClick: () => finish(true) }).el,
    );

    const modal = openModal({
      title: i18n.t('common.delete'),
      body,
      footer,
      closeLabel: i18n.t('common.close'),
      onClose: () => finish(false),
    });
  });
}

export function openSettingsModal(opts: SettingsModalOptions): SettingsModalHandle {
  const { settings, toast } = opts;
  let i18n: I18n = opts.i18n;
  let activeSection: SettingsSection = opts.initialSection ?? 'general';
  let modalClosed = false;
  let busMcpActivity: McpActivityEntry[] | null = null;
  let busMcpClients: string[] | null = null;

  // Models inventory & persistent download tracker
  let modelsList: ModelInfo[] | null = null;
  let modelsLoading = false;
  let recheckQueued = false;
  let helperReachable: boolean | null = null;
  let startingHelper = false;
  let modelsSectionEl: HTMLElement | null = null;
  const downloadTracker = opts.helper ? getDownloadTracker(opts.helper) : null;
  const downloadWidgets = new Map<
    ModelId,
    { progressBar: ReturnType<typeof createProgress>; badgeEl: HTMLElement }
  >();

  const formatDownloadBadge = (dl: ActiveModelDownload): string => {
    if (dl.stage === 'verifying') return i18n.t('settings.modelVerifying');
    const pct = Math.max(0, Math.min(100, Math.round(dl.progress * 100)));
    return i18n.t('settings.modelDownloading', { percent: pct });
  };

  const onDownloadUpdate = (kind: 'progress' | 'state', modelId: ModelId): void => {
    if (modalClosed || activeSection !== 'models') return;
    if (kind === 'progress' && downloadTracker) {
      const dl = downloadTracker.active.get(modelId);
      const widgets = downloadWidgets.get(modelId);
      if (dl && widgets) {
        widgets.progressBar.update({ value: dl.progress });
        widgets.badgeEl.textContent = formatDownloadBadge(dl);
        return;
      }
    }
    if (kind === 'state' && downloadTracker && !downloadTracker.active.has(modelId)) {
      renderModelsSection();
      void checkModels();
      return;
    }
    renderModelsSection();
  };
  downloadTracker?.listeners.add(onDownloadUpdate);

  const root = document.createElement('div');
  root.className = 'tx-col tx-settings';

  const buildNavOptions = (): Array<{ value: 'general' | 'models' | 'mcp' | 'paths' | 'about'; label: string }> => [
    { value: 'general', label: i18n.t('settings.general') },
    { value: 'models', label: i18n.t('settings.models') },
    { value: 'mcp', label: i18n.t('settings.aiMcp') },
    { value: 'paths', label: i18n.t('settings.paths') },
    { value: 'about', label: i18n.t('settings.about') },
  ];

  const nav = createSegmented<'general' | 'models' | 'mcp' | 'paths' | 'about'>({
    value: activeSection,
    options: buildNavOptions(),
    onChange: (val) => {
      activeSection = val;
      renderBody();
    },
  });
  nav.el.classList.add('tx-settings__nav');

  const content = document.createElement('div');
  content.className = 'tx-col tx-settings__body';

  root.append(nav.el, content);

  const makeRow = (label: string, control: HTMLElement): HTMLElement => {
    const row = document.createElement('div');
    row.className = 'tx-row tx-row--between tx-settings__row';
    const lbl = document.createElement('span');
    lbl.className = 'tx-label';
    lbl.textContent = label;
    row.append(lbl, control);
    return row;
  };

  const getModelLabel = (id: ModelId): string => {
    const meta = KNOWN_MODELS.find((m) => m.id === id);
    if (!meta) return id;
    return meta.titleKey ? i18n.t(meta.titleKey) : meta.fallbackTitle;
  };

  const scanLocalModels = async (): Promise<ModelInfo[]> => {
    const out: ModelInfo[] = [];
    for (const meta of KNOWN_MODELS) {
      if (opts.fs && opts.paths) {
        const fullPath = opts.fs.join(opts.paths.modelsDir, meta.file);
        const st = await opts.fs.stat(fullPath);
        if (st && !st.isDirectory && st.size > 0) {
          out.push({
            id: meta.id,
            file: meta.file,
            sizeBytes: st.size,
            present: true,
            verified: 'unknown-hash',
            path: fullPath,
          });
          continue;
        }
      }
      out.push({
        id: meta.id,
        file: meta.file,
        sizeBytes: meta.expectedSizeBytes,
        present: false,
        verified: false,
      });
    }
    return out;
  };

  const mergeWithKnownModels = (remote: ModelInfo[]): ModelInfo[] => {
    const byId = new Map<ModelId, ModelInfo>(remote.map((m) => [m.id, m]));
    const ordered: ModelInfo[] = [];
    for (const meta of KNOWN_MODELS) {
      const found = byId.get(meta.id);
      if (found) {
        ordered.push({
          ...found,
          sizeBytes: found.sizeBytes > 0 ? found.sizeBytes : meta.expectedSizeBytes,
        });
        byId.delete(meta.id);
      } else {
        ordered.push({
          id: meta.id,
          file: meta.file,
          sizeBytes: meta.expectedSizeBytes,
          present: false,
          verified: false,
        });
      }
    }
    for (const extra of byId.values()) ordered.push(extra);
    return ordered;
  };

  const checkModels = async (): Promise<void> => {
    if (modelsLoading) {
      recheckQueued = true;
      return;
    }
    modelsLoading = true;
    renderModelsSection();

    try {
      do {
        recheckQueued = false;
        if (opts.helper) {
          try {
            const list = await opts.helper.models();
            helperReachable = true;
            modelsList = mergeWithKnownModels(list);
          } catch {
            helperReachable = false;
            modelsList = await scanLocalModels();
          }
        } else {
          modelsList = await scanLocalModels();
        }
      } while (recheckQueued && !modalClosed);
    } finally {
      modelsLoading = false;
      renderModelsSection();
    }
  };

  const startHelperAndCheck = async (): Promise<boolean> => {
    if (!opts.helper || startingHelper) return false;
    startingHelper = true;
    renderModelsSection();
    try {
      await opts.helper.start();
      helperReachable = true;
      startingHelper = false;
      await checkModels();
      return true;
    } catch (err) {
      startingHelper = false;
      helperReachable = false;
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(i18n.t('notice.helperStopped'), msg);
      renderModelsSection();
      return false;
    }
  };

  const startModelDownload = async (id: ModelId): Promise<void> => {
    if (!opts.helper || !downloadTracker || downloadTracker.active.has(id)) return;

    // Synchronously reserve the slot before any await so double-clicks cannot start duplicate jobs (H3)
    const entry: ActiveModelDownload = { progress: 0, stage: 'starting' };
    downloadTracker.active.set(id, entry);
    notifyDownloadListeners(downloadTracker, 'state', id);

    try {
      if (!helperReachable) {
        const started = await startHelperAndCheck();
        if (!started) {
          downloadTracker.active.delete(id);
          notifyDownloadListeners(downloadTracker, 'state', id);
          return;
        }
      }

      const job = await opts.helper.downloadModel(id);
      entry.job = job;
      entry.stage = 'downloading';
      entry.unsubProgress = job.progress$.subscribe((p) => {
        entry.progress = p.progress;
        entry.stage = p.stage;
        notifyDownloadListeners(downloadTracker, 'progress', id);
      });
      notifyDownloadListeners(downloadTracker, 'state', id);

      try {
        await job.result;
        entry.unsubProgress?.();
        downloadTracker.active.delete(id);
        if (modelsList) {
          modelsList = modelsList.map((m) => (m.id === id ? { ...m, present: true, verified: true } : m));
        }
        toast.success(i18n.t('settings.modelDownloaded', { model: getModelLabel(id) }));
        notifyDownloadListeners(downloadTracker, 'state', id);
      } catch (err) {
        entry.unsubProgress?.();
        downloadTracker.active.delete(id);
        const isCancelled = err instanceof HelperError && err.code === 'CANCELLED';
        if (isCancelled) {
          toast.info(i18n.t('toast.cancelled'));
        } else {
          const msg = err instanceof Error ? err.message : String(err);
          toast.error(i18n.t('settings.modelDownloadFailed'), msg);
        }
        notifyDownloadListeners(downloadTracker, 'state', id);
      }
    } catch (err) {
      entry.unsubProgress?.();
      downloadTracker.active.delete(id);
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(i18n.t('settings.modelDownloadFailed'), msg);
      notifyDownloadListeners(downloadTracker, 'state', id);
    }
  };

  const importModelFile = async (id: ModelId): Promise<void> => {
    if (!opts.helper || !opts.pickModelFile) return;
    try {
      const filePath = await opts.pickModelFile(i18n.t('settings.modelSelectFile'));
      if (!filePath) return;
      if (!helperReachable) {
        const started = await startHelperAndCheck();
        if (!started) return;
      }
      await opts.helper.importModel(id, filePath);
      toast.success(i18n.t('settings.modelImported', { model: getModelLabel(id) }));
      await checkModels();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(i18n.t('settings.modelImportFailed'), msg);
    }
  };

  const removeModel = async (id: ModelId): Promise<void> => {
    if (!opts.helper?.deleteModel) return;
    if (settings.all().ui.confirmDestructive) {
      const ok = await confirmModelDelete(getModelLabel(id), i18n);
      if (!ok) return;
    }
    try {
      await opts.helper.deleteModel(id);
      toast.info(i18n.t('settings.modelDeleted', { model: getModelLabel(id) }));
      await checkModels();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(i18n.t('settings.modelDeleteFailed'), msg);
    }
  };

  const renderModelsSection = (): void => {
    if (modalClosed || !modelsSectionEl || activeSection !== 'models') return;
    modelsSectionEl.innerHTML = '';
    downloadWidgets.clear();

    const headerRow = document.createElement('div');
    headerRow.className = 'tx-row tx-row--between';
    const secTitle = document.createElement('span');
    secTitle.className = 'tx-settings__section-title';
    secTitle.textContent = i18n.t('settings.modelsInstalled');
    const checkBtn = createButton({
      icon: 'refresh',
      label: i18n.t('settings.modelsCheck'),
      variant: 'secondary',
      loading: modelsLoading,
      onClick: () => void checkModels(),
    });
    headerRow.append(secTitle, checkBtn.el);
    modelsSectionEl.appendChild(headerRow);

    if (opts.helper && helperReachable === false) {
      modelsSectionEl.appendChild(
        createNotice({
          kind: 'helper',
          text: i18n.t('notice.helperStopped'),
          actionLabel: startingHelper ? i18n.t('common.loading') : i18n.t('notice.startHelper'),
          onAction: () => void startHelperAndCheck(),
        }).el,
      );
    }

    if (modelsList === null) {
      if (modelsLoading) {
        const loadingEl = document.createElement('div');
        loadingEl.className = 'tx-caption';
        loadingEl.textContent = i18n.t('common.loading');
        modelsSectionEl.appendChild(loadingEl);
      }
      return;
    }

    const listEl = document.createElement('div');
    listEl.className = 'tx-col tx-model-list';

    for (const model of modelsList) {
      const card = document.createElement('div');
      card.className = 'tx-card tx-col tx-model-card';
      card.dataset['modelId'] = model.id;

      const topRow = document.createElement('div');
      topRow.className = 'tx-row tx-row--between';

      const info = document.createElement('div');
      info.className = 'tx-model-card__info';
      const nameEl = document.createElement('span');
      nameEl.className = 'tx-model-card__name';
      nameEl.textContent = getModelLabel(model.id);
      const metaEl = document.createElement('span');
      metaEl.className = 'tx-model-card__meta tx-mono';
      metaEl.textContent = `${model.file} · ${formatModelSize(model.sizeBytes)}`;
      info.append(nameEl, metaEl);

      const actions = document.createElement('div');
      actions.className = 'tx-row tx-model-card__actions';

      const dl = downloadTracker?.active.get(model.id);
      if (dl) {
        const badgeEl = createBadge(formatDownloadBadge(dl), 'accent');
        const cancelBtn = createButton({
          label: i18n.t('common.cancel'),
          variant: 'ghost',
          disabled: !dl.job,
          onClick: () => void dl.job?.cancel(),
        });
        actions.append(badgeEl, cancelBtn.el);
        topRow.append(info, actions);
        card.appendChild(topRow);

        const progressBar = createProgress({ value: dl.progress });
        card.appendChild(progressBar.el);
        downloadWidgets.set(model.id, { progressBar, badgeEl });
      } else if (model.present && model.verified !== false) {
        actions.appendChild(createBadge(i18n.t('settings.modelInstalled'), 'success'));
        if (opts.helper?.deleteModel && helperReachable) {
          actions.appendChild(
            createIconButton({
              icon: 'trash',
              ariaLabel: i18n.t('common.delete'),
              onClick: () => void removeModel(model.id),
            }).el,
          );
        }
        topRow.append(info, actions);
        card.appendChild(topRow);
      } else {
        const isCorrupted = model.present && model.verified === false;
        actions.appendChild(
          createBadge(
            isCorrupted ? i18n.t('settings.modelCorrupted') : i18n.t('settings.modelMissing'),
            isCorrupted ? 'error' : 'warn',
          ),
        );
        if (opts.helper) {
          actions.appendChild(
            createButton({
              icon: 'download',
              label: i18n.t('notice.download'),
              variant: 'primary',
              onClick: () => void startModelDownload(model.id),
            }).el,
          );
          if (opts.pickModelFile) {
            actions.appendChild(
              createButton({
                icon: 'upload',
                label: i18n.t('notice.importFile'),
                variant: 'ghost',
                onClick: () => void importModelFile(model.id),
              }).el,
            );
          }
        }
        topRow.append(info, actions);
        card.appendChild(topRow);
      }

      listEl.appendChild(card);
    }

    modelsSectionEl.appendChild(listEl);

    if (opts.paths?.modelsDir) {
      const pathEl = document.createElement('div');
      pathEl.className = 'tx-caption tx-mono tx-settings__path';
      pathEl.textContent = `${i18n.t('settings.modelsFolder')}: ${opts.paths.modelsDir}`;
      modelsSectionEl.appendChild(pathEl);
    }
  };

  const renderBody = (): void => {
    const cur: AppSettings = settings.all();
    content.innerHTML = '';
    modelsSectionEl = null;

    if (activeSection === 'general') {
      const langSel = createSelect({
        ariaLabel: i18n.t('settings.language'),
        value: cur.ui.language,
        options: [
          { value: 'auto', label: i18n.t('settings.languageAuto') },
          { value: 'en', label: 'English' },
          { value: 'pl', label: 'Polski' },
        ],
        onChange: (v) => void settings.set('ui.language', v),
      });
      content.appendChild(makeRow(i18n.t('settings.language'), langSel.el));

      const busySeg = createSegmented<'off' | 'banner' | 'glow'>({
        value: cur.ui.busyIndicator,
        options: [
          { value: 'off', label: i18n.t('settings.busyOff') },
          { value: 'banner', label: i18n.t('settings.busyBanner') },
          { value: 'glow', label: i18n.t('settings.busyGlow') },
        ],
        onChange: (v) => void settings.set('ui.busyIndicator', v),
      });
      content.appendChild(makeRow(i18n.t('settings.busyIndicator'), busySeg.el));

      const densitySeg = createSegmented<'compact' | 'comfortable'>({
        value: cur.ui.density,
        options: [
          { value: 'compact', label: i18n.t('settings.densityCompact') },
          { value: 'comfortable', label: i18n.t('settings.densityComfortable') },
        ],
        onChange: (v) => void settings.set('ui.density', v),
      });
      content.appendChild(makeRow(i18n.t('settings.density'), densitySeg.el));

      content.appendChild(
        createToggle({
          label: i18n.t('settings.reduceMotion'),
          checked: cur.ui.reduceMotion,
          onChange: (v) => void settings.set('ui.reduceMotion', v),
        }).el,
      );

      content.appendChild(
        createToggle({
          label: i18n.t('settings.uiConfirmDestructive'),
          checked: cur.ui.confirmDestructive,
          onChange: (v) => void settings.set('ui.confirmDestructive', v),
        }).el,
      );

      if (opts.onResetLayout) {
        const divider = document.createElement('div');
        divider.className = 'tx-settings__divider';
        content.appendChild(divider);
        content.appendChild(
          createButton({
            label: i18n.t('shell.resetTabs'),
            variant: 'secondary',
            onClick: () => opts.onResetLayout?.(),
          }).el,
        );
      }
    } else if (activeSection === 'models') {
      const modelSeg = createSegmented<'fast' | 'precise'>({
        value: cur.transcription.model,
        options: [
          { value: 'fast', label: i18n.t('transcribe.modelFast') },
          { value: 'precise', label: i18n.t('transcribe.modelPrecise') },
        ],
        onChange: (v) => void settings.set('transcription.model', v),
      });
      content.appendChild(makeRow(i18n.t('transcribe.model'), modelSeg.el));

      const devSeg = createSegmented<'auto' | 'cpu' | 'gpu'>({
        value: cur.helper.device,
        options: [
          { value: 'auto', label: 'Auto' },
          { value: 'gpu', label: 'GPU' },
          { value: 'cpu', label: 'CPU' },
        ],
        onChange: (v) => void settings.set('helper.device', v),
      });
      content.appendChild(makeRow(i18n.t('settings.helperDevice'), devSeg.el));

      content.appendChild(
        createToggle({
          label: i18n.t('settings.helperAutoStart'),
          checked: cur.helper.autoStart,
          onChange: (v) => void settings.set('helper.autoStart', v),
        }).el,
      );
      content.appendChild(
        createToggle({
          label: i18n.t('settings.vad'),
          checked: cur.transcription.vad,
          onChange: (v) => void settings.set('transcription.vad', v),
        }).el,
      );

      if (opts.helper || (opts.fs && opts.paths)) {
        const divider = document.createElement('div');
        divider.className = 'tx-settings__divider';
        content.appendChild(divider);

        modelsSectionEl = document.createElement('div');
        modelsSectionEl.className = 'tx-col';
        content.appendChild(modelsSectionEl);

        if (modelsList === null && !modelsLoading) {
          void checkModels();
        } else {
          renderModelsSection();
        }
      }
    } else if (activeSection === 'mcp') {
      content.appendChild(
        createToggle({
          label: i18n.t('settings.mcpEnable'),
          checked: cur.mcp.enabled,
          onChange: (v) => void settings.set('mcp.enabled', v),
        }).el,
      );

      const permSeg = createSegmented<'read' | 'edit' | 'full'>({
        value: cur.mcp.permission,
        accent: true,
        options: [
          { value: 'read', label: i18n.t('settings.mcpPermRead') },
          { value: 'edit', label: i18n.t('settings.mcpPermEdit') },
          { value: 'full', label: i18n.t('settings.mcpPermFull') },
        ],
        onChange: (v) => void settings.set('mcp.permission', v),
      });
      content.appendChild(makeRow(i18n.t('settings.mcpPermission'), permSeg.el));

      content.appendChild(
        createToggle({
          label: i18n.t('settings.mcpConfirmDestructive'),
          checked: cur.mcp.confirmDestructive,
          onChange: (v) => void settings.set('mcp.confirmDestructive', v),
        }).el,
      );

      content.appendChild(
        createToggle({
          label: i18n.t('settings.mcpAllowFrames'),
          checked: cur.mcp.allowFrames,
          onChange: (v) => void settings.set('mcp.allowFrames', v),
        }).el,
      );

      const snippet = buildClaudeCodeSnippet(opts.platform, opts.extensionRoot);
      const codeBox = document.createElement('div');
      codeBox.className = 'tx-card tx-col';
      const title = document.createElement('div');
      title.className = 'tx-settings__section-title';
      title.textContent = i18n.t('settings.mcpCommand');
      const pre = document.createElement('code');
      pre.className = 'tx-mono tx-caption';
      pre.style.wordBreak = 'break-all';
      pre.textContent = snippet;
      const copyBtn = createButton({
        label: i18n.t('common.copy'),
        variant: 'secondary',
        onClick: () => {
          void copyTextToClipboard(snippet)
            .then(() => toast.success(i18n.t('common.copied')))
            .catch(() => {});
        },
      });
      codeBox.append(title, pre, copyBtn.el);
      content.appendChild(codeBox);

      const approved = opts.getApprovedClients?.() ?? busMcpClients ?? [];
      if (approved.length > 0) {
        const clientBox = document.createElement('div');
        clientBox.className = 'tx-card tx-col';
        for (const name of approved) {
          const r = document.createElement('div');
          r.className = 'tx-row tx-row--between';
          const n = document.createElement('span');
          n.textContent = name;
          const rev = createButton({
            label: i18n.t('common.revoke'),
            variant: 'danger',
            onClick: () =>
              void opts.onRevokeClient
                ?.(name)
                .then(() => renderBody())
                .catch(() => {}),
          });
          r.append(n, rev.el);
          clientBox.appendChild(r);
        }
        content.appendChild(clientBox);
      }

      const logEntries = opts.getMcpActivity?.() ?? busMcpActivity ?? [];
      if (logEntries.length > 0) {
        const logTitle = document.createElement('div');
        logTitle.className = 'tx-settings__section-title';
        logTitle.textContent = i18n.t('settings.mcpActivityLog');
        content.appendChild(logTitle);
        for (const entry of logEntries.slice(-10).reverse()) {
          const r = document.createElement('div');
          r.className = 'tx-row tx-row--between tx-caption';
          const txt = document.createElement('span');
          txt.textContent = `${entry.clientName} · ${entry.tool} — ${entry.summary}`;
          r.appendChild(txt);
          if (entry.undoable && opts.onUndoMcpEntry) {
            r.appendChild(
              createButton({
                label: i18n.t('common.undo'),
                variant: 'ghost',
                onClick: () =>
                  void opts.onUndoMcpEntry
                    ?.(entry.id)
                    .then(() => renderBody())
                    .catch(() => {}),
              }).el,
            );
          }
          content.appendChild(r);
        }
      }
    } else if (activeSection === 'paths') {
      const modeSeg = createSegmented<'project' | 'cache'>({
        value: cur.paths.mediaFolderMode,
        options: [
          { value: 'project', label: i18n.t('settings.pathsProject') },
          { value: 'cache', label: i18n.t('settings.pathsCache') },
        ],
        onChange: (v) => void settings.set('paths.mediaFolderMode', v),
      });
      content.appendChild(makeRow(i18n.t('settings.pathsMediaFolder'), modeSeg.el));

      content.appendChild(
        createToggle({
          label: i18n.t('timer.streamerMode'),
          checked: cur.privacy.streamerMode,
          onChange: (v) => void settings.set('privacy.streamerMode', v),
        }).el,
      );
    } else {
      const p = document.createElement('p');
      p.textContent = i18n.t('app.privacyStatement');
      const p2 = document.createElement('p');
      p2.className = 'tx-caption';
      p2.textContent = `${i18n.t('app.name')} ${i18n.t('app.version', { version: '1.0.0' })} · Premiere Pro 2025+ · Whisper.cpp + Silero VAD v5 + MCP`;
      content.append(p, p2);
    }
  };

  renderBody();

  const footer = document.createElement('div');
  const closeBtn = createButton({
    label: i18n.t('common.close'),
    variant: 'primary',
    onClick: () => modal.close(),
  });
  footer.appendChild(closeBtn.el);

  let unsubSettingsUi: (() => void) | null = null;
  let unsubBusActivity: (() => void) | null = null;
  let unsubBusClients: (() => void) | null = null;

  const modal = openModal({
    title: i18n.t('common.settings'),
    body: root,
    footer,
    closeLabel: i18n.t('common.close'),
    onClose: () => {
      modalClosed = true;
      unsubSettingsUi?.();
      unsubBusActivity?.();
      unsubBusClients?.();
      downloadTracker?.listeners.delete(onDownloadUpdate);
      downloadWidgets.clear();
      opts.onClose?.();
    },
  });

  const applyLocale = (next: I18n): void => {
    if (modalClosed || next.locale === i18n.locale) return;
    i18n = next;
    modal.setTitle(i18n.t('common.settings'), i18n.t('common.close'));
    nav.update({ options: buildNavOptions(), value: activeSection });
    closeBtn.update({ label: i18n.t('common.close') });
    renderBody();
  };

  const refreshMcp = (): void => {
    if (!modalClosed && activeSection === 'mcp') {
      renderBody();
    }
  };

  unsubSettingsUi = settings.subscribe('ui', (s) => {
    if (modalClosed) return;
    const nextI18n = opts.resolveI18n
      ? opts.resolveI18n()
      : createI18n(
          resolveLocale(s.ui.language, [typeof navigator !== 'undefined' ? navigator.language : undefined]),
        );
    applyLocale(nextI18n);
  });

  if (opts.bus) {
    unsubBusActivity = opts.bus.on('com.texther.mcp.activity.changed', ({ entries }) => {
      busMcpActivity = entries;
      refreshMcp();
    });
    unsubBusClients = opts.bus.on('com.texther.mcp.clients.changed', ({ clients }) => {
      busMcpClients = clients;
      refreshMcp();
    });
  }

  const selectSection = (section: SettingsSection): void => {
    if (modalClosed) return;
    activeSection = section;
    nav.update({ options: buildNavOptions(), value: activeSection });
    renderBody();
  };

  return {
    close: () => modal.close(),
    focus: () => {
      const firstFocusable = modal.el.querySelector<HTMLElement>('button, select, input');
      firstFocusable?.focus();
    },
    selectSection,
    setI18n: applyLocale,
    refreshMcp,
  };
}
