# Changelog

## Unreleased

### Add a compact mobile editing ribbon

- **Issue:** [BribeFromTheHive/monaco-mobile#4](https://github.com/BribeFromTheHive/monaco-mobile/issues/4) requests a fixed top ribbon for Edit, Find, Indent, Before, and After modes, with selection handling, deliberate Monaco actions, and Monaco Find/Replace controls docked beneath it.
- **Change:** Replace the mobile floating paged menu with a fixed-height Monaco overlay ribbon and a top-docked More panel. Keep long-press/context-menu requests, selection gestures and handles, Select Word/Line/All, clipboard actions, host actions, provider-dependent Rename Symbol, edge movement and Monaco's native Find/Replace behavior. Add multiline Tab/Untab using Monaco's configured tab size, preserve the editor's original padding on disposal, and leave desktop context menus alone. Ignore touch pointer events from ribbon and Find controls so their taps do not collapse editor selections. Update the package and demo documentation.
- **Regression:** A touch-based Before/After regression failed on both iPhone WebKit and Pixel Chromium before the pointer-handler fix: tapping the mode tab collapsed the selection to line 1, column 1. It passes after the fix and asserts the exact range immediately after both mode switches, then exercises edge movement with touch taps. `npm run test:e2e -- --workers=1` passed all 54 tests across iPhone WebKit and Pixel Chromium, including cursor-only movement, independent selection edges, spaces and tabs, selection line-boundary behavior, Find/Replace controls and undo, read-only search, provider-dependent Rename Symbol, host actions, desktop menus, and option restoration. The focused indentation regression also passed on both projects.
- **Build:** `npm run build` and `npm run build:demo` passed. The demo build retains the existing nested-CSS and large-bundle warnings.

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
