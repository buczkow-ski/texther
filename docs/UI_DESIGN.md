# Texther — UI Design System

> Normative. Texther should look like it ships with Premiere Pro: dense dark surfaces, quiet chrome, and one warm **amber** accent that is Texther's own identity (from `assets/icon.svg`, `#d97706`). It must not resemble any third-party plug-in's branding. Behaviour for every component is in [`FEATURES.md`](FEATURES.md). Here we define look, layout and interaction patterns.

---

## 1. Principles

1. **Native first:** follow Premiere's panel density (11–12 px text, 24 px controls). No large hero headers or marketing visuals.
2. **One accent:** amber is reserved for primary actions, focus, the active selection and progress. Everything else is grayscale. Status colours (success/warning/error) appear only in status contexts.
3. **Show the result:** wherever a tool changes the picture or the timing (Zoom, Tracker, Ease, Reels, Cut Silence), show a live preview before applying.
4. **Progressive disclosure:** basic controls are always visible. Advanced options go in an "Advanced" disclosure that remembers its open state per tool.
5. **Narrow-first:** every tool works from 300 px wide (docked panel) up to 1,600 px.

---

## 2. Design tokens (`src/panel/styles/tokens.css`)

All colours are CSS custom properties. Components use **only** tokens; hex literals in component CSS fail lint (`stylelint`-free custom check in `scripts/check-css-tokens.mjs`).

### 2.1 Colour — surfaces & text (dark, Premiere-matched defaults)
| Token | Value | Use |
|---|---|---|
| `--tx-bg-0` | `#1a1a1a` | deepest: panel background behind panes, canvas letterbox |
| `--tx-bg-1` | `#232323` | pane background (matches Premiere default panel bg) |
| `--tx-bg-2` | `#2b2b2b` | raised: cards, list rows on hover, inputs |
| `--tx-bg-3` | `#333333` | pressed / selected rows (non-accent) |
| `--tx-bg-4` | `#3d3d3d` | popovers, menus, tooltips |
| `--tx-border-1` | `#3a3a3a` | hairlines, input borders |
| `--tx-border-2` | `#4a4a4a` | hover borders, splitter gutters (hover) |
| `--tx-text-1` | `#e6e6e6` | primary text |
| `--tx-text-2` | `#b3b3b3` | secondary text, labels |
| `--tx-text-3` | `#808080` | tertiary, placeholders, disabled icons |
| `--tx-text-disabled` | `#5f5f5f` | disabled text |
| `--tx-scrim` | `rgba(0,0,0,.55)` | modal backdrop |

### 2.2 Colour — accent & status
| Token | Value | Use |
|---|---|---|
| `--tx-accent` | `#f59e0b` | primary buttons, active tab underline, focus ring, progress fill, selected handles |
| `--tx-accent-strong` | `#d97706` | primary button pressed, brand mark, active drop zone fill border |
| `--tx-accent-hover` | `#fbbf24` | primary hover |
| `--tx-accent-soft` | `rgba(245,158,11,.14)` | selected list row bg, drop-zone fill, glow base |
| `--tx-accent-text` | `#1a1205` | text on amber (contrast 9.8:1 on `#f59e0b`) |
| `--tx-success` | `#22c55e` | |
| `--tx-warning` | `#eab308` | distinct from the accent through the icon ⚠ and label (never colour alone) |
| `--tx-error` | `#ef4444` | |
| `--tx-info` | `#38bdf8` | |
| `--tx-silence` | `rgba(239,68,68,.35)` | Cut Silence regions |
| `--tx-breath` | `rgba(56,189,248,.35)` | breath regions |
| `--tx-overlay-guide` | `rgba(255,255,255,.35)` | rule-of-thirds and safe-area guides |

### 2.3 Host theme sync
Premiere's UI brightness can be changed (Preferences ▸ Appearance). `src/panel/shell/theme.ts` reads `csInterface.getHostEnvironment().appSkinInfo.panelBackgroundColor` on start-up and on `com.adobe.csxs.events.ThemeColorChanged`. It sets `--tx-bg-1` to the host colour and derives `--tx-bg-0/2/3/4` and borders by lightness offsets in OKLab (`-0.035, +0.03, +0.06, +0.09`). If the host background lightness exceeds 0.6 (light UI), the text tokens flip to dark values (`--tx-text-1: #1f1f1f`, …) and the accent switches to `--tx-accent-strong` for contrast. The demo exposes the theme as a toggle (dark/darker/light).

### 2.4 Typography
* Family: `--tx-font: "Adobe Clean", "Segoe UI Variable Text", "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;` (Adobe Clean is present wherever Creative Cloud apps are installed). Monospace: `--tx-font-mono: "Source Code Pro", ui-monospace, "Cascadia Mono", Menlo, Consolas, monospace;` for timecodes and numbers in tables (`font-variant-numeric: tabular-nums` everywhere numbers align).

| Token | Size / line height / weight | Use |
|---|---|---|
| `--tx-type-caption` | 10 / 14 / 400 | badges, hint text |
| `--tx-type-body` | 12 / 16 / 400 | default |
| `--tx-type-body-strong` | 12 / 16 / 600 | labels in forms, list titles |
| `--tx-type-title` | 13 / 18 / 600 | section headers, modal titles |
| `--tx-type-display` | 16 / 22 / 600 | empty states, wizard step titles only |

### 2.5 Spacing, radius, elevation, motion
* Spacing scale (4 px grid): `--tx-space-1: 2px; -2: 4px; -3: 6px; -4: 8px; -5: 12px; -6: 16px; -7: 24px; -8: 32px`.
* Density: the `compact` setting multiplies control height (24 → 22 px) and vertical gaps (×0.75) through `[data-density="compact"]`.
* Radius: `--tx-radius-s: 3px` (inputs, buttons), `--tx-radius-m: 5px` (cards, tiles), `--tx-radius-l: 8px` (modals, popup). The brand mark uses 14/64 ≈ 22%.
* Elevation: `--tx-shadow-1: 0 1px 2px rgba(0,0,0,.4)` (cards), `--tx-shadow-2: 0 6px 18px rgba(0,0,0,.5)` (popovers, toasts), `--tx-shadow-3: 0 12px 40px rgba(0,0,0,.6)` (modal, SearchBar).
* Motion: `--tx-dur-fast: 90ms; --tx-dur: 160ms; --tx-dur-slow: 260ms; --tx-ease: cubic-bezier(.2,.0,.0,1)`. With `prefers-reduced-motion` **or** the `ui.reduceMotion` setting, every duration becomes 0 except progress bars, and the Glow becomes static.
* Z layers: `--tx-z-pane: 1; --tx-z-dropzones: 20; --tx-z-popover: 40; --tx-z-toast: 60; --tx-z-modal: 80; --tx-z-drag: 100`.

---

## 3. Layout anatomy

```
┌───────────────────────────────────────────────────────────────┐
│ [T] ◂ Text Animate  Transcribe  Library  Search  Cut … ▸   ⋯  │  tab bar 32px (brand mark 16px at far left)
├───────────────────────────────────────────────────────────────┤
│ ▓ Busy banner (28px, only in Banner mode while a job runs)    │
├──────────────────────────────┬────────────────────────────────┤
│ Pane header 24px: icon title │ Pane header                   │
│  ⋮ (pane menu)          ✕   │                         ✕     │
│                              │                                │
│   tool content (scrolls)     │   tool content                 │
│                              │                                │
├──────────────────────────────┼────────────────────────────────┤  4px gutters
│ …                            │ …                              │
└──────────────────────────────┴────────────────────────────────┘
                                         toasts stack bottom-right ▸
```

* **Tab bar:** a height-32 strip on `--tx-bg-0`. Tabs are 28 px tall with 10 px horizontal padding, a 14 px icon and a 6 px gap to the label. The active tab (focused pane) has `--tx-text-1` text and a 2 px `--tx-accent` underline. A tab visible in a non-focused pane has a 2 px `--tx-border-2` underline. Other tabs use `--tx-text-2` and `--tx-text-1` on hover. Scroll chevrons are 20 px with a fading edge mask (`mask-image` linear gradient 16 px).
* **Pane header** (shown only when more than one pane exists): 24 px, `--tx-bg-1` with a bottom hairline, drag handle = the whole header (cursor `grab`). A pane menu (⋮) and a close (✕) appear on hover. The focused pane's header has a 1 px top border in `--tx-accent`.
* **Tool content:** 12 px padding (8 px compact). Sections are separated by 16 px gaps and titled with `--tx-type-title`. Primary actions sit at the bottom in a sticky **action bar** (40 px, `--tx-bg-1` with a top hairline): primary button on the right, secondary on the left.
* **Sub-tabs** (Text Animate, Library, Animator) use a **segmented control** below the pane header, full width up to 360 px.

---

## 4. Split View — visual & interaction spec

Geometry and state rules are in FEATURES §P.2. Visuals:

* **Drag start:** after an 8 px threshold, a drag ghost follows the cursor: the tab chip at 90% opacity with `--tx-shadow-2`, offset +12/+12. The source tab is shown at 40% opacity.
* **Drop zones:** when hovering a pane, its rect is overlaid by 5 zones: edges of 25% width or height plus the centre. The hovered zone fills with `--tx-accent-soft` and has a 2 px dashed `--tx-accent-strong` border. A preview outline shows where the new pane will appear (the half of the target pane). Non-hovered valid zones show a faint 1 px `--tx-border-2` outline. **Invalid zones** (would exceed the 2×2 limits) show a diagonal hatch in `--tx-text-disabled` with a ⊘ cursor, and dropping does nothing.
* **Tab bar as a drop target:** dropping onto the bar closes the source pane and inserts the tab at that position (insertion caret = 2 px amber vertical line).
* **Gutters:** 4 px, `--tx-bg-0`; on hover `--tx-border-2` with cursor `col-resize`/`row-resize`; while dragging `--tx-accent` at 2 px. The live resize is clamped to the 240×180 minimum (FEATURES §P.2).
* **Animations:** a new pane grows from the drop-zone preview rect to its final rect in `--tx-dur-slow`. A closing pane collapses into the neighbour. Both are disabled under reduced motion.
* **Keyboard:** `Ctrl/Cmd+\` and `Ctrl/Cmd+Shift+\` split. `F6` cycles pane focus. Focus moves are announced by an `aria-live` region ("Zoom pane focused").
* **Persisted visually:** pane ratios and tab assignment are restored exactly. The focused pane is restored.

---

## 5. Busy Indicator states

| Mode | Idle | Running (determinate) | Running (indeterminate) | Error | Cancelled |
|---|---|---|---|---|---|
| **Off** | – | inline tool progress only | inline spinner only | error toast | info toast |
| **Banner** | hidden | 28 px banner on `--tx-bg-2`: 14 px spinner icon, label `--tx-type-body-strong`, stage text `--tx-text-2`, ETA (mono), 120 px progress bar (`--tx-bg-4` track, `--tx-accent` fill), Cancel (ghost button) | striped bar animating left→right at 1.2 s | banner turns `--tx-error` 2 px left border for 4 s, then hides; toast appears | banner fades in 160 ms |
| **Glow** | hidden | inner `box-shadow: inset 0 0 0 1px var(--tx-accent), inset 0 0 18px var(--tx-accent-soft)` on the panel root, pulsing opacity .55↔1 at 1.6 s; a 2 px top progress line in `--tx-accent` | pulse only | glow flashes `--tx-error` once | glow fades |

Multiple jobs: the banner label reads "2 tasks" with a ▾ dropdown of rows (each row has its own progress and Cancel). Glow mode shows the combined progress line (mean of the determinate jobs).

---

## 6. Components (`src/panel/components/`)

Every component is a plain TS factory returning an `HTMLElement` with a typed props object and an `update(props)` method. There is no framework. Each has a `*.test.ts` (happy-dom) covering props → DOM, events and a11y attributes.

| Component | File | Spec |
|---|---|---|
| Button | `button.ts` | variants `primary` (amber bg, `--tx-accent-text`), `secondary` (`--tx-bg-2`, border), `ghost`, `danger`; sizes 22/24/28; icon-only requires `aria-label`; loading state replaces the icon with a spinner and keeps the width |
| IconButton | `icon-button.ts` | 24×24, 16 px icon, tooltip required |
| Segmented | `segmented.ts` | 2–5 options, 24 px, selected = `--tx-bg-4` + `--tx-text-1`; amber only for the In/Out/In+Out direction control |
| Toggle | `toggle.ts` | 28×16 switch; on = amber track |
| Checkbox / Radio | `checkbox.ts` | 14 px; checked = amber fill with dark check |
| Slider | `slider.ts` | track 4 px, thumb 12 px; value bubble on drag; paired numeric input (scrub on label drag like Premiere's hot text: horizontal drag on the label changes the value, Shift ×10, Ctrl/Cmd ×0.1) |
| HotNumber | `hot-number.ts` | Premiere-style blue-less scrubby number in amber-on-hover text; double-click → edit field |
| Select / Combobox | `select.ts` | native-feeling custom popover; typeahead; virtualised when > 100 options (languages, fonts) |
| TimecodeField | `timecode-field.ts` | masked `HH:MM:SS:FF` (`;` for drop-frame), arrow keys ±1 frame, "use playhead" button |
| ColorField | `color-field.ts` | swatch + hex input + popover picker (HSV square + hue strip + alpha), recent colours |
| Tabs/SubTabs | `tabs.ts` | used inside tools |
| List (virtual) | `virtual-list.ts` | wraps `@tanstack/virtual-core`; row heights 28/36/48; keyboard navigation; multi-select (Shift/Ctrl) |
| Grid (virtual) | `virtual-grid.ts` | responsive tile grid (library) |
| Tile | `tile.ts` | poster image 16:9 or 9:16 box, name, ★ favourite on hover, badge slot (`ON TIMELINE` = amber-outline badge, `NEW`, `MISSING`) |
| Modal | `modal.ts` | `--tx-bg-1`, radius L, shadow 3, focus-trap, `Esc` closes, max-width 560 |
| Popover / Menu | `popover.ts`, `menu.ts` | anchored, flips on overflow, keyboard navigation, separators, checkable items |
| Tooltip | `tooltip.ts` | 500 ms delay, `--tx-bg-4`, 11 px |
| Toast | `toast.ts` | 320 px, left 3 px status bar colour, title + body + actions |
| Notice | `notice.ts` | inline banner in a tool: icon + text + action button; kinds info/warn/error/helper |
| EmptyState | `empty-state.ts` | 48 px line icon, display title, one sentence, one action |
| Stepper | `stepper.ts` | Reels wizard: numbered dots joined by lines; done = amber check, current = amber ring, future = `--tx-text-3` |
| Progress | `progress.ts` | bar + optional label/ETA |
| Kbd | `kbd.ts` | key chip used in hints and the shortcut recorder |
| ShortcutRecorder | `shortcut-recorder.ts` | "Press keys…" state with amber pulsing border; displays platform glyphs (⌃⌥⇧⌘ on mac) |
| CurveEditor | `curve-editor.ts` | see §7.3 |
| Waveform | `waveform.ts` | see §7.4 |
| FrameCanvas | `frame-canvas.ts` | see §7.1–§7.2 |
| MiniTimeline | `mini-timeline.ts` | read-only lane view (Scanner results, Timer day bar, Censor hits) |

**Icons** (`src/panel/icons/icons.ts`): Texther's own 24×24 line icons in a Lucide-like style (stroke 1.75, round caps and joins, `currentColor`, no fills except dots). Exported as `Record<IconName, string>` SVG path data and rendered by `icon(name, size)`. The required set (≈ 70): one per tab (`captions`, `waveform-text`, `library`, `search`, `scissors-silence`, `bleep`, `clipboard-image`, `timer`, `notebook`, `scan`, `crosshair`, `zoom-box`, `bezier`), plus common UI (`play`, `pause`, `stop`, `chevron-*`, `x`, `check`, `plus`, `minus`, `more`, `star`, `star-filled`, `gear`, `info`, `warning`, `error`, `undo`, `redo`, `eye`, `eye-off`, `lock`, `unlock`, `link`, `folder`, `file`, `music`, `image`, `video`, `text`, `macro`, `keyboard`, `copy`, `trash`, `drag`, `split-h`, `split-v`, `grid-4`, `pin`, `magnet`, `refresh`, `download`, `upload`, `external`, `helper`, `gpu`, `cpu`, `sparkle`, `anchor`, `transform`, `ramp`, `ease`). Paths adapted from Lucide require the ISC notice (NATIVE_STACK §13).

**Brand mark:** `assets/icon.svg` (amber rounded square, white "T") is used at 16 px in the tab bar's left corner (click → About) and at 64 px in About and the installer. CEP panel icons are generated from it by `scripts/gen-icons.mjs` (`cep/icons/icon-normal.png` 23×23, `icon-rollover.png`, `icon-dark.png`, `icon-dark-rollover.png`; @2x variants).

---

## 7. Interactive preview patterns

### 7.1 Frame canvas (Zoom, Tracker, Anchor, Reels preview)
* Shows a still from `exportFramePng`/`media/frame`, fitted with letterbox on `--tx-bg-0`. Wheel zooms around the cursor (10%–800%), Space+drag or middle-drag pans, double-click fits.
* Overlays are drawn on a second canvas at device-pixel ratio: guides (rule-of-thirds lines and a centre cross in `--tx-overlay-guide`, safe areas as dashed rects, optional platform UI silhouettes for Reels).
* Handles are 8 px squares with a 1 px dark outline (amber fill when hovered or active). The rotation handle is a 10 px circle 24 px above the top edge. A loupe (3×, 96 px circle) follows the cursor while dragging Tracker points.

### 7.2 Zoom target box
* The box keeps the sequence aspect ratio (proportional resize from corners; Alt resizes from the centre; Shift snaps rotation to 15°). Its interior is clear and the outside is dimmed by `rgba(0,0,0,.45)`.
* **Live PiP result preview:** a picture-in-picture inset (bottom-right of the canvas, 30% width, 1 px `--tx-border-2`, radius S) renders the zoomed result by drawing the source image region through the inverse box transform. A toggle swaps the main view and the PiP.
* **Curve strip** below the canvas: In | Hold | Out duration chips (frames, HotNumber) with curve thumbnails. Clicking a curve opens the shared CurveEditor popover.
* **Infinity Zoom** shows a filmstrip of consecutive clips with their boxes. The active link between two clips is highlighted in amber.

### 7.3 Curve editor (Ease, Ramp, Manual Animations, Zoom)
* Canvas: grid with 4×4 subdivisions in `--tx-border-1`, the unit square outline in `--tx-border-2`, the curve as 2 px `--tx-text-1`, handle lines 1 px `--tx-text-3`, handles 10 px circles in amber.
* The Y axis allows overshoot from −0.5 to 1.5 (shaded outside 0..1). The speed graph mode draws the normalised derivative in `--tx-info`.
* A preview track below (16 px tall) animates a dot with the curve over 1.2 s, looping, and pauses on hover.
* Preset strip: a horizontally scrolling row of 48×32 curve thumbnails; user presets have a ★ and context menu.

### 7.4 Waveform (Cut Silence, Censor, User Library audio)
* Envelope rendered as a mirrored filled area in `--tx-text-3`. Silence regions are full-height `--tx-silence` overlays; breaths are `--tx-breath`; regions toggled to "keep" become hatched outlines. The threshold is a draggable horizontal amber line with a dB label. The playhead is a 1 px `--tx-text-1` line.
* Wheel zooms the time axis, horizontal drag scrolls, and click jumps the Premiere playhead. Rendering is OffscreenCanvas-free (CEP), with a dirty-region repaint and 60 fps panning on 20k points.

### 7.5 Hover motion previews (Library, Manual Animations)
* Library tiles swap the poster for a muted looping `<video>` after 150 ms. Only one plays at a time, and it stops on mouse leave or scroll.
* Manual Animation tiles animate a sample "Aa" glyph box with CSS keyframes generated from the recipe (FEATURES §4.2) on hover.
* Both are disabled when `ui.hoverPreviews` is off or reduced motion is on (the poster then shows a ▶ glyph).

### 7.6 SearchBar popup
560×420, `--tx-bg-1`. When the host draws no title bar, the content draws its own 1 px `--tx-border-2` frame with radius L (detection in BUILD_AND_INSTALL §3.1). The query field is 40 px with a 16 px search icon and a category pill on the right. Result rows are 36 px; the selected row is `--tx-accent-soft` with a 2 px amber left bar. Matched characters are bold `--tx-text-1`, the rest `--tx-text-2`. The footer (24 px) shows key hints with Kbd chips.

---

## 8. Tool layout blueprints (narrow ≤ 420 px / wide ≥ 720 px)

| Tool | Narrow | Wide |
|---|---|---|
| Transcribe | stacked sections: Source → Model & Language → Format (collapsible) → Output → action bar | two columns: settings left 320 px, live transcript preview right |
| Reels wizard | stepper on top, step content, action bar Back/Next | stepper + content left, 9:16 preview right (sticky) |
| Animated / Manual | gallery grid 2 cols, settings below | gallery 3–5 cols left, settings rail 280 px right |
| Library | category chips scroller, grid 2 cols | category sidebar 160 px, grid, Edit-mode form rail 300 px |
| SearchBar tab | sub-tabs Palette · Shortcuts · Macros · Deep links | Macro builder: step list left, step form right |
| Cut Silence / Censor | controls, waveform (160 px tall), summary, action bar | controls left 300 px, waveform/review list right |
| Timer | header, segmented tabs, content | header, tabs; Projects table full width |
| Notes | notebook tabs, list, composer | list left, feedback-paste/extract preview right |
| Scanner | checks collapsible, results list | checks left 240 px, results right |
| Tracker / Zoom | frame canvas (16:9 aspect, max 60% height), controls below | canvas left, controls rail 300 px right |
| Animator (window / tab) | 4-tab segmented, content, undo dropdown in the header | same; graph editor grows |

### 8.1 AI & MCP surfaces
* **Approval modal** (MCP_INTEGRATION §4): a 420 px modal showing the client icon placeholder (generic `sparkle` icon, never a vendor logo), the bold client title (e.g. "Claude Code"), one paragraph naming exactly what it can do at the current permission level, and the privacy sentence. Buttons: **Allow** (primary amber), **Allow once**, **Deny** (ghost). A 60 s countdown text shows under the buttons.
* **Destructive confirmation:** the same modal pattern with the tool's human summary ("Remove 37 silences in place from 'Main Edit'"), `danger` primary button.
* **Activity view** (Settings ▸ AI & MCP ▸ Activity): a virtual list of rows `time · client · tool · summary · status chip`, with an Undo icon button on mutating rows. A filter by client and status.
* **Badges:** caption sets or clips last changed by an agent show a small `sparkle` badge with the tooltip "Edited by Claude Code · 14:32". The Busy banner label prefix is "Claude Code ·".

### 8.2 Localization robustness
Layouts must survive Polish strings 20–35% longer than English and the pseudo-locale (LOCALIZATION §2): no fixed-width text buttons, labels wrap to 2 lines in forms, tab labels collapse to icons, and numeric units come from `Intl` (`1 234,56 zł`, `12,5%`). Polish typographic quotes „…” are used in Polish strings.

---

## 9. Accessibility & input
* All controls are keyboard reachable in DOM order, with a visible focus ring `0 0 0 2px var(--tx-bg-1), 0 0 0 4px var(--tx-accent)` (`:focus-visible`).
* Contrast: body text ≥ 7:1 on `--tx-bg-1`, secondary ≥ 4.5:1, disabled is exempt but must still be distinguishable.
* Icon-only buttons have `aria-label` and a tooltip. Lists use `role="listbox"`/`option` with `aria-selected`. Canvas tools offer numeric fields for every draggable value (keyboard-only parity).
* Text is never hard-coded in components. It always goes through `i18n.t`.
* Hit targets are ≥ 22×22 px (compact) and 24×24 px (comfortable).

---

## 10. Do / Don't
* **Do** use amber for exactly one primary action per view. **Don't** colour headings, icons or borders amber decoratively.
* **Do** show numbers in mono with tabular figures. **Don't** use more than two font weights in one view.
* **Do** keep dialogs to one decision. **Don't** stack modals (a second modal replaces the first, with Back).
* **Don't** imitate competitor logos, gradients or colour schemes. Texther's identity is the dark surface, the amber accent and the "T" mark.
