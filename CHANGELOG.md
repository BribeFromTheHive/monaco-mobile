# Changelog

## Unreleased

### Keep the mobile edit menu open after selection

- **Issue:** [BribeFromTheHive/monaco-mobile#3](https://github.com/BribeFromTheHive/monaco-mobile/issues/3)
  requests persistent selection actions, Monaco editor actions, and host-configurable mobile actions.
- **Change:** Keep the menu open after Select word, Select line, and Select all,
  then refresh it using the updated selection. Add Delete for editable
  selections; filter Cut, Paste, and Delete by editability and Copy/Cut/Paste
  by clipboard capability. Add Monaco action discovery/ID selection with
  `isSupported()` checks and a dynamic `customActions` API. Call
  `mobile.refresh()` to re-evaluate dynamic host actions.
- **Regression:** Before the fix,
  `npm run test:e2e -- --grep "editor context menu exposes mobile selection actions|select word and select all keep the menu open"`
  failed both tests because the menu disappeared immediately after Select
  line/word. After the fix, `npm run test:e2e -- --workers=1` passed all 14
  demo tests, covering fresh Copy after word/line/all selection, clipboard
  Cut/Paste, Delete and read-only state, unavailable clipboard, ordinary tap to
  deselect, enabled custom actions, and Monaco action preconditions.
- **Build:** `npm run build`, `npm run build:demo`, and `npm pack --dry-run` all
  passed. The demo build reported the existing nested-CSS and large-bundle
  warnings.

## 0.2.2 (unpublished)

- **Issue:** [BribeFromTheHive/monaco-mobile#1](https://github.com/BribeFromTheHive/monaco-mobile/issues/1)
  reports iOS selection handles and the edit menu detached from selected text.
- **Fix:** Coalesce page and visual viewport scroll/resize refreshes to the
  next animation frame, after viewport and editor layout movement settles.
- **Regression:** `tests/demo.spec.ts` simulates page scrolling, an external
  text selection, and a late 24 px editor layout shift. Before the fix,
  `npm run test:e2e -- --grep "selection handles stay aligned"` failed with
  24 px of handle drift; after the fix it passed. The full package E2E suite
  passed (5/5), and both package and demo builds succeeded.
