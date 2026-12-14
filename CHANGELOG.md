# Changelog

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
