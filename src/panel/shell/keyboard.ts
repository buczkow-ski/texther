// spec: UI_DESIGN §7 (Panel-scoped keyboard shortcuts: Ctrl+K, Ctrl+Z/Shift+Z, Ctrl+,, Ctrl+1..9)
export interface PanelKeyboardHandlers {
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSelectTabIndex: (idx: number) => void;
}

export function attachPanelKeyboard(handlers: PanelKeyboardHandlers, target: Window = window): () => void {
  const onKeyDown = (ev: KeyboardEvent): void => {
    const mod = ev.ctrlKey || ev.metaKey;
    if (!mod) return;

    const el = ev.target as HTMLElement | null;
    const isInput =
      el?.tagName === 'INPUT' || el?.tagName === 'TEXTAREA' || el?.tagName === 'SELECT' || el?.isContentEditable;

    const k = ev.key.toLowerCase();
    if (k === 'k') {
      ev.preventDefault();
      handlers.onOpenSearch();
      return;
    }
    if (k === ',') {
      ev.preventDefault();
      handlers.onOpenSettings();
      return;
    }
    if (isInput) return;

    if (k === 'z' && !ev.shiftKey) {
      ev.preventDefault();
      handlers.onUndo();
    } else if ((k === 'z' && ev.shiftKey) || k === 'y') {
      ev.preventDefault();
      handlers.onRedo();
    } else if (ev.key >= '1' && ev.key <= '9') {
      ev.preventDefault();
      handlers.onSelectTabIndex(Number(ev.key) - 1);
    }
  };

  target.addEventListener('keydown', onKeyDown);
  return () => target.removeEventListener('keydown', onKeyDown);
}
