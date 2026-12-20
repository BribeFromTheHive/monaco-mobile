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

const samples = {
  find: `type Greeting = (name: string) => string;\n\nconst greet: Greeting = (name) => {\n  return \`Hello, \${name}!\`;\n};\n\nconsole.log(greet("Monaco Mobile"));\nconsole.log(greet("Touch editor"));`,
  selection: `type Player = {\n  name: string;\n  score: number;\n};\n\nconst formatPlayerName = (player: Player) => {\n  return player.name.trim();\n};\n\nconst currentPlayer: Player = { name: "Ada", score: 42 };\nconsole.log(formatPlayerName(currentPlayer));`,
  ribbon: `const renderCard = (title: string, count: number) => {\n  if (count > 0) {\n    return { title, count, visible: true };\n  }\n\n  return { title, count: 0, visible: false };\n};\n\nconsole.log(renderCard("Matches", 3));`,
  app: `import { attachMonacoMobile } from 'monaco-mobile';\n\nconst mobile = attachMonacoMobile(editor, {\n  editorActions: true,\n  customActions: () => [{\n    id: 'format-document',\n    label: 'Format document',\n    run: (editor) => editor.getAction('editor.action.formatDocument')?.run(),\n  }],\n});\n\n// Dispose the touch controls before replacing the editor.\nmobile.dispose();`,
} as const;

const exampleModes = { find: 'find', selection: 'select', ribbon: 'indent', app: 'edit' } as const;
let editor: monaco.editor.IStandaloneCodeEditor;
let mobileEditor: monaco.editor.IStandaloneCodeEditor;
let plainEditor: monaco.editor.IStandaloneCodeEditor | undefined;
let mobile: ReturnType<typeof attachMonacoMobile>;
const themeToggle = document.querySelector<HTMLButtonElement>('#theme-toggle')!;
const editorFrame = document.querySelector<HTMLElement>('.editor-frame')!;
const touchDevice = navigator.maxTouchPoints > 0;
const tabletSizedTouchDevice = touchDevice && (screen.width <= 1200 || /iPad|Android/i.test(navigator.userAgent));
const mobileDemo = matchMedia('(max-width: 700px)').matches || tabletSizedTouchDevice;
if (mobileDemo) document.documentElement.dataset.mobileDemo = '';
let activeView: 'portrait' | 'landscape' | 'plain' = 'portrait';
let ribbonMode: keyof typeof exampleModes = 'find';
let savedMobileState: { position: monaco.IPosition | null; selection: monaco.Selection | null; scrollTop: number; scrollLeft: number; find: string; replace: string } | undefined;
window.demoEditorCreationCount = 0;
window.demoAttachmentCount = 0;
window.demoPlainEditorCreationCount = 0;
const savedTheme = localStorage.getItem('monaco-mobile-demo-theme');
let activeTheme: 'light' | 'dark' = savedTheme === 'light' || savedTheme === 'dark'
  ? savedTheme : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
function setTheme(theme: 'light' | 'dark') {
  activeTheme = theme;
  document.documentElement.dataset.theme = theme;
  monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'vs');
  themeToggle.setAttribute('aria-pressed', String(theme === 'dark'));
  themeToggle.setAttribute('aria-label', `Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`);
  themeToggle.querySelector('span')!.textContent = theme === 'dark' ? 'Light' : 'Dark';
  localStorage.setItem('monaco-mobile-demo-theme', theme);
  for (const image of document.querySelectorAll<HTMLImageElement>('[data-light-src][data-dark-src]')) {
    image.src = image.dataset[theme === 'dark' ? 'darkSrc' : 'lightSrc']!;
  }
  if (mobile) mobile.refresh();
}
setTheme(activeTheme);
themeToggle.addEventListener('click', () => setTheme(activeTheme === 'dark' ? 'light' : 'dark'));

window.demoWrapSelectionRuns = 0;
const mount = document.querySelector<HTMLElement>('#editor')!;
const disposedMenu = document.querySelector<HTMLElement>('#disposed-menu')!;
const disposedMainMenu = document.querySelector<HTMLButtonElement>('#disposed-main-menu')!;
const disposedActions = document.querySelector<HTMLElement>('#disposed-actions')!;
const disposedRecreate = document.querySelector<HTMLButtonElement>('#disposed-recreate')!;

function showDisposedMenu() {
  disposedMenu.hidden = false;
  disposedMainMenu.setAttribute('aria-expanded', 'false');
  disposedActions.hidden = true;
}

function getMobileOptions() {
  return {
    // The package intentionally defaults to touch-only. The demo's desktop
    // comparison is explicit opt-in so its ribbon is usable with a mouse.
    enabled: true,
    clipboard: {
      async readText() { return window.demoClipboard; },
      async writeText(text: string) { window.demoClipboard = text; },
    },
    customActions: () => [{ id: 'demo-rebuild-editor', label: 'Rebuild editor',
      run: () => { mobile.dispose(); mobileEditor.dispose(); plainEditor?.dispose(); plainEditor = undefined; createEditor(); },
    }, { id: 'demo-dispose-editor', label: 'Dispose editor',
      isEnabled: () => Boolean(mount.querySelector('.monaco-editor')),
      run: (activeEditor: monaco.editor.IStandaloneCodeEditor) => activeEditor.dispose(),
    }, { id: 'demo-wrap-selection', label: 'Wrap selection', placement: 'tools',
      isEnabled: () => window.demoWrapSelectionEnabled,
      run: (activeEditor: monaco.editor.IStandaloneCodeEditor, selection: monaco.Selection | null) => {
        window.demoWrapSelectionRuns++;
        const model = activeEditor.getModel();
        if (selection && model) activeEditor.executeEdits('demo-wrap-selection', [{
          range: selection, text: `(${model.getValueInRange(selection)})`,
        }]);
      } }],
    editorActions: true,
  };
}
function attachMobile(target: monaco.editor.IStandaloneCodeEditor) {
  window.demoAttachmentCount++;
  return attachMonacoMobile(target, getMobileOptions());
}

function createEditor() {
  disposedMenu.hidden = true;
  mobileEditor = monaco.editor.create(mount, { value: samples.find, language: 'typescript', theme: activeTheme === 'dark' ? 'vs-dark' : 'vs', automaticLayout: true,
    minimap: { enabled: false }, quickSuggestions: { other: true, comments: false, strings: false }, suggestOnTriggerCharacters: true });
  window.demoEditorCreationCount++;
  editor = mobileEditor;
  mobile = attachMobile(mobileEditor);
  window.demoEditor = editor;
  window.demoMobileEditor = mobileEditor;
  window.demoMonaco = monaco;
  window.demoMobile = mobile;
  window.demoMobileWithoutClipboard = () => {
    mobile.dispose();
    mobile = attachMonacoMobile(editor, { clipboard: {}, editorActions: false });
    window.demoMobile = mobile;
  };
  mobileEditor.onDidDispose(showDisposedMenu);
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
if (!mobileDemo) mobile.showRibbon();

function setView(view: 'portrait' | 'landscape' | 'plain') {
  if (mobileDemo) return;
  if (view === 'plain' && !plainEditor) {
    plainEditor = monaco.editor.create(document.querySelector<HTMLElement>('#plain-editor')!, {
      model: mobileEditor.getModel(), theme: activeTheme === 'dark' ? 'vs-dark' : 'vs', automaticLayout: true,
      minimap: { enabled: false }, quickSuggestions: { other: true, comments: false, strings: false }, suggestOnTriggerCharacters: true,
    });
    window.demoPlainEditorCreationCount++;
  }
  if (view === 'plain') {
    savedMobileState = { position: mobileEditor.getPosition(), selection: mobileEditor.getSelection(),
      scrollTop: mobileEditor.getScrollTop(), scrollLeft: mobileEditor.getScrollLeft(),
      find: mount.querySelector<HTMLInputElement>('[data-testid="find-input"]')?.value ?? '',
      replace: mount.querySelector<HTMLInputElement>('[data-testid="replace-input"]')?.value ?? '' };
    document.querySelector<HTMLElement>('#editor')!.hidden = true;
    document.querySelector<HTMLElement>('#plain-editor')!.hidden = false;
    editor = plainEditor!;
    if (savedMobileState?.position) editor.setPosition(savedMobileState.position);
    if (savedMobileState?.selection) editor.setSelection(savedMobileState.selection);
    if (savedMobileState) editor.setScrollPosition({ scrollTop: savedMobileState.scrollTop, scrollLeft: savedMobileState.scrollLeft });
    mobile.dispose();
  } else {
    if (activeView === 'plain' && plainEditor) {
      document.querySelector<HTMLElement>('#plain-editor')!.hidden = true;
      document.querySelector<HTMLElement>('#editor')!.hidden = false;
      editor = mobileEditor;
      mobile = attachMobile(mobileEditor);
      window.demoMobile = mobile;
      mobile.showRibbon(ribbonMode);
      if (savedMobileState?.find || savedMobileState?.replace) requestAnimationFrame(() => {
        const find = mount.querySelector<HTMLInputElement>('[data-testid="find-input"]');
        const replace = mount.querySelector<HTMLInputElement>('[data-testid="replace-input"]');
        if (find) { find.value = savedMobileState!.find; find.dispatchEvent(new Event('input', { bubbles: true })); }
        if (replace) { replace.value = savedMobileState!.replace; replace.dispatchEvent(new Event('input', { bubbles: true })); }
      });
    }
    editorFrame.dataset.orientation = view;
    editorFrame.dataset.view = view;
    mobile.refresh();
  }
  activeView = view;
  editorFrame.dataset.view = view;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
    button.setAttribute('aria-pressed', String(button.dataset.view === view));
  }
  const rotate = document.querySelector<HTMLButtonElement>('#rotate-preview')!;
  rotate.disabled = view === 'plain';
  rotate.setAttribute('aria-label', `Rotate preview to ${view === 'portrait' ? 'landscape' : 'portrait'}`);
  rotate.title = `Rotate preview to ${view === 'portrait' ? 'landscape' : 'portrait'}`;
  window.demoEditor = editor;
  requestAnimationFrame(() => editor.layout());
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-view]')) {
  button.addEventListener('click', () => setView(button.dataset.view as 'portrait' | 'landscape' | 'plain'));
}
document.querySelector<HTMLButtonElement>('#rotate-preview')!.addEventListener('click', () => {
  setView(activeView === 'portrait' ? 'landscape' : 'portrait');
});

const editorCard = document.querySelector<HTMLElement>('[data-editor-card]')!;
const exampleTabs = [...document.querySelectorAll<HTMLButtonElement>('[data-example]')];
const examplePanels = [...document.querySelectorAll<HTMLElement>('[data-panel]')];

function activateExample(example: keyof typeof samples) {
  for (const tab of exampleTabs) {
    const active = tab.dataset.example === example;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
  }
  for (const panel of examplePanels) {
    const active = panel.dataset.panel === example;
    panel.hidden = !active;
    if (active) (panel.querySelector<HTMLElement>('[data-editor-slot]') ?? panel).appendChild(editorCard);
  }

  const model = editor.getModel();
  if (!model) return;
  if (model.getValue() !== samples[example]) model.setValue(samples[example]);
  const mode = exampleModes[example];
  const target = example === 'find' ? 'greet'
    : example === 'selection' ? 'formatPlayerName'
      : example === 'ribbon' ? 'return { title, count, visible: true };'
        : 'attachMonacoMobile';
  const offset = model.getValue().indexOf(target);
  if (offset >= 0) {
    const start = model.getPositionAt(offset);
    const end = model.getPositionAt(offset + target.length);
    editor.setSelection({ startLineNumber: start.lineNumber, startColumn: start.column,
      endLineNumber: end.lineNumber, endColumn: end.column }, 'demo-example');
    editor.revealRangeInCenterIfOutsideViewport({ startLineNumber: start.lineNumber, startColumn: start.column,
      endLineNumber: end.lineNumber, endColumn: end.column });
  }
  document.querySelectorAll<HTMLElement>('.editor-context').forEach((label) => {
    label.textContent = example === 'find' ? 'TypeScript · Find & replace'
      : example === 'selection' ? 'TypeScript · Touch selection'
        : example === 'ribbon' ? 'TypeScript · Ribbon tools' : 'TypeScript · App setup';
  });
  ribbonMode = mode;
  if (activeView !== 'plain') mobile.showRibbon(mode);
  requestAnimationFrame(() => editor.layout());
}

for (const tab of exampleTabs) {
  tab.addEventListener('click', () => activateExample(tab.dataset.example as keyof typeof samples));
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = exampleTabs.indexOf(tab);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? exampleTabs.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + exampleTabs.length) % exampleTabs.length;
    exampleTabs[next]?.focus();
    activateExample(exampleTabs[next]?.dataset.example as keyof typeof samples);
  });
}
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-open-example]')) {
  button.addEventListener('click', () => activateExample(button.dataset.openExample as keyof typeof samples));
}
declare global {
  interface Window {
    demoEditor: monaco.editor.IStandaloneCodeEditor;
    demoMobileEditor: monaco.editor.IStandaloneCodeEditor;
    demoMonaco: typeof monaco;
    demoMobile: ReturnType<typeof attachMonacoMobile>;
    demoMobileWithoutClipboard: () => void;
    demoClipboard: string;
    demoWrapSelectionEnabled: boolean;
    demoWrapSelectionRuns: number;
    demoEditorCreationCount: number;
    demoAttachmentCount: number;
    demoPlainEditorCreationCount: number;
  }
}
