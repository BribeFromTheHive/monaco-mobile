import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import { attachMonacoMobile } from '../src/index';
import '../src/style.css';
import './style.css';

const sample = `library Demo initializer Init\n\nfunction Init takes nothing returns nothing\n    call BJDebugMsg("Hello from vJASS")\nendfunction`;
const mount = document.querySelector<HTMLElement>('#editor')!;
let editor: monaco.editor.IStandaloneCodeEditor;
let mobile: ReturnType<typeof attachMonacoMobile>;

function createEditor() {
  editor = monaco.editor.create(mount, { value: sample, language: 'plaintext', theme: 'vs-dark', automaticLayout: true,
    minimap: { enabled: false }, quickSuggestions: { other: true, comments: false, strings: false }, suggestOnTriggerCharacters: true });
  mobile = attachMonacoMobile(editor, { enabled: true, clipboard: {
    async readText() { return window.demoClipboard; },
    async writeText(text) { window.demoClipboard = text; },
  } });
  window.demoEditor = editor;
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
declare global { interface Window { demoEditor: monaco.editor.IStandaloneCodeEditor; demoClipboard: string } }
