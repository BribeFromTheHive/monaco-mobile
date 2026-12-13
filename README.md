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

The built-in menu provides word, line, and document selection, plus copy. Cut and paste are included when the editor is editable. Supply a clipboard adapter when the host needs custom permission handling. Calling `attachMonacoMobile` more than once for the same editor returns its existing controller.

Set `enabled: true` to force the touch layer on for desktop testing, or `enabled: false` to turn it off. The demo leaves this option unset so mobile controls follow the device and viewport defaults. Its TypeScript sample uses Monaco's built-in TypeScript syntax support.

The package does not provide language definitions or completion providers. Hosts remain responsible for their language-specific diagnostics and completion data.

## Demo and checks

```sh
npm install
npm run build
npm run test:e2e
npm run demo
npm pack --dry-run
```

The Playwright demo checks menu rendering, line selection, clipboard adapter behavior, and cleanup when the editor is disposed. These checks are an early proof of concept suite, not broad device certification. The host app has separate Android Chromium, iOS WebKit, and Firefox touch regression tests.

MIT licensed.
