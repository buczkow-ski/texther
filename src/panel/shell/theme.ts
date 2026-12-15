// spec: UI_DESIGN §2, FEATURES §P.1 (Premiere dark-mode theme synchronization, density, reduce-motion)
import { getCsInterface } from '../../bridge/cep-bridge';
import { type AppSettings } from '../../core/settings/schema';

export function applyThemeFromSettings(settings: AppSettings, root: HTMLElement = document.documentElement): void {
  root.dataset['density'] = settings.ui.density;
  root.dataset['reduceMotion'] = String(settings.ui.reduceMotion);
}

export function computeSurfaceBrightness(r: number, g: number, b: number): 'darkest' | 'dark' | 'medium' {
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (lum < 34) return 'darkest';
  if (lum < 60) return 'dark';
  return 'medium';
}

export function syncPremiereTheme(root: HTMLElement = document.documentElement): () => void {
  const applySkin = (): void => {
    const cs = getCsInterface();
    if (!cs) {
      root.dataset['pproTheme'] = 'darkest';
      return;
    }
    const env = cs.getHostEnvironment();
    const bg = env.appSkinInfo?.panelBackgroundColor?.color;
    if (bg) {
      root.dataset['pproTheme'] = computeSurfaceBrightness(bg.red, bg.green, bg.blue);
    } else {
      root.dataset['pproTheme'] = 'darkest';
    }
  };

  applySkin();

  const cs = getCsInterface();
  if (!cs) return () => {};
  const listener = (): void => applySkin();
  cs.addEventListener('com.adobe.csxs.events.ThemeColorChanged', listener);
  return () => cs.removeEventListener('com.adobe.csxs.events.ThemeColorChanged', listener);
}
