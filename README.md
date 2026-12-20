# Monaco Mobile

**Proof of concept:** a framework independent touch layer for Monaco Editor. It adds long press and double/triple tap selection, draggable range handles, and a responsive editing ribbon docked at the top of the editor. The ribbon has Edit, Find, Blocks, and Select tabs; Blocks keeps Indent and Outdent and adds `[]`, `{}`, and `()` wrapping commands. Its Select controls move the caret or either edge of a range.

Try the [working Monaco Mobile demo](https://bribefromthehive.github.io/monaco-mobile/). For a real application using the package, review the [vJass2Lua web app](https://bribefromthehive.github.io/vjass2lua-react/) and its [GitHub repository](https://github.com/BribeFromTheHive/vjass2lua-react). This is an independent proof-of-concept project; the demo source lives in `demo/` and can be run locally with `npm run demo`.

## Install

```sh
npm install monaco-mobile monaco-editor
```

## Use

```ts
import { attachMonacoMobile } from 'monaco-mobile';
import 'monaco-mobile/style.css';

const mobile = attachMonacoMobile(editor, {
  // Defaults to touch-capable devices and viewports up to 700px.
  // Defaults to the editor's readOnly option.
  editable: true,
  // Optional. Add host actions that can be enabled dynamically.
  customActions: () => [{
    id: 'wrap-selection',
    label: 'Wrap selection',
    isEnabled: (_editor, selection) => Boolean(selection && !selection.isEmpty()),
    run(editor, selection) {
      if (!selection) return;
      editor.executeEdits('wrap-selection', [{ range: selection, text: `call(${editor.getModel()?.getValueInRange(selection) ?? ''})` }]);
    },
  }],
  // Defaults to a deliberate set of supported Monaco editing actions.
  editorActions: true,
  onClipboardError(error, action) {
    console.error(`Clipboard ${action} failed`, error);
  },
  onAction(action) {
    // Optional host hook for actions such as paste.
  },
});

// Open a particular ribbon mode from a host control when needed.
mobile.showRibbon('edit');

// The controller cleans up automatically when Monaco disposes the editor.
// Call mobile.dispose() if you detach the mobile layer before disposing Monaco.
```

On mobile, long press and the editor's context-menu request open the ribbon at the top of the editor. The start handle sits above the selected text and the end handle below it; dragging either endpoint past the other switches their visual orientation. Edit has Cut, Copy, Paste, Delete, Undo, and Redo when supported; **Main menu** contains host actions and the Auto-hide ribbon setting. Find docks Monaco's existing Find/Replace widget below the ribbon. Blocks applies Monaco's tab size to selected lines and offers paired delimiters. Empty selections insert a pair with the caret between it; `[]` and `()` wrap selected text, while `{}` formats complete selected lines as an indented block. Select provides four caret arrows, Home/End, and Word −/Word + controls that operate on the selected Before or After edge; tapping the active Select tab toggles the edge and shows a directional icon. Switching tabs preserves selection and scroll position.

Ribbon controls wrap naturally at narrow widths. The top-right collapse control shows two rows at a time when the ribbon wraps beyond two rows; it moves through those rows in two-row steps, then hides or reveals the ribbon. Auto-hide hides the command rows when focus leaves both Monaco and the ribbon controls, and restores them when editing resumes. Manual collapse and Auto-hide keep independent state.

Call `mobile.showRibbon('edit' | 'find' | 'indent' | 'select' | 'tools')` to open a mode explicitly. The `before` and `after` values remain accepted as compatibility aliases for Select and set its active edge. `editorActions: false` disables Monaco actions in Tools; an array or callback selects action IDs, and explicit IDs are included only when Monaco reports the action as supported at the current model and selection. The default action list is curated so unrelated actions are not shown. `customActions` accepts an array or a callback reevaluated whenever the ribbon renders; each custom action can supply an `isEnabled` predicate, an `icon`, and a `placement` of `edit`, `find`, `indent`, `select`, `tools`, or `main-menu` (the default). Placed actions appear in that ribbon tab; unplaced actions appear in Main menu. Each action receives the current editor and selection. Call `mobile.refresh()` after host state changes that affect custom action availability. Built-in mobile commands are filtered from Monaco actions to avoid duplicates.

This is Monaco standalone action discovery, not a copy of the VS Code desktop right-click menu. Monaco's public action API exposes supported editor actions, while an action's `contextMenuGroupId` only describes whether an action should appear in that menu and its group; `getSupportedActions()` does not provide the desktop menu's complete rendered inventory. The VS Code menu also contains workbench and extension commands (for example, Chat, source actions, and file history) that do not belong to a standalone Monaco editor. Register editor actions or pass host commands through `customActions` when your application owns them. Rename Symbol and refactors appear only when Monaco's current model and providers support them, and use Monaco's own command flows.

Set `enabled: true` to force-enable the touch layer for desktop testing, or `enabled: false` to turn it off. The demo leaves this option unset so mobile controls follow the device and viewport defaults. Its TypeScript sample includes Monaco's TypeScript language service and worker, so Trigger Suggest can offer completions such as `console.log`, `console.warn`, and `console.error`.

The package does not provide language definitions or completion providers. Hosts remain responsible for their language-specific diagnostics and completion data.

## Demo and checks

```sh
npm install
npm run build
npm run test:e2e
npm run demo
npm pack --dry-run
```

The Playwright demo checks both supported mobile projects (iPhone WebKit and Pixel Chromium), including ribbon modes, selection movement and handles, indentation, Find/Replace, host actions, provider-dependent Rename Symbol, clipboard behavior, and cleanup. A desktop pointer test checks that desktop right-click does not open the mobile ribbon. Emulated mobile projects do not replace physical-device checks for software-keyboard visibility and native selection behavior.

## Monaco compatibility

The package is built and consumed from its packed tarball in the CI compatibility matrix. The browser rows below are Playwright emulation, not real devices; physical iPhone and Android behavior remains unverified.

| Resolved Monaco | Browser engines | Device target | Result |
| --- | --- | --- | --- |
| 0.44.0 (minimum peer) | WebKit, Chromium | iPhone / Pixel emulation | Build and packed-consumer suite passed locally |
| 0.52.0 (development pin) | WebKit, Chromium | iPhone / Pixel emulation | Build and packed-consumer suite passed locally |
| 0.58.0 (latest stable in peer range, checked 2026-12-20) | WebKit, Chromium | iPhone / Pixel emulation | Build and packed-consumer suite passed locally |

The packed-consumer suite imports `monaco-mobile` and `monaco-mobile/style.css`, creates an editor in an arbitrary-ID host, checks touch selection, Find, a host action, disposal, and reattachment, and fails on page errors. Reproduce one matrix row with:

```sh
npm ci
npm install --no-save --package-lock=false monaco-editor@0.44.0
npm run build
npm pack
npm install --no-save --package-lock=false ./monaco-mobile-0.5.9.tgz
npm run test:consumer
```

Change `0.44.0` to `0.52.0` or `0.58.0` to reproduce the other rows. The compatibility workflow prints the exact installed version and does not update the normal lockfile. Full-width ribbon placement uses Monaco's top-right preference so it remains left-aligned while avoiding the offscreen shift from top-center placement.

## Selection replay coverage

The seeded touch replay uses WebKit and Chromium emulation and includes a 15 px painted-stem sensitivity check. A WebKit run reproduced stale tap state after a ribbon change and blur: the next double tap was expected to select `greet` but returned an empty selection. Resetting the tap sequence at ribbon and outside interactions makes that replay pass. Chromium verifies the initial selection and sensitivity check, but its full ribbon/blur replay remains unverified because Playwright reports that the mobile ribbon tab is intercepted by the example panel. Find is covered elsewhere, but not in this continuous replay. Touch drags of both handles, a native touch-pan gesture, and real-device behavior also remain unverified. Failure artifacts include the seed, action sequence, first failure state, screenshots, and Playwright trace.

MIT licensed.
