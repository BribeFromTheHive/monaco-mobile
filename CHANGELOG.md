# Changelog

## Unreleased

### Improve mobile action icons and Replace interaction

- **Issue:** [BribeFromTheHive/monaco-mobile#3](https://github.com/BribeFromTheHive/monaco-mobile/issues/3)
  reports hard-to-recognize mixed-glyph clipboard icons and the mobile action
  menu covering Monaco's Replace widget and selected text on iPhone.
- **Change:** Replace Copy, Cut, Paste, and Delete font glyphs with matching
  20 px monochrome SVG line icons that inherit the menu foreground color. When
  a Monaco editor action opens the find/replace widget, close the floating
  selection menu so it cannot cover the widget or selection controls. Add an
  explicit Replace action to the demo and run the mobile UI suite on iPhone
  WebKit and Pixel Chromium.
- **Regression:** `npm run test:e2e -- --workers=1` passed all 36 tests across
  both mobile projects, including icon size/stroke consistency for all four
  actions and Replace opening the find widget while dismissing the floating
  menu. The issue's device-specific handle drift could not be reproduced on the
  emulated devices; physical iOS/Android verification remains useful. No
  pre-change device reproduction was available for a red/green comparison.
- **Build:** `npm run build` and `npm run build:demo` passed; the demo build
  reported the existing nested-CSS and large-bundle warnings.

### Improve mobile suggestions and selection menu placement

- **Issue:** [BribeFromTheHive/monaco-mobile#3](https://github.com/BribeFromTheHive/monaco-mobile/issues/3)
  reports missing TypeScript completions, a selection handle one line above
  `greet` after interacting with suggestions, and a menu too close to selected
  text.
- **Change:** Load Monaco's TypeScript language service with Vite workers in
  the demo so Trigger Suggest provides console members. Move the mobile menu
  16 px from selected text and omit Monaco's “Reset Suggest Widget Size”
  utility action from the selection menu.
- **Regression:** Before the TypeScript service was loaded, Trigger Suggest
  returned only word-based results and no console methods. Before menu spacing
  changed, the focused placement test measured an 8 px gap. The tests now check
  mobile-menu Trigger Suggest with `console.log`, `console.error`, and filtered
  `console.warn`, the suggest-then-dismiss-then-double-tap `greet` sequence,
  correct handle line, 16 px menu clearance, and omission of Reset Suggest
  Widget Size. A new focus-triggered 72 px editor shift reproduced the stale
  touch-coordinate bug: the old ordering left the double-tap selection empty.
  Reading Monaco's position before focusing the editor made the same test pass
  and kept the handles on the selected line after the suggestion widget closes.
- **Results:** `npm run test:e2e -- --workers=1` passed all 16 iPhone 13 WebKit
  tests. `npm run build` and `npm run build:demo` passed; the demo build
  reported the existing nested-CSS and large-bundle warnings.
- **CI follow-up:** Hosted WebKit did not consistently fire the long-press
  timer when the tests used a wall-clock hold, even after extending it. Use
  Playwright's fake clock to advance 800 ms deterministically after synthetic
  touchstart; the three affected long-press/selection tests pass locally.

### Show real Monaco actions in the demo

- **Issue:** The issue #3 follow-up clarified that the goal is to surface
  Monaco's available editor actions, not a demo-only action named “Host Monaco
  action” or a claim that the package can reproduce VS Code's full context menu.
- **Change:** Remove the fake action and use Monaco's supported actions in the
  demo. Document the boundary between standalone Monaco actions and VS Code
  workbench/extension commands, which the Monaco API does not expose as a full
  context-menu inventory. Replace the generic host placeholder with a real
  **Wrap selection** example.
- **Regression:** `npx playwright test --config playwright.config.ts -g "configured mobile actions update dynamically" --workers=1`
  failed before the change because the demo exposed only its explicitly
  registered placeholder action. It now verifies that a supported Monaco
  action appears, the placeholder does not, and the dynamic Wrap selection
  action edits the selected text. `npm run test:e2e -- --workers=1` passed all
  15 iPhone 13 WebKit tests afterward.
- **Build:** `npm run build` and `npm run build:demo` passed; the demo build
  reported the existing nested-CSS and large-bundle warnings.

### Keep double-tap selection attached to text after viewport movement

- **Issue:** [BribeFromTheHive/monaco-mobile#3](https://github.com/BribeFromTheHive/monaco-mobile/issues/3)
  reports iPhone double-taps that miss selection after the keyboard shifts the
  page and selection controls that appear detached from the selected word.
- **Change:** Match consecutive taps by Monaco's word range instead of screen
  coordinates, which can move when the mobile keyboard changes the viewport.
  The current tap still supplies the menu's screen anchor; the regression also
  checks handle and menu placement after the editor moves between taps.
- **Regression:** The focused Playwright command
  `npx playwright test --config playwright.config.ts -g "double tap still selects" --workers=1`
  failed before the fix because the
  selection remained empty after a 72 px editor movement between taps. It passed
  after the fix, including handle alignment and menu proximity to the word.
  `npm run test:e2e -- --workers=1` then passed all 15 iPhone 13 WebKit tests.
- **Build:** `npm run build` and `npm run build:demo` passed; the demo build
  reported the existing nested-CSS and large-bundle warnings.
- **Other report:** The initial cached-load syntax-highlighting symptom was
  not reproducible in the local demo. The demo bundles Monaco's TypeScript
  language contribution and starts the editor in TypeScript mode; keep this
  observation open for a device reproduction.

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
