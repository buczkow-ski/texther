// spec: ARCHITECTURE §2, §8 (Panel extension entrypoint — production CEP vs Demo/Mock mode)
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/shell.css';
import './modules/text-animate/text-animate.css';
import './modules/transcribe/transcribe.css';
import './modules/library/library.css';
import './modules/search/search.css';
import './modules/cut-silence/cut-silence.css';
import './modules/censor/censor.css';
import './modules/paste/paste.css';
import './modules/timer/timer.css';
import './modules/notes/notes.css';
import './modules/scanner/scanner.css';
import './modules/tracker/tracker.css';
import './modules/zoom/zoom.css';
import './modules/animator/animator.css';

import { createCepBridge, isCepEnvironment } from '../bridge/cep-bridge';
import { mountPanelApp } from './app';

async function boot(): Promise<void> {
  const rootEl = document.getElementById('app');
  if (!rootEl) return;

  const params = new URLSearchParams(window.location.search);
  const pseudo = params.get('pseudo') === '1';

  if (isCepEnvironment() && params.get('mode') !== 'mock') {
    const bridge = createCepBridge();
    await mountPanelApp({
      rootEl,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: bridge.env.platform,
      hostUiLocale: bridge.env.uiLocale,
      pseudoLocale: pseudo,
      pickModelFile: async (title) => {
        const files = await bridge.dialogs.openFile({
          title,
          extensions: ['bin'],
          allowMultiple: false,
        });
        return files[0] ?? null;
      },
    });
    return;
  }

  if (__TEXTHER_DEMO__) {
    const [{ createMockBridge }, { default: scenario }, { default: jsxBundle }] = await Promise.all([
      import('../bridge/index'),
      import('../bridge/mock/scenarios/podcast-2cam.json'),
      import('../../dist/cep/jsx/texther.jsx?raw'),
    ]);
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario: scenario as never,
      useLocalStorage: true,
      useBroadcastChannel: true,
    });
    await mountPanelApp({
      rootEl,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: bridge.env.platform,
      hostUiLocale: navigator.language || 'en_US',
      pseudoLocale: pseudo,
    });
  }
}

void boot().catch((err: unknown) => {
  const rootEl = document.getElementById('app');
  if (!rootEl) return;
  const msg = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
  const pre = document.createElement('pre');
  pre.className = 'tx-card tx-mono tx-caption';
  pre.style.margin = '12px';
  pre.style.whiteSpace = 'pre-wrap';
  pre.textContent = `Texther boot error:\n${msg}`;
  rootEl.innerHTML = '';
  rootEl.appendChild(pre);
});
