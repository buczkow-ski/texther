# Texther — Localization & Polish Language Support

> Normative. **Polish (pl-PL) is a first-class, release-blocking language** alongside English. "Polish works" covers four separate things, each with tests: (1) the **UI** is fully translated, (2) **speech recognition and captions** handle Polish correctly, including Polish typography rules, (3) **text tools** (Notes timestamps, Censor, keywords, fillers) know Polish, and (4) **formatting** (numbers, currency, dates, CSV) follows Polish conventions when the UI is Polish.

---

## 1. Language matrix (v1)

| Area | Languages |
|---|---|
| UI strings | **en**, **pl** (both complete; CI fails if a key is missing in either) |
| Transcription (whisper) | 99 languages + auto-detect (incl. **pl**) |
| Caption line-breaking rules | generic + language-specific rules for **pl**, cs, sk (single-letter words), CJK, th |
| Timestamp extraction (Notes) | 27 languages (FEATURES §12.3, incl. **pl**) |
| Profanity lists (Censor) | 46 languages (FEATURES §9.3, incl. **pl** from LDNOOBW) |
| Filler words / stopwords (Reels) | 12 languages incl. **pl** |
| Number / date / currency formatting | any locale via `Intl` (UI locale) |

---

## 2. UI i18n system (`src/panel/i18n/`)

* Files: `en.json` (source of truth) and `pl.json`, flat keys `area.sub.key`. Values use an **ICU MessageFormat subset**: `{name}` interpolation, `{count, plural, one {…} few {…} many {…} other {…}}`, `{kind, select, a {…} other {…}}` and `#` inside plural.
* `src/panel/i18n/index.ts`: `createI18n(locale, messages)` with `t(key, vars)`. Plural categories come from `new Intl.PluralRules(locale)`. **Polish needs `one/few/many/other`**, for example:
  `"captions.count": "{count, plural, one {# napis} few {# napisy} many {# napisów} other {# napisu}}"`.
  The parser is ~150 lines of in-house code (no dependency) and is unit-tested.
* **Language selection:** `settings.ui.language: 'auto' | 'en' | 'pl'`.
  * `auto` resolves in order: Premiere UI locale (`csInterface.getHostEnvironment().appUILocale`, e.g. `pl_PL`; Premiere itself may not ship a Polish UI), then the OS locale (`cep_node.require('os')` + `Intl.DateTimeFormat().resolvedOptions().locale`), then `navigator.language`, then `en`.
  * Changing the language re-renders the shell without a restart (all views read `i18n` on render and subscribe to `settings.changed`).
* **Formatting helpers** (`src/core/util/format.ts`, locale injected): `formatNumber`, `formatDuration` (`1 h 02 min` / `1 godz. 2 min`), `formatCurrency` (`Intl.NumberFormat(locale, {style:'currency', currency})` → `1 234,56 zł` in pl-PL), `formatDate` (`dd.MM.yyyy` in pl). Timecodes are **never** localized (`HH:MM:SS:FF`).
* **Polish UI text style guide** (`docs/LOCALIZATION.md` §6 is the glossary):
  * Informal, concise imperative ("Wybierz sekwencję", "Anuluj").
  * Typographic quotes „…”, en dash – in ranges, a non-breaking space after single-letter words in UI strings (`w sekwencji`).
  * Premiere terms follow Adobe's established Polish usage (sekwencja, ścieżka, klip, znacznik, punkt wejścia/wyjścia, klatka kluczowa).
* **Layout robustness:** Polish strings average 20–35% longer than English. Components must not truncate primary labels. Buttons grow, tab labels collapse to icons below 360 px, and long labels ellipsize with a tooltip. **Pseudo-locale** `?pseudo=1` (demo and tests) renders every string expanded by 35% with diacritics (`[Ŵýbíéŕž šéķŵéñçĵę ····]`), so overflow bugs show up.
* Helper and JSX errors carry **codes**. The panel maps codes to localized messages, so native code holds no UI strings. MCP tool descriptions stay in English (stable for models), and `texther_status.uiLanguage` lets the agent answer in Polish.

---

## 3. Polish in transcription & captions

### 3.1 Recognition
* Language picker: `pl — Polski` (native name shown). When the UI is Polish and the language setting is `auto`, the Transcribe tool **pre-selects `pl`** instead of auto-detect (more reliable for short clips). The user can switch back.
* Both models (Fast = large-v3-turbo, Precise = large-v3) support Polish. The UI hint recommends **Precise** for difficult Polish audio (noisy, many proper names) and suggests the Replace-words dictionary or glossary prompt for names. The glossary prompt (`initialPrompt`) accepts Polish text.
* **UTF-8 correctness:** whisper tokens can split multi-byte characters (`ą ć ę ł ń ó ś ź ż`). The native word assembler buffers partial sequences (NATIVE_STACK §4.3). Required test: the token stream for „źdźbło żółwia” split mid-codepoint assembles into exact words.

### 3.2 Polish caption typography (`src/core/transcript/rules/pl.ts`, plugged into `segmentCaptions` and `buildCards`)
1. **No single-letter word at the end of a line ("sierotki"):** a line may not end with `a, i, o, u, w, z` (and uppercase variants). Balanced wrapping moves such a word to the start of the next line. The same applies at the **end of a caption or card**, where the word moves to the next caption if timing allows (gap < 300 ms). Otherwise the line break is chosen elsewhere. The rule also applies to `cs` and `sk` (`k, s, v, z, o, u, a, i`).
2. Prefer breaking **before** conjunctions `że, który, która, które, ale, lecz, więc, bo, oraz, czy` and after commas.
3. Never split inside numbers with spaces (`1 000`), abbreviations (`np.`, `m.in.`, `tzn.`, `itd.`, `ul.`, `godz.`), or between a number and its unit (`5 min`, `10 zł`).
4. Sentence-end detection must not split after Polish abbreviations ending with a dot (list in `rules/pl.ts`).
5. Casing transforms are locale-aware (`toLocaleUpperCase('pl-PL')`), so `ł→Ł` and `ż→Ż` are correct.

### 3.3 Fonts & rendering
* Reels raster renderer and Animated Captions templates must render Polish diacritics. `raster-renderer.ts` runs a **glyph coverage check** before rendering: it measures `ąćęłńóśźżĄĆĘŁŃÓŚŹŻ` against the fallback-font width (canvas `measureText`). If the chosen font lacks the glyphs, the user gets a warning with a suggested font. Built-in Reels style presets use font stacks known to include Polish glyphs (`Montserrat`, `Inter`, `Arial`, `Segoe UI`, `Helvetica Neue`; checked via `/v1/fonts`).
* MOGRT template contract (FEATURES §3.4): template authors must verify Polish glyphs. `tools/library-add.mjs` prints a reminder and the validator records `glyphsVerified: boolean` from the template manifest.

### 3.4 Other text features in Polish
* **Notes:** the Polish timestamp vocabulary (FEATURES §12.3) handles inflection: `minuta|minuty|minut|min`, `sekunda|sekundy|sekund|sek|s`, `godzina|godziny|godzin|godz|h`, connectors `do`, "at" words `w|na|około|przy`. Required fixtures include forms like „w 2:15 popraw kolor”, „od 1:20 do 1:35 za głośna muzyka”, „około 3 min 10 s – literówka”, „1 godz. 2 min 5 s”.
* **Censor:** `pl` list from LDNOOBW plus a curated inflection expansion, using prefix entries to cover Polish inflection and derivation (e.g. `kurw*`, `pierdol*`, `jeb*`, `chuj*`). An allow-list in the same file holds legitimate words that would otherwise match a prefix. It is curated by contributors and covered by `tests/unit/censor/pl.test.ts`. Diacritic folding is **off** for Polish (`ł` is not folded to `l`), but a **second pass** matches the ASCII-folded form only against list entries that are themselves ASCII (users often type without diacritics).
* **Reels keywords and fillers (pl):** fillers `yyy, eee, eem, mmm, hmm` are removed automatically. "Soft fillers" `no, znaczy, jakby, w sensie, tak jakby, po prostu` are suggested but not auto-removed. The stopword list (≈ 250 words) is bundled.
* **Replace-words:** case-sensitive and whole-word matching work with Polish letters (regexes use the `u` flag and `\p{L}` word boundaries instead of `\b`, because `\b` is ASCII-only in JS).

---

## 4. Polish formatting & exports
* Timer currency default when the UI is Polish: `PLN`. Formatted with `Intl` (`1 234,56 zł`).
* **CSV export option** "Excel (Polish)" uses separator `;` and decimal comma. The default "Standard" uses `,` and dot. A UTF-8 BOM is always written so Excel opens Polish characters correctly.
* Dates in reports: ISO in machine formats (CSV/JSON) and localized in the UI.
* SRT/VTT exports are always UTF-8 (SRT with BOM, FEATURES §2.3), so Polish characters survive Premiere import.

---

## 5. Tests (release-blocking)
| Test | Location |
|---|---|
| Key parity en ⇄ pl (no missing or extra keys, same placeholders, valid ICU) | `tests/unit/i18n/parity.test.ts` |
| Polish plural forms for 0, 1, 2, 4, 5, 12, 22, 25, 101, 1.5 | `tests/unit/i18n/plural.test.ts` |
| Pseudo-locale overflow: each tool view at 300 px has no clipped primary button (happy-dom bounding-box heuristic) | `tests/panel/pseudo-locale.test.ts` |
| Sierotki and abbreviation rules in `segmentCaptions` and `buildCards` | `tests/unit/transcript/rules-pl.test.ts` |
| Polish transcript fixture → SRT golden (diacritics, BOM, CRLF) | `tests/fixtures/transcripts/pl-vlog.json` + golden |
| Word assembly with split UTF-8 Polish tokens | `native/tests/test_words.cpp` |
| Notes extraction Polish fixture (≥ 25 lines, inflections, ranges) | `tests/fixtures/feedback/pl.txt` + `.expected.json` |
| Censor Polish: inflections via prefixes, no `ł→l` folding, ASCII second pass | `tests/unit/censor/pl.test.ts` |
| Locale-aware casing & `\p{L}` replace rules | `tests/unit/transcript/replace-pl.test.ts` |
| PLN formatting and CSV "Excel (Polish)" golden | `tests/unit/timer/reports-pl.test.ts` |
| MCP flow in Polish: create pl captions → proofread → export | `tests/flows/mcp-captions-pl.flow.test.ts` |
| Manual QA in Premiere: Polish UI walkthrough + a real Polish recording (≥ 2 min) transcribed with both models, WER noted in `DOM_PROBE_RESULTS.md` | phase 18 |

---

## 6. Polish glossary (UI terms)
| English | Polish |
|---|---|
| Sequence | Sekwencja |
| Track / Video track / Audio track | Ścieżka / Ścieżka wideo / Ścieżka audio |
| Clip | Klip |
| Marker | Znacznik |
| In / Out point | Punkt wejścia / Punkt wyjścia |
| Playhead | Wskaźnik odtwarzania |
| Keyframe | Klatka kluczowa |
| Caption(s) / Caption track | Napis(y) / Ścieżka napisów |
| Transcribe / Transcript | Transkrybuj / Transkrypcja |
| Caption set | Zestaw napisów |
| Render (to timeline) | Wstaw na oś czasu |
| Ease | Wygładzanie (krzywa) |
| Speed ramp | Rampa prędkości |
| Anchor point | Punkt zakotwiczenia |
| Silence | Cisza |
| Censor / Beep | Cenzura / Pisk |
| Helper (TextherHelper) | Usługa pomocnicza Texther |
| Busy indicator | Wskaźnik pracy |
| Split view | Widok dzielony |
| Settings | Ustawienia |
| Undo / Redo | Cofnij / Ponów |
