# monaco-mobile

**Proof of concept:** a small framework independent touch layer for Monaco Editor. It adds long press and double/triple tap selection, draggable range handles, a compact selection and clipboard menu, and Monaco's standard suggestion, snippet, and find contributions when an app uses `editor.api`.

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
  // Defaults to true; provide IDs to include specific registered Monaco actions.
  editorActions: ['editor.action.formatDocument'],
  onClipboardError(error, action) {
    console.error(`Clipboard ${action} failed`, error);
  },
  onAction(action) {
    // Optional host hook for actions such as paste.
  },
});

// The controller also cleans up automatically when Monaco disposes the editor.
// Call mobile.dispose() if you detach the mobile layer before disposing Monaco.
```

The built-in menu provides word, line, and document selection, plus copy, cut, paste, and delete when the selection, editability, and clipboard allow them. After **Select word**, **Select line**, or **Select all**, the menu refreshes for the new selection so clipboard actions are immediately available. Supply a partial clipboard adapter when the host needs custom permission handling.

By default, supported actions returned by Monaco are appended to the mobile menu. Use `editorActions: false` to disable them, or pass an array/a callback of action IDs to include a specific set. Explicit IDs also let a registered action appear only when its `isSupported()` precondition passes. `customActions` accepts an array or a callback that is reevaluated when the menu renders; each custom action can supply an `isEnabled` predicate and receives the current editor and selection. Call `mobile.refresh()` after host state changes that affect custom action availability. Built-in mobile commands are filtered from Monaco's actions to avoid duplicate entries. Calling `attachMonacoMobile` more than once for the same editor returns its existing controller.

This is Monaco action discovery, not a copy of the desktop right-click menu. Monaco's public action API exposes supported editor actions, while an action's `contextMenuGroupId` only describes whether an action should appear in that menu and its group; `getSupportedActions()` does not provide the desktop menu's complete rendered inventory. The VS Code menu also contains workbench and extension commands (for example, Chat, source actions, and file history) that do not belong to a standalone Monaco editor. Register editor actions or pass host commands through `customActions` when your application owns them. The demo uses Monaco's supported actions by default and includes a real host action, **Wrap selection**, to show how applications can add their own behavior.

Set `enabled: true` to force the touch layer on for desktop testing, or `enabled: false` to turn it off. The demo leaves this option unset so mobile controls follow the device and viewport defaults. Its TypeScript sample includes Monaco's TypeScript language service and worker, so Trigger Suggest can offer completions such as `console.log`, `console.warn`, and `console.error`.

The package does not provide language definitions or completion providers. Hosts remain responsible for their language-specific diagnostics and completion data.

## Demo and checks

```sh
npm install
npm run build
npm run test:e2e
npm run demo
npm pack --dry-run
```

The Playwright demo checks menu rendering, selection commands that keep the menu open, copy/cut/paste/delete enablement, configured host actions, Monaco action preconditions, clipboard adapter behavior, and cleanup when the editor is disposed. These checks are an early proof of concept suite, not broad device certification. The host app has separate Android Chromium, iOS WebKit, and Firefox touch regression tests.

MIT licensed.
