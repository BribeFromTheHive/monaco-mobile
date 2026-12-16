import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import 'monaco-editor/esm/vs/basic-languages/typescript/typescript.contribution';
import { attachMonacoMobile } from '../src/index';
import '../src/style.css';
import './style.css';

const sample = `type Greeting = (name: string) => string;\n\nconst greet: Greeting = (name) => {\n  return \`Hello, \${name}!\`;\n};\n\nconsole.log(greet("Monaco Mobile"));`;
const mount = document.querySelector<HTMLElement>('#editor')!;
let editor: monaco.editor.IStandaloneCodeEditor;
let mobile: ReturnType<typeof attachMonacoMobile>;

function createEditor() {
  editor = monaco.editor.create(mount, { value: sample, language: 'typescript', theme: 'vs-dark', automaticLayout: true,
    minimap: { enabled: false }, quickSuggestions: { other: true, comments: false, strings: false }, suggestOnTriggerCharacters: true });
  editor.addAction({ id: 'demo.mobile-host-action', label: 'Host Monaco action', precondition: 'editorHasSelection',
    contextMenuGroupId: '9_cutcopypaste', run: (activeEditor) => {
      const selection = activeEditor.getSelection();
      window.demoMonacoActionSelection = selection && activeEditor.getModel()
        ? activeEditor.getModel()!.getValueInRange(selection) : '';
    } });
  mobile = attachMonacoMobile(editor, { clipboard: {
    async readText() { return window.demoClipboard; },
    async writeText(text) { window.demoClipboard = text; },
  }, customActions: () => [{ id: 'demo-configured-action', label: 'Configured action',
    isEnabled: () => window.demoConfiguredActionEnabled,
    run: (activeEditor, selection) => { window.demoConfiguredActionSelection = selection && activeEditor.getModel()
      ? activeEditor.getModel()!.getValueInRange(selection) : ''; } }],
  editorActions: () => ['demo.mobile-host-action'] });
  window.demoEditor = editor;
  window.demoMobile = mobile;
  window.demoMobileWithoutClipboard = () => {
    mobile.dispose();
    mobile = attachMonacoMobile(editor, { clipboard: {}, editorActions: false });
    window.demoMobile = mobile;
  };
  document.querySelector<HTMLButtonElement>('#dispose')!.disabled = false;
}
document.querySelector<HTMLButtonElement>('#dispose')!.addEventListener('click', () => {
  mobile.dispose(); editor.dispose(); mount.replaceChildren();
  document.querySelector<HTMLButtonElement>('#dispose')!.disabled = true;
});
document.querySelector<HTMLButtonElement>('#recreate')!.addEventListener('click', () => {
  if (!mount.querySelector('.monaco-editor')) createEditor();
});
createEditor();
declare global {
  interface Window {
    demoEditor: monaco.editor.IStandaloneCodeEditor;
    demoMobile: ReturnType<typeof attachMonacoMobile>;
    demoMobileWithoutClipboard: () => void;
    demoClipboard: string;
    demoConfiguredActionEnabled: boolean;
    demoConfiguredActionSelection: string;
    demoMonacoActionSelection: string;
  }
}
