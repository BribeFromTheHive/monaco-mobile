import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution';
import 'monaco-editor/esm/vs/language/typescript/monaco.contribution';
import { attachMonacoMobile } from '../src/index';
import '../src/style.css';
import './style.css';

globalThis.MonacoEnvironment = {
  getWorker(_workerId, label) {
    return label === 'typescript' || label === 'javascript' ? new tsWorker() : new editorWorker();
  },
};

const sample = `type Greeting = (name: string) => string;\n\nconst greet: Greeting = (name) => {\n  return \`Hello, \${name}!\`;\n};\n\nconsole.log(greet("Monaco Mobile"));`;
window.demoWrapSelectionRuns = 0;
const mount = document.querySelector<HTMLElement>('#editor')!;
let editor: monaco.editor.IStandaloneCodeEditor;
let mobile: ReturnType<typeof attachMonacoMobile>;
const disposedMenu = document.querySelector<HTMLElement>('#disposed-menu')!;
const disposedMainMenu = document.querySelector<HTMLButtonElement>('#disposed-main-menu')!;
const disposedActions = document.querySelector<HTMLElement>('#disposed-actions')!;
const disposedRecreate = document.querySelector<HTMLButtonElement>('#disposed-recreate')!;

function showDisposedMenu() {
  disposedMenu.hidden = false;
  disposedMainMenu.setAttribute('aria-expanded', 'false');
  disposedActions.hidden = true;
}

function createEditor() {
  disposedMenu.hidden = true;
  editor = monaco.editor.create(mount, { value: sample, language: 'typescript', theme: 'vs-dark', automaticLayout: true,
    minimap: { enabled: false }, quickSuggestions: { other: true, comments: false, strings: false }, suggestOnTriggerCharacters: true });
  mobile = attachMonacoMobile(editor, { clipboard: {
    async readText() { return window.demoClipboard; },
    async writeText(text) { window.demoClipboard = text; },
  }, customActions: () => [{ id: 'demo-rebuild-editor', label: 'Rebuild editor',
    run: () => {
      mobile.dispose();
      editor.dispose();
      createEditor();
    },
  }, { id: 'demo-dispose-editor', label: 'Dispose editor',
    isEnabled: () => Boolean(mount.querySelector('.monaco-editor')),
    run: (activeEditor) => activeEditor.dispose(),
  }, { id: 'demo-wrap-selection', label: 'Wrap selection',
    isEnabled: () => window.demoWrapSelectionEnabled,
    run: (activeEditor, selection) => {
      window.demoWrapSelectionRuns++;
      const model = activeEditor.getModel();
      if (selection && model) activeEditor.executeEdits('demo-wrap-selection', [{
        range: selection, text: `(${model.getValueInRange(selection)})`,
      }]);
    } }, { id: 'demo-tools-action', label: 'Demo tool', placement: 'tools',
    run: () => { /* Demonstrates a host-owned button placed in Tools. */ } }],
  editorActions: true });
  window.demoEditor = editor;
  window.demoMonaco = monaco;
  window.demoMobile = mobile;
  window.demoMobileWithoutClipboard = () => {
    mobile.dispose();
    mobile = attachMonacoMobile(editor, { clipboard: {}, editorActions: false });
    window.demoMobile = mobile;
  };
  editor.onDidDispose(showDisposedMenu);
}
disposedMainMenu.addEventListener('click', () => {
  const expanded = disposedMainMenu.getAttribute('aria-expanded') === 'true';
  disposedMainMenu.setAttribute('aria-expanded', String(!expanded));
  disposedActions.hidden = expanded;
});
disposedRecreate.addEventListener('click', () => {
  if (!mount.querySelector('.monaco-editor')) createEditor();
});
createEditor();
declare global {
  interface Window {
    demoEditor: monaco.editor.IStandaloneCodeEditor;
    demoMonaco: typeof monaco;
    demoMobile: ReturnType<typeof attachMonacoMobile>;
    demoMobileWithoutClipboard: () => void;
    demoClipboard: string;
    demoWrapSelectionEnabled: boolean;
    demoWrapSelectionRuns: number;
  }
}
