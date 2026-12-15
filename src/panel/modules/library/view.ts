// spec: FEATURES §5, §6 (Library tab DOM view — preserves search & edit inputs focus across updates)
import {
  createButton,
  createSegmented,
  type ButtonProps,
  type ComponentHandle,
  type SegmentedProps,
} from '../../components/controls';
import { createEmptyState } from '../../components/overlays';
import { type I18n } from '../../i18n/index';
import { type LibraryController } from './controller';
import type { LibraryMode, LibrarySection, LibraryFilter, LibraryItemView } from './state';

const categories: LibraryFilter[] = [
  'all',
  'transitions',
  'text',
  'basic',
  'video-effects',
  'highlight',
  'message',
  'social-media',
  'timer',
  'counter',
  'liquid-glass',
  'camera-3d',
  'logo-3d',
  'sfx',
  'favorites',
];

function control(className: string, label: string, action: () => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.title = label;
  button.setAttribute('aria-label', label);
  button.addEventListener('click', action);
  return button;
}

function categoryName(id: string, i18n: I18n): string {
  return categories.some((category) => category === id) ? i18n.t('library.category.' + id) : id;
}

function renderTile(ctrl: LibraryController, item: LibraryItemView, i18n: I18n): HTMLDivElement {
  const state = ctrl.getState();
  const tile = document.createElement('div');
  tile.className = 'tx-lib-tile';
  tile.dataset.id = item.id;
  const insert = control('tx-lib-insert', item.name, () => {
    void ctrl.insertItem(item);
  });
  const preview = document.createElement('span');
  preview.className = 'tx-lib-preview';
  if (item.poster) {
    const img = document.createElement('img');
    img.src = item.poster;
    img.loading = 'lazy';
    img.alt = '';
    img.draggable = false;
    if (item.kind === 'media') preview.classList.add('tx-lib-preview--media');
    if (item.kind === 'preset') img.dataset.motion = item.animationCss ?? 'pop';
    preview.append(img);
    const badge = document.createElement('span');
    badge.className = 'tx-lib-badge';
    const category = categoryName(item.category, i18n);
    const duration = item.durationSec?.toLocaleString(i18n.locale, { maximumFractionDigits: 2 });
    badge.textContent =
      item.kind === 'media' && item.meta?.width && item.meta.height
        ? 'PNG · ' + item.meta.width + ' × ' + item.meta.height
        : duration
          ? category + ' · ' + duration + ' s'
          : category;
    preview.append(badge);
  } else {
    preview.classList.add('tx-lib-preview--compact');
    preview.textContent = categoryName(item.category, i18n);
  }
  const title = document.createElement('span');
  title.className = 'tx-lib-title';
  title.textContent = item.name;
  insert.append(preview, title);
  if (item.onTimeline) {
    const badge = document.createElement('span');
    badge.className = 'tx-badge tx-badge--accent';
    badge.textContent =
      i18n.t('library.onTimeline') + ((item.onTimelineCount ?? 0) > 1 ? ' ×' + item.onTimelineCount : '');
    insert.append(badge);
  }
  const favorite = state.favoriteIds.has(item.id);
  const star = control(
    'tx-lib-star',
    i18n.t(favorite ? 'library.removeFavorite' : 'library.addFavorite') + ' · ' + item.name,
    () => ctrl.dispatch({ type: 'toggleFavorite', id: item.id }),
  );
  star.setAttribute('aria-pressed', String(favorite));
  star.textContent = favorite ? '★' : '☆';
  tile.append(insert, star);
  if (item.kind === 'sfx' || item.kind === 'audio') {
    const playing = state.playingId === item.id;
    const play = control(
      'tx-lib-play',
      i18n.t(playing ? 'library.stopPreview' : 'library.playPreview') + ' · ' + item.name,
      () => {
        void ctrl.togglePreview(item);
      },
    );
    play.setAttribute('aria-pressed', String(playing));
    play.textContent = playing ? '■' : '▶';
    tile.append(play);
  }
  return tile;
}

interface LibraryViewRefs {
  ctrl: LibraryController;
  root: HTMLDivElement;
  sectionSeg: ComponentHandle<SegmentedProps<LibrarySection>>;
  modeSeg: ComponentHandle<SegmentedProps<LibraryMode>>;
  browseWrap: HTMLDivElement;
  userActionsWrap: HTMLDivElement;
  pathInput: HTMLInputElement;
  addFolderBtn: ComponentHandle<ButtonProps>;
  importFilesBtn: ComponentHandle<ButtonProps>;
  searchInput: HTMLInputElement;
  filters: HTMLDivElement;
  gridWrap: HTMLDivElement;
  editWrap: HTMLDivElement;
  editMetaEl: HTMLDivElement;
  editParamsEl: HTMLDivElement;
  bulkTextInput: HTMLInputElement;
  bulkFontInput: HTMLInputElement;
  inspectBtn: ComponentHandle<ButtonProps>;
  applyEditBtn: ComponentHandle<ButtonProps>;
}

const VIEW_REFS = new WeakMap<HTMLElement, LibraryViewRefs>();

function mountLibraryDom(container: HTMLElement, ctrl: LibraryController, i18n: I18n): LibraryViewRefs {
  container.innerHTML = '';

  const root = document.createElement('div');
  root.className = 'tx-col tx-tool-library';

  const sectionSeg = createSegmented<LibrarySection>({
    value: ctrl.getState().section,
    accent: true,
    options: [
      { value: 'animations', label: i18n.t('library.animations') },
      { value: 'user', label: i18n.t('library.user') },
    ],
    onChange: (section) => {
      ctrl.dispatch({ type: 'setSection', section });
      void ctrl.refresh().catch(() => {});
    },
  });

  const modeSeg = createSegmented<LibraryMode>({
    value: ctrl.getState().mode,
    options: [
      { value: 'browse', label: i18n.t('library.browse') },
      { value: 'edit', label: i18n.t('library.edit') },
    ],
    onChange: (mode) => {
      ctrl.dispatch({ type: 'setMode', mode });
      if (mode === 'edit') {
        void ctrl.inspectSelectedMogrts().catch(() => {});
      }
    },
  });

  // Browse section (persistent search input + user actions + dynamic grid container)
  const browseWrap = document.createElement('div');
  browseWrap.className = 'tx-col tx-tool-library__browse';

  const userActionsWrap = document.createElement('div');
  userActionsWrap.className = 'tx-card tx-col tx-tool-library__user-actions';

  const pathInput = document.createElement('input');
  pathInput.type = 'text';
  pathInput.className = 'tx-input';

  const userBtnRow = document.createElement('div');
  userBtnRow.className = 'tx-row';

  const addFolderBtn = createButton({
    label: i18n.t('library.addFolder'),
    variant: 'secondary',
    onClick: () => {
      const val = pathInput.value.trim();
      pathInput.value = '';
      void ctrl.addFolder(val || undefined).catch(() => {});
    },
  });
  const importFilesBtn = createButton({
    label: i18n.t('library.importFiles'),
    variant: 'primary',
    onClick: () => {
      const val = pathInput.value.trim();
      pathInput.value = '';
      void ctrl.importFiles(val ? [val] : undefined).catch(() => {});
    },
  });
  userBtnRow.append(addFolderBtn.el, importFilesBtn.el);
  userActionsWrap.append(pathInput, userBtnRow);

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'tx-input';
  searchInput.addEventListener('input', () => {
    ctrl.dispatch({ type: 'setQuery', query: searchInput.value });
    void ctrl.refresh().catch(() => {});
  });

  const filters = document.createElement('div');
  filters.className = 'tx-lib-filters';
  filters.setAttribute('role', 'group');
  for (const category of categories) {
    const chip = control('tx-lib-chip', categoryName(category, i18n), () =>
      ctrl.dispatch({ type: 'setCategory', category }),
    );
    chip.dataset.category = category;
    filters.append(chip);
  }
  const gridWrap = document.createElement('div');
  gridWrap.className = 'tx-col';

  browseWrap.append(userActionsWrap, searchInput, filters, gridWrap);

  // Edit section (persistent bulk text/font inputs + MOGRT inspection)
  const editWrap = document.createElement('div');
  editWrap.className = 'tx-card tx-col';

  const editMetaEl = document.createElement('div');
  editMetaEl.className = 'tx-caption';
  const editParamsEl = document.createElement('div');
  editParamsEl.className = 'tx-caption tx-mono';

  const bulkTextInput = document.createElement('input');
  bulkTextInput.type = 'text';
  bulkTextInput.className = 'tx-input';
  bulkTextInput.addEventListener('input', () => {
    ctrl.dispatch({ type: 'setBulkText', text: bulkTextInput.value });
  });

  const bulkFontInput = document.createElement('input');
  bulkFontInput.type = 'text';
  bulkFontInput.className = 'tx-input';
  bulkFontInput.addEventListener('input', () => {
    ctrl.dispatch({ type: 'setBulkFont', font: bulkFontInput.value });
  });

  const editBtns = document.createElement('div');
  editBtns.className = 'tx-row';
  const inspectBtn = createButton({
    label: i18n.t('library.inspectSelected'),
    variant: 'secondary',
    onClick: () => {
      void ctrl.inspectSelectedMogrts().catch(() => {});
    },
  });
  const applyEditBtn = createButton({
    label: i18n.t('common.apply'),
    variant: 'primary',
    onClick: () => {
      void ctrl.applyBulkEdit().catch(() => {});
    },
  });
  editBtns.append(inspectBtn.el, applyEditBtn.el);
  editWrap.append(editMetaEl, editParamsEl, bulkTextInput, bulkFontInput, editBtns);

  root.append(sectionSeg.el, modeSeg.el, browseWrap, editWrap);
  container.appendChild(root);

  const refs: LibraryViewRefs = {
    ctrl,
    root,
    sectionSeg,
    modeSeg,
    browseWrap,
    userActionsWrap,
    pathInput,
    addFolderBtn,
    importFilesBtn,
    searchInput,
    filters,
    gridWrap,
    editWrap,
    editMetaEl,
    editParamsEl,
    bulkTextInput,
    bulkFontInput,
    inspectBtn,
    applyEditBtn,
  };
  VIEW_REFS.set(container, refs);
  return refs;
}

export function renderLibraryView(container: HTMLElement, ctrl: LibraryController, i18n: I18n): void {
  const s = ctrl.getState();
  let refs = VIEW_REFS.get(container);
  if (!refs || refs.ctrl !== ctrl || !container.contains(refs.root)) {
    refs = mountLibraryDom(container, ctrl, i18n);
  }

  refs.sectionSeg.update({
    value: s.section,
    options: [
      { value: 'animations', label: i18n.t('library.animations') },
      { value: 'user', label: i18n.t('library.user') },
    ],
  });
  refs.modeSeg.update({
    value: s.mode,
    options: [
      { value: 'browse', label: i18n.t('library.browse') },
      { value: 'edit', label: i18n.t('library.edit') },
    ],
  });

  const isEdit = s.mode === 'edit';
  refs.browseWrap.hidden = isEdit;
  refs.editWrap.hidden = !isEdit;
  refs.userActionsWrap.hidden = s.section !== 'user';

  // Update labels & placeholders without wiping focused inputs
  refs.pathInput.placeholder = i18n.t('library.folderPathPlaceholder');
  refs.addFolderBtn.update({ label: i18n.t('library.addFolder') });
  refs.importFilesBtn.update({ label: i18n.t('library.importFiles') });

  refs.searchInput.placeholder = i18n.t('common.search');
  if (document.activeElement !== refs.searchInput && refs.searchInput.value !== s.query) {
    refs.searchInput.value = s.query;
  }

  refs.bulkTextInput.placeholder = i18n.t('library.bulkTextPlaceholder');
  if (document.activeElement !== refs.bulkTextInput && refs.bulkTextInput.value !== s.bulkText) {
    refs.bulkTextInput.value = s.bulkText;
  }
  refs.bulkFontInput.placeholder = i18n.t('library.bulkFontPlaceholder');
  if (document.activeElement !== refs.bulkFontInput && refs.bulkFontInput.value !== s.bulkFont) {
    refs.bulkFontInput.value = s.bulkFont;
  }

  refs.inspectBtn.update({ label: i18n.t('library.inspectSelected') });
  refs.applyEditBtn.update({ label: i18n.t('common.apply') });

  refs.editMetaEl.textContent =
    s.selectedMogrtCount > 0
      ? i18n.t('library.selectedMogrts', { count: s.selectedMogrtCount })
      : i18n.t('library.noMogrtsSelected');
  if (s.inspectedMogrtParams.length > 0) {
    refs.editParamsEl.hidden = false;
    refs.editParamsEl.textContent = i18n.t('library.paramsFound', {
      params: s.inspectedMogrtParams.map((p) => p.displayName || p.name).join(', '),
    });
  } else {
    refs.editParamsEl.hidden = true;
    refs.editParamsEl.textContent = '';
  }

  refs.filters.setAttribute('aria-label', i18n.t('library.categories'));
  for (const chip of refs.filters.querySelectorAll('button')) {
    const category = chip.dataset.category!;
    const label = categoryName(category, i18n);
    chip.hidden = s.section === 'user' && category !== 'all' && category !== 'favorites';
    chip.setAttribute('aria-pressed', String(s.category === category));
    chip.setAttribute('aria-label', label);
    chip.textContent = label;
    chip.title = label;
  }
  const focused = document.activeElement;
  const focusTile =
    focused instanceof HTMLButtonElement && refs.gridWrap.contains(focused)
      ? focused.closest<HTMLElement>('.tx-lib-tile')?.dataset.id
      : undefined;
  refs.gridWrap.replaceChildren();
  if (isEdit) return;
  const visible = s.items.filter(
    (item) =>
      s.category === 'all' ||
      (s.category === 'favorites' ? s.favoriteIds.has(item.id) : item.category === s.category),
  );
  if (!visible.length) {
    refs.gridWrap.appendChild(
      createEmptyState({
        icon: 'library',
        title: i18n.t(s.section === 'animations' ? 'library.animations' : 'library.user'),
        body: i18n.t(
          s.category === 'favorites' && !s.query
            ? 'library.noFavorites'
            : s.query || s.category !== 'all'
              ? 'library.noMatches'
              : 'library.empty',
        ),
      }).el,
    );
    return;
  }
  const grid = document.createElement('div');
  grid.className = 'tx-tool-library__grid';
  let restore: HTMLButtonElement | undefined;
  for (const item of visible) {
    const tile = renderTile(ctrl, item, i18n);
    grid.append(tile);
    if (focusTile === item.id && focused)
      restore = Array.from(tile.querySelectorAll('button')).find((b) => b.className === focused.className);
  }
  refs.gridWrap.append(grid);
  restore?.focus({ preventScroll: true });
}
