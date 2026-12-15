// spec: FEATURES §0.6, LOCALIZATION §2.5 (First-launch onboarding modal prompting installation of all 3 offline AI models)
import { type HelperApi } from '../../bridge/helper-api';
import { type ModelId } from '../../bridge/helper-types';
import { type AppPaths, type FileSystem } from '../../bridge/storage/types';
import { createBadge, createButton } from '../components/controls';
import { openModal } from '../components/overlays';
import { type I18n } from '../i18n/index';

export type FirstRunModalHandle = ReturnType<typeof openModal>;

export interface RequiredModelSpec {
  readonly id: ModelId;
  readonly titleKey?: string;
  readonly fallbackTitle: string;
  readonly file: string;
  readonly sizeLabel: string;
}

export const REQUIRED_ONBOARDING_MODELS: readonly RequiredModelSpec[] = [
  {
    id: 'whisper-large-v3-turbo-q5_0',
    titleKey: 'transcribe.modelFast',
    fallbackTitle: 'Fast (large-v3-turbo)',
    file: 'ggml-large-v3-turbo-q5_0.bin',
    sizeLabel: '~547 MB',
  },
  {
    id: 'whisper-large-v3-q5_0',
    titleKey: 'transcribe.modelPrecise',
    fallbackTitle: 'Precise (large-v3)',
    file: 'ggml-large-v3-q5_0.bin',
    sizeLabel: '~1.01 GB',
  },
  {
    id: 'silero-vad-v5.1.2',
    fallbackTitle: 'Silero VAD v5.1.2',
    file: 'ggml-silero-v5.1.2.bin',
    sizeLabel: '~0.9 MB',
  },
];

export async function checkMissingOnboardingModels(opts: {
  helper: HelperApi;
  fs: FileSystem;
  paths: AppPaths;
}): Promise<ModelId[]> {
  const presentIds = new Set<ModelId>();

  if (opts.helper.status().state === 'ready') {
    try {
      const list = await opts.helper.models();
      for (const m of list) {
        if (m.present) presentIds.add(m.id);
      }
      return REQUIRED_ONBOARDING_MODELS.filter((m) => !presentIds.has(m.id)).map((m) => m.id);
    } catch {
      // Fall back to direct filesystem probe when helper query fails
    }
  }

  for (const m of REQUIRED_ONBOARDING_MODELS) {
    try {
      const st = await opts.fs.stat(opts.fs.join(opts.paths.modelsDir, m.file));
      if (st && !st.isDirectory && st.size > 0) {
        presentIds.add(m.id);
      }
    } catch {
      // Treat unreadable model file as missing
    }
  }

  return REQUIRED_ONBOARDING_MODELS.filter((m) => !presentIds.has(m.id)).map((m) => m.id);
}

export interface FirstRunModelsModalOptions {
  i18n: I18n;
  missingModelIds: readonly ModelId[];
  onGoToModels: () => void;
  onDismiss: () => void;
}

export function openFirstRunModelsModal(opts: FirstRunModelsModalOptions): FirstRunModalHandle {
  const { i18n } = opts;
  const missingSet = new Set<ModelId>(opts.missingModelIds);
  let handled = false;

  const body = document.createElement('div');
  body.className = 'tx-col';

  const intro = document.createElement('p');
  intro.textContent = i18n.t('onboarding.modelsBody');
  body.appendChild(intro);

  const list = document.createElement('div');
  list.className = 'tx-col';
  for (const m of REQUIRED_ONBOARDING_MODELS) {
    const row = document.createElement('div');
    row.className = 'tx-row tx-row--between tx-settings__row';
    const left = document.createElement('div');
    left.className = 'tx-col';
    const name = document.createElement('span');
    name.className = 'tx-label';
    name.textContent = m.titleKey ? i18n.t(m.titleKey) : m.fallbackTitle;
    const sub = document.createElement('span');
    sub.className = 'tx-caption';
    sub.textContent = `${m.file} · ${m.sizeLabel}`;
    left.append(name, sub);

    const installed = !missingSet.has(m.id);
    const badge = createBadge(
      installed ? i18n.t('settings.modelInstalled') : i18n.t('settings.modelMissing'),
      installed ? 'success' : 'warn',
    );
    row.append(left, badge);
    list.appendChild(row);
  }
  body.appendChild(list);

  const note = document.createElement('p');
  note.className = 'tx-caption';
  note.textContent = i18n.t('onboarding.modelsNote');
  body.appendChild(note);

  const footer = document.createElement('div');
  const laterBtn = createButton({
    label: i18n.t('onboarding.later'),
    variant: 'ghost',
    onClick: () => {
      if (handled) return;
      handled = true;
      modal.close();
      opts.onDismiss();
    },
  });
  const goBtn = createButton({
    label: i18n.t('onboarding.goToModels'),
    variant: 'primary',
    onClick: () => {
      if (handled) return;
      handled = true;
      modal.close();
      opts.onGoToModels();
    },
  });
  footer.append(laterBtn.el, goBtn.el);

  const modal = openModal({
    title: i18n.t('onboarding.modelsTitle'),
    body,
    footer,
    closeLabel: i18n.t('common.close'),
    onClose: () => {
      if (handled) return;
      handled = true;
      opts.onDismiss();
    },
  });

  modal.el.dataset['onboardingModal'] = 'models';
  return modal;
}
