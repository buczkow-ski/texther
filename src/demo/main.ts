// spec: ARCHITECTURE §8.1, PLAN Phase 3 (Browser Demo Harness with Mock Premiere Timeline + Effect Controls + Simulators)
import '../panel/styles/tokens.css';
import '../panel/styles/base.css';
import '../panel/styles/components.css';
import '../panel/styles/shell.css';
import '../panel/modules/text-animate/text-animate.css';
import '../panel/modules/transcribe/transcribe.css';
import '../panel/modules/library/library.css';
import '../panel/modules/search/search.css';
import '../panel/modules/cut-silence/cut-silence.css';
import '../panel/modules/censor/censor.css';
import '../panel/modules/paste/paste.css';
import '../panel/modules/timer/timer.css';
import '../panel/modules/notes/notes.css';
import '../panel/modules/scanner/scanner.css';
import '../panel/modules/tracker/tracker.css';
import '../panel/modules/zoom/zoom.css';
import '../panel/modules/animator/animator.css';

import jsxBundle from '../../dist/cep/jsx/texther.jsx?raw';
import { createMockBridge } from '../bridge/index';
import { type MockScenario } from '../bridge/mock/ppro-dom/index';
import emptyScenario from '../bridge/mock/scenarios/empty.json';
import keyframesScenario from '../bridge/mock/scenarios/keyframes.json';
import podcastScenario from '../bridge/mock/scenarios/podcast-2cam.json';
import qaScenario from '../bridge/mock/scenarios/qa-problems.json';
import reelsScenario from '../bridge/mock/scenarios/reels-vertical.json';
import { bootBackgroundApp, type BackgroundAppHandle } from '../background/main';
import { mountPanelApp, type PanelAppHandle } from '../panel/app';
import { createButton } from '../panel/components/controls';
import { createSelect } from '../panel/components/overlays';

const SCENARIOS: Record<string, MockScenario> = {
  'podcast-2cam': podcastScenario as unknown as MockScenario,
  'reels-vertical': reelsScenario as unknown as MockScenario,
  'qa-problems': qaScenario as unknown as MockScenario,
  keyframes: keyframesScenario as unknown as MockScenario,
  empty: emptyScenario as unknown as MockScenario,
};

async function bootDemo(): Promise<void> {
  const root = document.getElementById('demo-root');
  if (!root) return;

  root.style.display = 'grid';
  root.style.gridTemplateColumns = '440px 1fr';
  root.style.width = '100vw';
  root.style.height = '100vh';
  root.style.background = 'var(--tx-bg-0)';

  const leftPane = document.createElement('div');
  leftPane.style.borderRight = '1px solid var(--tx-border-2)';
  leftPane.style.height = '100%';
  leftPane.style.overflow = 'hidden';

  const rightPane = document.createElement('div');
  rightPane.className = 'tx-col';
  rightPane.style.padding = 'var(--tx-space-5)';
  rightPane.style.overflow = 'auto';

  const toolbar = document.createElement('div');
  toolbar.className = 'tx-row tx-row--between';

  const title = document.createElement('h1');
  title.className = 'tx-title';
  title.textContent = 'Mock Premiere Pro 2025 (Texther Demo)';

  let activeScenarioKey = 'podcast-2cam';
  let currentApp: PanelAppHandle | null = null;
  let currentBg: BackgroundAppHandle | null = null;

  const timelineCanvas = document.createElement('canvas');
  timelineCanvas.width = 760;
  timelineCanvas.height = 240;
  timelineCanvas.style.width = '100%';
  timelineCanvas.style.height = '240px';
  timelineCanvas.style.background = 'var(--tx-bg-1)';
  timelineCanvas.style.border = '1px solid var(--tx-border-1)';
  timelineCanvas.style.borderRadius = 'var(--tx-radius-m)';

  const inspector = document.createElement('pre');
  inspector.className = 'tx-card tx-mono tx-caption';
  inspector.style.whiteSpace = 'pre-wrap';
  inspector.style.flex = '1';
  inspector.style.overflow = 'auto';

  const simRow = document.createElement('div');
  simRow.className = 'tx-row';

  const loadScenario = async (key: string): Promise<void> => {
    currentBg?.destroy();
    currentApp?.destroy();
    activeScenarioKey = key;
    const scenario = SCENARIOS[key] ?? SCENARIOS['podcast-2cam']!;
    const bridge = await createMockBridge({
      bundleSource: jsxBundle,
      scenario,
      useLocalStorage: false,
      useBroadcastChannel: false,
    });

    const params = new URLSearchParams(window.location.search);
    const uiLocale = params.get('lang') ?? navigator.language ?? 'en_US';
    bridge.env.uiLocale = uiLocale;
    currentApp = await mountPanelApp({
      rootEl: leftPane,
      host: bridge.host,
      helper: bridge.helper,
      store: bridge.store,
      fs: bridge.fs,
      paths: bridge.paths,
      bus: bridge.bus,
      platform: 'win',
      hostUiLocale: uiLocale,
      pseudoLocale: params.get('pseudo') === '1',
    });
    currentBg = await bootBackgroundApp(bridge);

    const drawTimeline = async (): Promise<void> => {
      const snap = await bridge.host.call('sequence.snapshot', { components: true, markers: true });
      const ctx = timelineCanvas.getContext('2d');
      if (!ctx) return;
      ctx.clearRect(0, 0, timelineCanvas.width, timelineCanvas.height);
      if (!snap) {
        inspector.textContent = 'No active sequence.';
        return;
      }

      const endTicks = Number(BigInt(snap.sequence.endTicks || '1'));
      const scale = timelineCanvas.width / Math.max(1, endTicks);

      snap.videoTracks.forEach((tr, i) => {
        const y = 20 + i * 32;
        ctx.fillStyle = '#2d2d2d';
        ctx.fillRect(0, y, timelineCanvas.width, 24);
        for (const clip of tr.clips) {
          const x = Number(BigInt(clip.startTicks)) * scale;
          const w = Math.max(4, (Number(BigInt(clip.endTicks)) - Number(BigInt(clip.startTicks))) * scale);
          ctx.fillStyle = clip.selected ? '#f59e0b' : '#3b82f6';
          ctx.fillRect(x, y + 2, w, 20);
        }
      });

      snap.audioTracks.forEach((tr, i) => {
        const y = 120 + i * 32;
        ctx.fillStyle = '#242424';
        ctx.fillRect(0, y, timelineCanvas.width, 24);
        for (const clip of tr.clips) {
          const x = Number(BigInt(clip.startTicks)) * scale;
          const w = Math.max(4, (Number(BigInt(clip.endTicks)) - Number(BigInt(clip.startTicks))) * scale);
          ctx.fillStyle = clip.disabled ? '#525252' : '#22c55e';
          ctx.fillRect(x, y + 2, w, 20);
        }
      });

      const playX = Number(BigInt(snap.playheadTicks)) * scale;
      ctx.strokeStyle = '#ef4444';
      ctx.beginPath();
      ctx.moveTo(playX, 0);
      ctx.lineTo(playX, timelineCanvas.height);
      ctx.stroke();

      inspector.textContent = JSON.stringify(
        {
          sequence: snap.sequence.name,
          resolution: `${snap.sequence.width}x${snap.sequence.height}`,
          videoTracks: snap.videoTracks.length,
          audioTracks: snap.audioTracks.length,
          markers: snap.markers?.length ?? 0,
          playheadTicks: snap.playheadTicks,
        },
        null,
        2,
      );
    };

    simRow.innerHTML = '';
    simRow.append(
      createButton({ label: 'Refresh timeline', variant: 'secondary', onClick: () => void drawTimeline() }).el,
      createButton({
        label: 'Simulate hotkey (SearchBar)',
        variant: 'secondary',
        onClick: () => bridge.bus.emit('com.texther.searchbar.open', {}),
      }).el,
      createButton({
        label: 'Simulate texther:// deep link',
        variant: 'secondary',
        onClick: () =>
          bridge.bus.emit('com.texther.helper.event', {
            type: 'deeplink',
            url: 'texther://v1/tool/scanner',
          }),
      }).el,
    );

    await drawTimeline();
  };

  const scenarioSelect = createSelect({
    ariaLabel: 'Scenario',
    value: activeScenarioKey,
    options: Object.keys(SCENARIOS).map((k) => ({ value: k, label: k })),
    onChange: (val) => void loadScenario(val),
  });

  toolbar.append(title, scenarioSelect.el);
  rightPane.append(toolbar, simRow, timelineCanvas, inspector);
  root.append(leftPane, rightPane);

  await loadScenario(activeScenarioKey);
}

void bootDemo();
