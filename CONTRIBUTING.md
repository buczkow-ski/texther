# Contributing to Texther

Thank you for contributing to Texther!

## Ground Rules

1. **Architecture boundaries:** `src/core/**` must remain pure TypeScript with zero DOM, CEP, or Node imports.
2. **Privacy invariants:** Never add telemetry, analytics, or unapproved network calls.
3. **Strict TypeScript & ES3 JSX:** No `any`, no default exports, use `Result<T, E>` for expected failures. All ExtendScript under `jsx/src/` must pass strict ES3 validation (`npm run lint`).
4. **Localization parity:** Every UI string must be added to both `src/panel/i18n/en.json` and `src/panel/i18n/pl.json` with matching placeholders and valid ICU syntax.
5. **Tests required:** Include unit/flow/protocol tests in the same commit as feature changes.

## Local Verification

```bash
npm ci
npm run lint
npm run typecheck
npm run test:coverage
npm run build
npm run build:demo
python -m unittest discover -s scripts/tests
```
