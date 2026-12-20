import * as monaco from 'monaco-editor/esm/vs/editor/editor.api';
import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
import 'monaco-editor/esm/vs/language/typescript/monaco.contribution';
import { attachMonacoMobile } from 'monaco-mobile';
import 'monaco-mobile/style.css';

globalThis.MonacoEnvironment = {
  getWorker(_workerId, label) { return label === 'typescript' || label === 'javascript' ? new tsWorker() : new editorWorker(); },
};
const editor = monaco.editor.create(document.querySelector<HTMLElement>('#editor')!, {
  value: 'const greeting = "hello";\nconsole.log(greeting);', language: 'typescript', minimap: { enabled: false },
});
let hostActionCount = 0;
let mobile = attachMonacoMobile(editor, { enabled: true, editorActions: true,
  customActions: () => [{ id: 'consumer-host-action', label: 'Host action', placement: 'tools', run: () => { hostActionCount++; } }],
});
mobile.showRibbon('find');

declare global {
  interface Window { consumer: { editor: typeof editor; hostActionCount: number; dispose(): void; reattach(): void; refresh(): void } }
}
window.consumer = {
  editor,
  get hostActionCount() { return hostActionCount; },
  refresh() { mobile.refresh(); },
  dispose() { mobile.dispose(); },
  reattach() { mobile = attachMonacoMobile(editor, { enabled: true, editorActions: true,
    customActions: () => [{ id: 'consumer-host-action', label: 'Host action', placement: 'tools', run: () => { hostActionCount++; } }],
  }); mobile.showRibbon('find'); },
};
