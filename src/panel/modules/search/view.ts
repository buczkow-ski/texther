// spec: FEATURES §7 (SearchBar, Shortcuts, Macros, Deep Links DOM view — preserves input focus across updates)
import {
  createButton,
  createSegmented,
  type ButtonProps,
  type ComponentHandle,
  type SegmentedProps,
} from '../../components/controls';
import {
  createSelect,
  createShortcutRecorder,
  type SelectProps,
  type ShortcutRecorderProps,
} from '../../components/overlays';
import { type I18n } from '../../i18n/index';
import { type SearchTabController } from './controller';
import { type SearchSubtab } from './state';

interface SearchViewRefs {
  ctrl: SearchTabController;
  root: HTMLDivElement;
  subtabSeg: ComponentHandle<SegmentedProps<SearchSubtab>>;
  // Palette
  paletteCard: HTMLDivElement;
  searchInput: HTMLInputElement;
  resultsWrap: HTMLDivElement;
  // Shortcuts
  shortcutsCard: HTMLDivElement;
  shortcutLabel: HTMLSpanElement;
  shortcutRec: ComponentHandle<ShortcutRecorderProps>;
  // Macros
  macrosCard: HTMLDivElement;
  macroNameInput: HTMLInputElement;
  macroStepSel: ComponentHandle<SelectProps>;
  newMacroBtn: ComponentHandle<ButtonProps>;
  macroListWrap: HTMLDivElement;
  // Deep Links
  deepLinksCard: HTMLDivElement;
  deepLinkLabel: HTMLSpanElement;
  deepLinkSel: ComponentHandle<SelectProps>;
  deepLinkCode: HTMLElement;
  copyLinkBtn: ComponentHandle<ButtonProps>;
}

const VIEW_REFS = new WeakMap<HTMLElement, SearchViewRefs>();

function mountSearchDom(container: HTMLElement, ctrl: SearchTabController, i18n: I18n): SearchViewRefs {
  const s = ctrl.getState();
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-search';

  const subtabSeg = createSegmented<SearchSubtab>({
    value: s.subtab,
    accent: true,
    options: [
      { value: 'palette', label: i18n.t('search.palette') },
      { value: 'shortcuts', label: i18n.t('search.shortcuts') },
      { value: 'macros', label: i18n.t('search.macros') },
      { value: 'deeplinks', label: i18n.t('search.deeplinks') },
    ],
    onChange: (subtab) => ctrl.dispatch({ type: 'setSubtab', subtab }),
  });

  // 1. Palette card (persistent input + dynamic results container)
  const paletteCard = document.createElement('div');
  paletteCard.className = 'tx-card tx-col';

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'tx-input';
  searchInput.addEventListener('input', () => {
    ctrl.dispatch({ type: 'setQuery', query: searchInput.value });
  });

  const resultsWrap = document.createElement('div');
  resultsWrap.className = 'tx-col tx-tool-search__results';
  paletteCard.append(searchInput, resultsWrap);

  // 2. Shortcuts card
  const shortcutsCard = document.createElement('div');
  shortcutsCard.className = 'tx-card tx-col';
  const shortcutLabel = document.createElement('span');
  shortcutLabel.className = 'tx-label';
  const shortcutRec = createShortcutRecorder({
    value: s.shortcutSearchbar,
    ariaLabel: i18n.t('search.shortcutSearchbar'),
    recordingLabel: i18n.t('shortcut.pressKeys'),
    onChange: (value) => {
      void ctrl.saveSearchbarShortcut(value).catch(() => {});
    },
  });
  shortcutsCard.append(shortcutLabel, shortcutRec.el);

  // 3. Macros card
  const macrosCard = document.createElement('div');
  macrosCard.className = 'tx-card tx-col';
  const macroNameInput = document.createElement('input');
  macroNameInput.type = 'text';
  macroNameInput.className = 'tx-input';
  macroNameInput.addEventListener('input', () => {
    ctrl.dispatch({ type: 'setMacroName', name: macroNameInput.value });
  });

  const macroStepSel = createSelect({
    options: ctrl.getStepCommandOptions(),
    value: s.macroStepCommandId,
    ariaLabel: i18n.t('search.macroStepCommand'),
    onChange: (commandId) => ctrl.dispatch({ type: 'setMacroStepCommandId', commandId }),
  });

  const newMacroBtn = createButton({
    label: i18n.t('search.newMacro'),
    variant: 'primary',
    onClick: () => {
      const cur = ctrl.getState();
      void ctrl.createMacro(cur.macroName, cur.macroStepCommandId).catch(() => {});
    },
  });

  const macroListWrap = document.createElement('div');
  macroListWrap.className = 'tx-col tx-tool-search__macros';
  macrosCard.append(macroNameInput, macroStepSel.el, newMacroBtn.el, macroListWrap);

  // 4. Deep Links card
  const deepLinksCard = document.createElement('div');
  deepLinksCard.className = 'tx-card tx-col';
  const deepLinkLabel = document.createElement('span');
  deepLinkLabel.className = 'tx-label';
  const deepLinkSel = createSelect({
    options: ctrl.getDeepLinkOptions(),
    value: s.deepLinkTarget,
    ariaLabel: i18n.t('search.deepLinkTarget'),
    onChange: (target) => {
      ctrl.selectDeepLinkTarget(target);
    },
  });
  const deepLinkCode = document.createElement('code');
  deepLinkCode.className = 'tx-mono tx-caption';
  const copyLinkBtn = createButton({
    label: i18n.t('search.copyLink'),
    variant: 'primary',
    onClick: () => {
      void ctrl.copyDeepLink().catch(() => {});
    },
  });
  deepLinksCard.append(deepLinkLabel, deepLinkSel.el, deepLinkCode, copyLinkBtn.el);

  root.append(subtabSeg.el, paletteCard, shortcutsCard, macrosCard, deepLinksCard);
  container.appendChild(root);

  const refs: SearchViewRefs = {
    ctrl,
    root,
    subtabSeg,
    paletteCard,
    searchInput,
    resultsWrap,
    shortcutsCard,
    shortcutLabel,
    shortcutRec,
    macrosCard,
    macroNameInput,
    macroStepSel,
    newMacroBtn,
    macroListWrap,
    deepLinksCard,
    deepLinkLabel,
    deepLinkSel,
    deepLinkCode,
    copyLinkBtn,
  };
  VIEW_REFS.set(container, refs);
  return refs;
}

export function renderSearchTabView(container: HTMLElement, ctrl: SearchTabController, i18n: I18n): void {
  const s = ctrl.getState();
  let refs = VIEW_REFS.get(container);
  if (!refs || refs.ctrl !== ctrl || !container.contains(refs.root)) {
    refs = mountSearchDom(container, ctrl, i18n);
  }

  refs.subtabSeg.update({
    value: s.subtab,
    options: [
      { value: 'palette', label: i18n.t('search.palette') },
      { value: 'shortcuts', label: i18n.t('search.shortcuts') },
      { value: 'macros', label: i18n.t('search.macros') },
      { value: 'deeplinks', label: i18n.t('search.deeplinks') },
    ],
  });

  refs.paletteCard.hidden = s.subtab !== 'palette';
  refs.shortcutsCard.hidden = s.subtab !== 'shortcuts';
  refs.macrosCard.hidden = s.subtab !== 'macros';
  refs.deepLinksCard.hidden = s.subtab !== 'deeplinks';

  // Palette updates (never wipe searchInput!)
  refs.searchInput.placeholder = i18n.t('common.search');
  if (document.activeElement !== refs.searchInput && refs.searchInput.value !== s.query) {
    refs.searchInput.value = s.query;
  }

  if (s.subtab === 'palette') {
    refs.resultsWrap.innerHTML = '';
    const matches = ctrl.filterCommands();
    if (matches.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tx-caption';
      empty.textContent = i18n.t('search.noResults');
      refs.resultsWrap.appendChild(empty);
    } else {
      for (const cmd of matches) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tx-btn tx-btn--ghost tx-row tx-row--between tx-tool-search__item';
        const title = document.createElement('span');
        title.textContent = cmd.title;
        const badge = document.createElement('span');
        badge.className = 'tx-badge';
        badge.textContent = cmd.category;
        btn.append(title, badge);
        btn.addEventListener('click', () => ctrl.runCommand(cmd.id));
        refs.resultsWrap.appendChild(btn);
      }
    }
  }

  // Shortcuts updates
  refs.shortcutLabel.textContent = i18n.t('search.shortcutSearchbar');
  refs.shortcutRec.update({
    value: s.shortcutSearchbar,
    ariaLabel: i18n.t('search.shortcutSearchbar'),
    recordingLabel: i18n.t('shortcut.pressKeys'),
  });

  // Macros updates
  refs.macroNameInput.placeholder = i18n.t('search.macroNamePlaceholder');
  if (document.activeElement !== refs.macroNameInput && refs.macroNameInput.value !== s.macroName) {
    refs.macroNameInput.value = s.macroName;
  }
  refs.macroStepSel.update({
    value: s.macroStepCommandId,
    ariaLabel: i18n.t('search.macroStepCommand'),
  });
  refs.newMacroBtn.update({ label: i18n.t('search.newMacro') });

  if (s.subtab === 'macros') {
    refs.macroListWrap.innerHTML = '';
    if (s.macros.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'tx-caption';
      empty.textContent = i18n.t('search.noMacros');
      refs.macroListWrap.appendChild(empty);
    } else {
      for (const macro of s.macros) {
        const row = document.createElement('div');
        row.className = 'tx-row tx-row--between tx-tool-search__macro-row';

        const info = document.createElement('div');
        info.className = 'tx-col';
        const nameEl = document.createElement('span');
        nameEl.className = 'tx-label';
        nameEl.textContent = macro.name;
        const stepsEl = document.createElement('span');
        stepsEl.className = 'tx-caption tx-mono';
        stepsEl.textContent = macro.steps
          .map((st) => (st.type === 'command' ? st.commandId : st.type))
          .join(' → ');
        info.append(nameEl, stepsEl);

        const actions = document.createElement('div');
        actions.className = 'tx-row';
        actions.append(
          createButton({
            label: i18n.t('search.addStep'),
            variant: 'ghost',
            onClick: () => {
              void ctrl.addStepToMacro(macro.id, ctrl.getState().macroStepCommandId).catch(() => {});
            },
          }).el,
          createButton({
            label: i18n.t('search.runMacro'),
            variant: 'secondary',
            onClick: () => {
              void ctrl.runMacroById(macro.id).catch(() => {});
            },
          }).el,
          createButton({
            icon: 'trash',
            variant: 'ghost',
            ariaLabel: i18n.t('common.delete'),
            onClick: () => {
              void ctrl.deleteMacro(macro.id).catch(() => {});
            },
          }).el,
        );
        row.append(info, actions);
        refs.macroListWrap.appendChild(row);
      }
    }
  }

  // Deep Links updates
  refs.deepLinkLabel.textContent = i18n.t('search.deepLinkTarget');
  refs.deepLinkSel.update({
    value: s.deepLinkTarget,
    ariaLabel: i18n.t('search.deepLinkTarget'),
  });
  refs.deepLinkCode.textContent = s.deepLinkPreview;
  refs.copyLinkBtn.update({ label: i18n.t('search.copyLink') });
}
