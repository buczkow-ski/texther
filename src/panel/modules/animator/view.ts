// spec: FEATURES §15-§18 (Animator tab DOM view: Ease, Ramp, Anchor, Transfer)
import { type AnchorPreset9 } from '../../../core/anchor/compensate';
import { type AnimatorTab } from '../../../core/model/ids';
import { type RampPresetId } from '../../../core/ramp/presets';
import { createCurveEditor } from '../../components/canvases';
import { createButton, createSegmented, createSlider, createToggle } from '../../components/controls';
import { createSelect } from '../../components/overlays';
import { type I18n } from '../../i18n/index';
import { type AnimatorController } from './controller';

const ANCHOR_GRID: readonly AnchorPreset9[] = [
  'top-left',
  'top-center',
  'top-right',
  'middle-left',
  'center',
  'middle-right',
  'bottom-left',
  'bottom-center',
  'bottom-right',
];

export function renderAnimatorView(
  container: HTMLElement,
  ctrl: AnimatorController,
  i18n: I18n,
): void {
  const s = ctrl.getState();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-animator';

  root.appendChild(
    createSegmented<AnimatorTab>({
      value: s.subtab,
      accent: true,
      options: [
        { value: 'ease', label: i18n.t('animator.ease') },
        { value: 'ramp', label: i18n.t('animator.ramp') },
        { value: 'anchor', label: i18n.t('animator.anchor') },
        { value: 'transfer', label: i18n.t('animator.transfer') },
      ],
      onChange: (subtab) => ctrl.dispatch({ type: 'setSubtab', subtab }),
    }).el,
  );

  const card = document.createElement('div');
  card.className = 'tx-card tx-col';

  if (s.subtab === 'ease') {
    card.appendChild(
      createCurveEditor({
        bezier: s.curve,
        onChange: (curve) => ctrl.dispatch({ type: 'setCurve', curve }),
      }).el,
    );
    card.appendChild(
      createSegmented<'1f' | '2f' | 'adaptive'>({
        value: s.density,
        options: [
          { value: '1f', label: '1f' },
          { value: '2f', label: '2f' },
          { value: 'adaptive', label: i18n.t('animator.adaptive') },
        ],
        onChange: (density) => ctrl.dispatch({ type: 'setDensity', density }),
      }).el,
    );
    card.appendChild(
      createButton({
        label: i18n.t('animator.applyEase'),
        variant: 'primary',
        loading: s.busy,
        onClick: () => {
          void ctrl.applyEase().catch(() => {});
        },
      }).el,
    );
  } else if (s.subtab === 'ramp') {
    card.appendChild(
      createSelect({
        ariaLabel: i18n.t('animator.ramp'),
        value: s.rampPreset,
        options: [
          { value: 'hit', label: i18n.t('animator.rampHit') },
          { value: 'slow-mo', label: i18n.t('animator.rampSlowMo') },
          { value: 'speed-up', label: i18n.t('animator.rampSpeedUp') },
          { value: 'slow-down', label: i18n.t('animator.rampSlowDown') },
          { value: 'burst', label: i18n.t('animator.rampBurst') },
        ],
        onChange: (preset) => ctrl.dispatch({ type: 'setRampPreset', preset: preset as RampPresetId }),
      }).el,
    );
    card.appendChild(
      createSlider({
        label: i18n.t('animator.intensity'),
        min: 0.5,
        max: 2,
        step: 0.1,
        value: s.rampIntensity,
        unit: '×',
        onChange: (intensity) => ctrl.dispatch({ type: 'setRampIntensity', intensity }),
      }).el,
    );
    card.appendChild(
      createButton({
        label: i18n.t('animator.applyRamp'),
        variant: 'primary',
        loading: s.busy,
        onClick: () => {
          void ctrl.applyRamp().catch(() => {});
        },
      }).el,
    );
  } else if (s.subtab === 'anchor') {
    const grid = document.createElement('div');
    grid.className = 'tx-tool-animator__anchor-grid';
    for (const preset of ANCHOR_GRID) {
      const b = createButton({
        label: preset === s.anchorPreset ? '●' : '○',
        ariaLabel: preset,
        variant: preset === s.anchorPreset ? 'primary' : 'secondary',
        onClick: () => ctrl.dispatch({ type: 'setAnchorPreset', preset }),
      });
      grid.appendChild(b.el);
    }
    card.appendChild(grid);
    card.appendChild(
      createButton({
        label: i18n.t('animator.applyAnchor'),
        variant: 'primary',
        loading: s.busy,
        onClick: () => {
          void ctrl.applyAnchor().catch(() => {});
        },
      }).el,
    );
  } else {
    card.appendChild(
      createSlider({
        label: i18n.t('animator.shutterAngle'),
        min: 0,
        max: 360,
        step: 15,
        value: s.shutterAngle,
        unit: '°',
        onChange: (angle) => ctrl.dispatch({ type: 'setShutterAngle', angle }),
      }).el,
    );
    card.appendChild(
      createToggle({
        label: i18n.t('animator.resetMotion'),
        checked: s.resetMotion,
        onChange: (value) => ctrl.dispatch({ type: 'setResetMotion', value }),
      }).el,
    );
    card.appendChild(
      createButton({
        label: i18n.t('animator.applyTransfer'),
        variant: 'primary',
        loading: s.busy,
        onClick: () => {
          void ctrl.applyTransfer().catch(() => {});
        },
      }).el,
    );
  }

  root.appendChild(card);
  container.appendChild(root);
}
