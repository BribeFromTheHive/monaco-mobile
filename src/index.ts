import type { editor as monacoEditor } from 'monaco-editor';
import { Selection as MonacoSelection } from 'monaco-editor';

// editor.api omits these built-in contributions. Import them here so the
// package restores Monaco's native suggestions, snippets, and find widget.
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestInlineCompletions';
import 'monaco-editor/esm/vs/editor/contrib/snippet/browser/snippetController2';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController';
import 'monaco-editor/esm/vs/editor/contrib/rename/browser/rename';

export type MonacoMobileAction = 'word' | 'line' | 'all' | 'copy' | 'cut' | 'paste' | 'delete';
export type MonacoMobileRibbonMode = 'edit' | 'find' | 'indent' | 'select' | 'tools' | 'before' | 'after';
export type MonacoMobileActionPlacement = 'edit' | 'find' | 'indent' | 'select' | 'tools' | 'main-menu';
export type MonacoMobilePosition = { lineNumber: number; column: number };
export type MonacoMobileCustomAction = {
    id: string;
    label: string;
    icon?: string;
    placement?: MonacoMobileActionPlacement;
    isEnabled?: (editor: monacoEditor.IStandaloneCodeEditor, selection: Selection | null) => boolean;
    run: (editor: monacoEditor.IStandaloneCodeEditor, selection: Selection | null) => void | Promise<void>;
};

export type MonacoMobileOptions = {
    /** Force-enable or disable touch UI. By default it is enabled on touch or narrow viewports. */
    enabled?: boolean;
    /** Whether the editor accepts text edits. Defaults to Monaco's readOnly option. */
    editable?: boolean;
    /** Replace the built-in actions. Selection-specific actions are filtered and clipboard actions are promoted when selected text exists. */
    actions?: MonacoMobileAction[];
    /** Add host actions to the mobile menu. A callback is reevaluated whenever the menu opens or refresh() is called. */
    customActions?: readonly MonacoMobileCustomAction[] | (() => readonly MonacoMobileCustomAction[]);
    /** Include the curated Monaco editing actions in More, or list explicit action IDs to add. */
    editorActions?: boolean | readonly string[] | (() => readonly string[]);
    /** Override clipboard access; useful for permission-aware host applications. */
    clipboard?: Partial<Pick<Clipboard, 'readText' | 'writeText'>>;
    onClipboardError?: (error: unknown, action: 'copy' | 'cut' | 'paste') => void;
    /** Notify the host after a menu action, for application-specific behavior. */
    onAction?: (action: MonacoMobileAction) => void;
};

export type MonacoMobileController = { dispose(): void; refresh(): void; showRibbon(mode?: MonacoMobileRibbonMode): void };
type Editor = monacoEditor.IStandaloneCodeEditor;
type Selection = import('monaco-editor').Selection;
type Gesture = { x: number; y: number; position?: MonacoMobilePosition; initialSelection?: Selection; moved: boolean; longPressed: boolean; timer: number };
type Drag = { edge: 'start' | 'end'; fixed: MonacoMobilePosition; moving: MonacoMobilePosition; pointerId: number };
type Point = { x: number; y: number };
type MenuEntry = { id: string; label: string; mobileAction?: MonacoMobileAction; customAction?: MonacoMobileCustomAction; editorAction?: monacoEditor.IEditorAction; icon?: string };

const defaultActions: MonacoMobileAction[] = ['word', 'line', 'all', 'copy', 'cut', 'paste', 'delete'];
const attachedEditors = new WeakMap<Editor, MonacoMobileController>();
const actionLabels: Record<MonacoMobileAction, string> = {
    word: 'Select word', line: 'Select line', all: 'Select all', copy: 'Copy', cut: 'Cut', paste: 'Paste', delete: 'Delete',
};
const actionIcons: Partial<Record<MonacoMobileAction, string>> = {
    word: '<path d="M15 5 8 12l7 7"/><path d="M20 5 13 12l7 7"/>',
    line: '<path d="M5 4v16M20 7H9m0 0 4-4m-4 4 4 4"/><path d="M19 4v16M4 17h11m0 0-4-4m4 4-4 4"/>',
    all: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5m11-5v5h-5"/>',
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2"/>',
    cut: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="m8 8 12 12M8 16 20 4"/>',
    paste: '<rect x="5" y="5" width="14" height="17" rx="2"/><path d="M9 5V3h6v2M9 12h6M9 16h6"/>',
    delete: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3"/>',
};
const editorActionIcons: Record<string, string> = {
    'editor.action.rename': '<path d="m14 5 5 5M4 20l4.5-1 9.8-9.8a2.1 2.1 0 0 0-3-3L5.5 16 4 20Z"/>',
    'editor.action.refactor': '<path d="M8 3h8v4H8zM5 7h14v4H5zM8 11h8v10H8z"/>',
    'editor.action.quickFix': '<path d="M9 18h6M10 21h4M8 14a6 6 0 1 1 8 0c-.8.7-1 1.2-1 2H9c0-.8-.2-1.3-1-2Z"/>',
    'editor.action.sourceAction': '<path d="m14 4 6 6M13 5l6 6M4 20l4.5-1L19 8.5 15.5 5 5 15.5 4 20Z"/>',
    'editor.action.formatDocument': '<path d="M5 4h14M5 8h10M5 12h14M5 16h10M5 20h14"/>',
    'editor.action.formatSelection': '<path d="M4 5h16M4 12h11M4 19h16"/>',
    'editor.action.organizeImports': '<path d="M5 5h14M5 12h14M5 19h9M16 17l2 2 3-4"/>',
    'editor.action.triggerSuggest': '<path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 16l.7 2.3L22 19l-2.3.7L19 22l-.7-2.3L16 19l2.3-.7L19 16Z"/>',
};
const editorActionLabels: Record<string, string> = {
    'editor.action.rename': 'Rename Symbol',
    'editor.action.refactor': 'Refactor',
    'editor.action.quickFix': 'Quick Fix',
    'editor.action.formatDocument': 'Format Document',
    'editor.action.formatSelection': 'Format Selection',
    'editor.action.organizeImports': 'Organize Imports',
    'editor.action.triggerSuggest': 'Suggest',
};
const fallbackEditorActionIcon = '<path d="M4 5h16M4 12h16M4 19h16"/>';
const ribbonModes: { id: MonacoMobileRibbonMode; label: string }[] = [
    { id: 'edit', label: 'Edit' }, { id: 'find', label: 'Find' }, { id: 'indent', label: 'Blocks' },
    { id: 'select', label: 'Select' }, { id: 'tools', label: 'Tools' },
];
const curatedEditorActionIds = new Set([
    'actions.find', 'editor.action.startFindReplaceAction', 'editor.action.rename',
    'editor.action.refactor', 'editor.action.quickFix', 'editor.action.sourceAction',
    'editor.action.formatDocument', 'editor.action.formatSelection', 'editor.action.organizeImports',
    'editor.action.triggerSuggest',
]);
const duplicateEditorActionIds = new Set([
    'editor.action.selectAll', 'editor.action.clipboardCopyAction', 'editor.action.clipboardCutAction',
    'editor.action.clipboardPasteAction', 'editor.action.deleteLeft',
]);
const excludedEditorActionIds = new Set(['editor.action.resetSuggestSize', 'editor.action.sourceAction']);
const inside = (position: MonacoMobilePosition, selection: Selection) => {
    const afterStart = position.lineNumber > selection.startLineNumber ||
        (position.lineNumber === selection.startLineNumber && position.column >= selection.startColumn);
    const beforeEnd = position.lineNumber < selection.endLineNumber ||
        (position.lineNumber === selection.endLineNumber && position.column <= selection.endColumn);
    return afterStart && beforeEnd;
};
const before = (a: MonacoMobilePosition, b: MonacoMobilePosition) =>
    a.lineNumber < b.lineNumber || (a.lineNumber === b.lineNumber && a.column <= b.column);
const isMobile = () => typeof navigator !== 'undefined' &&
    (navigator.maxTouchPoints > 0 || window.matchMedia('(max-width: 700px)').matches);

/** Attach touch selection, draggable range handles, and a compact mobile editing ribbon to Monaco. */
export function attachMonacoMobile(editor: Editor, options: MonacoMobileOptions = {}): MonacoMobileController {
    const attached = attachedEditors.get(editor);
    if (attached) return attached;
    const enabled = options.enabled ?? isMobile();
    if (!enabled) return { dispose() {}, refresh() {}, showRibbon() {} };
    const node = editor.getDomNode();
    if (!node) return { dispose() {}, refresh() {}, showRibbon() {} };

    const ribbonHost = node.parentElement ?? node;
    const handleHost = node.querySelector<HTMLElement>('.overflow-guard') ?? node;
    node.dataset.monacoMobile = 'true';
    const isEditable = () => options.editable ?? !editor.getRawOptions().readOnly;
    const clipboard = options.clipboard ?? (typeof navigator !== 'undefined' ? navigator.clipboard : undefined);
    const configuredActions = options.actions ?? defaultActions;
    const touchMenu = document.createElement('div');
    touchMenu.className = 'monaco-mobile-ribbon';
    touchMenu.setAttribute('role', 'group');
    touchMenu.setAttribute('aria-label', 'Mobile editing ribbon');
    touchMenu.dataset.testid = 'touch-editing-ribbon';
    const themeClass = node.classList.contains('vs-dark') ? 'monaco-mobile-dark' : 'monaco-mobile-light';
    touchMenu.classList.add(themeClass);
    const handleLayer = document.createElement('div');
    handleLayer.className = 'touch-selection-handles';
    handleLayer.setAttribute('aria-hidden', 'false');
    const handles = {} as Record<'start' | 'end', HTMLButtonElement>;
    for (const edge of ['start', 'end'] as const) {
        const handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'touch-selection-handle';
        handle.setAttribute('aria-label', `Move selection ${edge}`);
        handle.dataset.testid = `touch-selection-handle-${edge}`;
        handle.classList.add(themeClass);
        handle.style.display = 'none';
        handles[edge] = handle;
    }

    let disposed = false;
    let gesture: Gesture | null = null;
    let pendingTouchSelection: Selection | undefined;
    let tapSequence: { position: MonacoMobilePosition; at: number; count: number } | null = null;
    let ribbonExpandTap: { x: number; y: number; position: MonacoMobilePosition; at: number } | null = null;
    let suppressRibbonClickUntil = 0;
    let drag: Drag | null = null;
    let menuAnchor: { x: number; y: number; position: MonacoMobilePosition } | null = null;
    let ribbonMode: MonacoMobileRibbonMode = 'edit';
    let selectionEdge: 'before' | 'after' = 'before';
    let moreExpanded = false;
    let focusGeneration = 0;
    let findSearchText = '';
    let findReplaceText = '';
    const findHistory: string[] = [];
    const replaceHistory: string[] = [];
    let findLastFocusedField = 'find-input';
    let findMatchCase = false;
    let findWholeWord = false;
    let findRegex = false;
    let findMatches: monacoEditor.FindMatch[] = [];
    let findDecorations: string[] = [];
    let currentFindIndex = -1;
    let findSelectionRefreshFrame = 0;
    let findPanelLayoutFrame = 0;
    let manuallyHidden = false;
    let autoHideEnabled = true;
    let autoHidden = true;
    let outsideDismissed = false;
    let ribbonWindowStart = 0;
    let ribbonRowCount = 0;
    let ribbonScrollLeft = 0;
    let internalPaddingChange = false;
    const originalPadding = editor.getRawOptions().padding ?? { top: 0, bottom: 0 };
    let baseContextMenu = editor.getRawOptions().contextmenu ?? true;
    const contextmenuOption = 24 as monacoEditor.EditorOption;
    const paddingOption = 84 as monacoEditor.EditorOption;
    const topRightCornerPreference = 0 as monacoEditor.OverlayWidgetPositionPreference;
    let basePadding = { top: originalPadding.top ?? 0, bottom: originalPadding.bottom ?? 0 };
    const originalUpdateOptions = editor.updateOptions.bind(editor);
    const updateOptionsDescriptor = Object.getOwnPropertyDescriptor(editor, 'updateOptions');
    editor.updateOptions = (options) => {
        if (!internalPaddingChange) {
            if ('contextmenu' in options) baseContextMenu = options.contextmenu ?? baseContextMenu;
            if (options.padding) basePadding = { top: options.padding.top ?? 0, bottom: options.padding.bottom ?? 0 };
        }
        originalUpdateOptions(options);
    };
    const compactRibbonHeight = 36;
    const selectionHandleTopClearance = 17;
    let measuredRibbonInset = compactRibbonHeight;
    let appliedRibbonInset = 0;
    let handlesVisible = false;
    let menuInteraction = false;
    let menuTimer = 0;
    let blurGeneration = 0;
    let ribbonTabsScrollLeft = 0;
    const getRibbonInset = () => manuallyHidden || autoHidden ? 0 : measuredRibbonInset;

    const hideMenu = () => {
        window.clearTimeout(menuTimer);
        menuAnchor = null;
        moreExpanded = false;
        renderMenu();
    };
    const showHandles = (visible: boolean) => {
        handlesVisible = visible;
        if (!visible) {
            for (const handle of Object.values(handles)) { handle.style.display = 'none'; handle.remove(); }
            handleLayer.remove();
        } else {
            if (!handleLayer.isConnected) handleHost.appendChild(handleLayer);
            for (const handle of Object.values(handles)) if (!handle.isConnected) handleLayer.appendChild(handle);
            updateHandles();
        }
    };
    const getPosition = (x: number, y: number): MonacoMobilePosition | undefined => {
        const hadStart = handles.start.style.visibility;
        const hadEnd = handles.end.style.visibility;
        // Transparent 44px handle buttons overlap adjacent glyph cells. Hide them
        // synchronously during hit-testing so taps, context menus, and handle drags
        // resolve the text beneath the pointer instead of returning null.
        handles.start.style.visibility = 'hidden';
        handles.end.style.visibility = 'hidden';
        try {
            const position = editor.getTargetAtClientPoint(x, y)?.position;
            return position ? { lineNumber: position.lineNumber, column: position.column } : undefined;
        } finally {
            handles.start.style.visibility = hadStart;
            handles.end.style.visibility = hadEnd;
        }
    };
    const rememberFindHistory = (kind: 'find' | 'replace', value: string) => {
        const history = kind === 'find' ? findHistory : replaceHistory;
        const trimmed = value.trim();
        if (!trimmed) return;
        const existing = history.indexOf(trimmed);
        if (existing >= 0) history.splice(existing, 1);
        history.unshift(trimmed);
        history.length = Math.min(history.length, 8);
    };
    const updateFindStatus = (message: string) => {
        const status = touchMenu.querySelector<HTMLElement>('[data-testid="find-status"]');
        if (status) status.textContent = message;
        const matchCount = findSearchText ? findMatches.length : 0;
        const hasMatches = matchCount > 0;
        const previous = touchMenu.querySelector<HTMLButtonElement>('[data-testid="find-previous"]');
        const next = touchMenu.querySelector<HTMLButtonElement>('[data-testid="find-next"]');
        if (previous) {
            previous.hidden = !hasMatches;
            previous.disabled = !hasMatches;
        }
        if (next) {
            next.hidden = !hasMatches;
            next.disabled = !hasMatches;
        }
        const replaceOne = touchMenu.querySelector<HTMLButtonElement>('[data-testid="find-replace-one"]');
        const replaceAll = touchMenu.querySelector<HTMLButtonElement>('[data-testid="find-replace-all"]');
        const replaceRow = touchMenu.querySelector<HTMLElement>('[data-testid="find-replace-row"]');
        const replaceRowShouldHide = !hasMatches;
        const replaceRowVisibilityChanged = Boolean(replaceRow && replaceRow.hidden !== replaceRowShouldHide);
        const oneCount = replaceOne?.querySelector<HTMLElement>('.find-count-badge');
        const allCount = replaceAll?.querySelector<HTMLElement>('.find-count-badge');
        if (oneCount) oneCount.textContent = hasMatches ? '1' : '0';
        if (allCount) allCount.textContent = String(matchCount);
        if (replaceOne) {
            replaceOne.disabled = !isEditable() || currentFindIndex < 0 || !hasMatches;
            replaceOne.setAttribute('aria-label', hasMatches ? 'Replace current match (1)' : 'Replace current match (0)');
            replaceOne.title = hasMatches ? 'Replace current match' : 'No matches to replace';
        }
        if (replaceAll) {
            replaceAll.hidden = matchCount <= 1;
            replaceAll.disabled = !isEditable() || !hasMatches;
            replaceAll.setAttribute('aria-label', `Replace all ${matchCount} matches`);
            replaceAll.title = hasMatches ? `Replace all ${matchCount} matches` : 'No matches to replace';
        }
        if (replaceRow) replaceRow.hidden = replaceRowShouldHide;
        if (replaceRowVisibilityChanged && ribbonMode === 'find' && !findPanelLayoutFrame) {
            findPanelLayoutFrame = window.requestAnimationFrame(() => {
                findPanelLayoutFrame = 0;
                if (!disposed && ribbonMode === 'find') measureRibbonRows();
            });
        }
    };
    const updateFindDecorations = () => {
        const model = editor.getModel();
        if (!model) {
            findDecorations = editor.deltaDecorations(findDecorations, []);
            return;
        }
        findDecorations = editor.deltaDecorations(findDecorations, findMatches.map((match, index) => ({
            range: match.range,
            options: { inlineClassName: index === currentFindIndex ? 'monaco-mobile-find-match-current' : 'monaco-mobile-find-match' },
        })));
    };
    const refreshFindMatches = (preferredIndex?: number) => {
        const model = editor.getModel();
        findMatches = [];
        currentFindIndex = -1;
        if (model && findSearchText) {
            try {
                const wordSeparators = findWholeWord ? editor.getOption(132 as monacoEditor.EditorOption) : null;
                findMatches = model.findMatches(findSearchText, false, findRegex, findMatchCase, wordSeparators, true);
                if (findMatches.length) {
                    if (preferredIndex !== undefined) currentFindIndex = Math.max(0, Math.min(preferredIndex, findMatches.length - 1));
                    else {
                        const selection = editor.getSelection();
                        const selected = selection ? findMatches.findIndex((match) =>
                            match.range.startLineNumber === selection.startLineNumber && match.range.startColumn === selection.startColumn &&
                            match.range.endLineNumber === selection.endLineNumber && match.range.endColumn === selection.endColumn) : -1;
                        currentFindIndex = selected >= 0 ? selected : 0;
                    }
                }
            } catch {
                findMatches = [];
                updateFindDecorations();
                updateFindStatus('Invalid regular expression');
                return;
            }
        }
        updateFindDecorations();
        const message = !findSearchText ? ''
            : findMatches.length ? `${currentFindIndex + 1} of ${findMatches.length}` : 'No matches';
        updateFindStatus(message);
    };
    const moveFindMatch = (direction: -1 | 1) => {
        if (!findMatches.length) return;
        const nextIndex = currentFindIndex < 0 ? (direction > 0 ? 0 : findMatches.length - 1)
            : (currentFindIndex + direction + findMatches.length) % findMatches.length;
        currentFindIndex = nextIndex;
        updateFindDecorations();
        const match = findMatches[nextIndex];
        editor.setSelection(match.range, 'monaco-mobile-find');
        editor.revealRangeInCenterIfOutsideViewport(match.range);
        updateFindStatus(`${nextIndex + 1} of ${findMatches.length}`);
    };
    const replacementText = (match: monacoEditor.FindMatch) => {
        if (!findRegex || !match.matches) return findReplaceText;
        const matchedText = editor.getModel()?.getValueInRange(match.range) ?? '';
        return findReplaceText.replace(/\$(\$|&|\d{1,2})/g, (token, group: string) => {
            if (group === '$') return '$';
            if (group === '&') return matchedText;
            return match.matches?.[Number(group)] ?? token;
        });
    };
    const replaceCurrentFindMatch = () => {
        const model = editor.getModel();
        const match = findMatches[currentFindIndex];
        if (!model || !match || !isEditable()) return;
        const startOffset = model.getOffsetAt(match.range.getStartPosition());
        editor.executeEdits('monaco-mobile-find-replace', [{ range: match.range, text: replacementText(match) }]);
        refreshFindMatches(currentFindIndex);
        const next = findMatches.findIndex((candidate) => model.getOffsetAt(candidate.range.getStartPosition()) >= startOffset);
        if (next >= 0) moveFindMatch(1);
        touchMenu.querySelector<HTMLTextAreaElement>('[data-testid="find-input"]')?.focus({ preventScroll: true });
    };
    const replaceAllFindMatches = () => {
        const model = editor.getModel();
        if (!model || !findMatches.length || !isEditable()) return;
        const edits = findMatches.map((match) => ({ range: match.range, text: replacementText(match) }));
        editor.executeEdits('monaco-mobile-find-replace-all', edits);
        refreshFindMatches(0);
        touchMenu.querySelector<HTMLTextAreaElement>('[data-testid="find-input"]')?.focus({ preventScroll: true });
    };
    const clearFindHighlights = () => {
        findMatches = [];
        currentFindIndex = -1;
        updateFindDecorations();
        updateFindStatus('');
    };
    const focusEditor = () => {
        editor.focus();
        node.querySelector<HTMLTextAreaElement>('textarea.inputarea')?.focus({ preventScroll: true });
    };
    const setRange = (start: MonacoMobilePosition, end: MonacoMobilePosition) => {
        const ordered = before(start, end) ? [start, end] as const : [end, start] as const;
        const range = {
            startLineNumber: ordered[0].lineNumber, startColumn: ordered[0].column,
            endLineNumber: ordered[1].lineNumber, endColumn: ordered[1].column,
        };
        editor.setSelection(range, 'monaco-mobile-selection');
        editor.revealRangeInCenterIfOutsideViewport(range);
        editor.focus();
        showHandles(true);
    };
    const selectWord = (position?: MonacoMobilePosition) => {
        const model = editor.getModel();
        if (!model || !position) return;
        const word = model.getWordAtPosition(position);
        if (word) setRange({ lineNumber: position.lineNumber, column: word.startColumn },
            { lineNumber: position.lineNumber, column: word.endColumn });
        else editor.setPosition(position, 'monaco-mobile-caret');
    };
    const selectLine = (position?: MonacoMobilePosition) => {
        const model = editor.getModel();
        if (!model || !position) return;
        setRange({ lineNumber: position.lineNumber, column: 1 },
            { lineNumber: position.lineNumber, column: model.getLineMaxColumn(position.lineNumber) });
    };
    const wordBoundary = (position: MonacoMobilePosition, direction: -1 | 1) => {
        const model = editor.getModel();
        if (!model) return position;
        const currentOffset = model.getOffsetAt(position);
        for (let offset = currentOffset + direction; offset >= 0 && offset <= model.getValueLength(); offset += direction) {
            const candidate = model.getPositionAt(offset);
            const word = model.getWordAtPosition(candidate);
            if (!word) continue;
            const boundary = direction < 0
                ? model.getOffsetAt({ lineNumber: candidate.lineNumber, column: word.startColumn })
                : model.getOffsetAt({ lineNumber: candidate.lineNumber, column: word.endColumn });
            if (boundary !== currentOffset) return model.getPositionAt(boundary);
        }
        return direction < 0 ? { lineNumber: 1, column: 1 }
            : { lineNumber: model.getLineCount(), column: model.getLineMaxColumn(model.getLineCount()) };
    };
    const moveSelectionEdge = (edge: 'before' | 'after', operation: string) => {
        if (touchMenu.contains(document.activeElement)) autoHidden = false;
        const model = editor.getModel();
        if (!model) return;
        const selection = editor.getSelection();
        const hasRange = Boolean(selection && !selection.isEmpty());
        const moving = hasRange
            ? edge === 'before' ? { lineNumber: selection!.startLineNumber, column: selection!.startColumn }
                : { lineNumber: selection!.endLineNumber, column: selection!.endColumn }
            : editor.getPosition() ?? { lineNumber: 1, column: 1 };
        const fixed = hasRange
            ? edge === 'before' ? { lineNumber: selection!.endLineNumber, column: selection!.endColumn }
                : { lineNumber: selection!.startLineNumber, column: selection!.startColumn }
            : undefined;
        if (operation === 'all') { editor.setSelection(model.getFullModelRange(), 'monaco-mobile-ribbon'); showHandles(true); return; }
        if (operation === 'deselect') { editor.setPosition(moving, 'monaco-mobile-ribbon'); showHandles(false); return; }
        let next = moving;
        const growDirection = edge === 'before' ? -1 : 1;
        const defaultDirection = edge === 'before' ? -1 : 1;
        if (operation === 'char' || operation === 'growChar' || operation === 'shrinkChar') {
            const direction = operation === 'shrinkChar' ? -growDirection : operation === 'growChar' ? growDirection : defaultDirection;
            next = model.modifyPosition(moving, direction);
        } else if (operation === 'word' || operation === 'growWord' || operation === 'shrinkWord') {
            const direction = operation === 'shrinkWord' ? -growDirection : operation === 'growWord' ? growDirection : defaultDirection;
            next = wordBoundary(moving, direction as -1 | 1);
        } else if (operation === 'boundary') {
            next = { lineNumber: moving.lineNumber, column: edge === 'before' ? 1 : model.getLineMaxColumn(moving.lineNumber) };
        } else if (operation === 'oppositeBoundary') {
            next = { lineNumber: moving.lineNumber, column: edge === 'before' ? model.getLineMaxColumn(moving.lineNumber) : 1 };
        } else if (operation === 'home' || operation === 'end') {
            next = { lineNumber: moving.lineNumber, column: operation === 'home' ? 1 : model.getLineMaxColumn(moving.lineNumber) };
        } else if (operation === 'line' || operation === 'lineUp' || operation === 'lineDown') {
            const lineDirection = operation === 'lineUp' ? -1 : operation === 'lineDown' ? 1 : defaultDirection;
            const lineNumber = Math.max(1, Math.min(model.getLineCount(), moving.lineNumber + lineDirection));
            const visibleColumn = editor.getVisibleColumnFromPosition(moving);
            const lineStart = model.getOffsetAt({ lineNumber, column: 1 });
            next = model.getPositionAt(lineStart + Math.min(visibleColumn - 1, model.getLineMaxColumn(lineNumber) - 1));
        }
        if (!hasRange) {
            editor.setPosition(next, 'monaco-mobile-ribbon');
            editor.revealPositionInCenterIfOutsideViewport(next);
            return;
        }
        const crossed = edge === 'before' ? before(fixed!, next) : before(next, fixed!);
        if (crossed) next = fixed!;
        const start = edge === 'before' ? next : fixed!;
        const end = edge === 'after' ? next : fixed!;
        if (start.lineNumber === end.lineNumber && start.column === end.column) {
            editor.setPosition(start, 'monaco-mobile-ribbon');
            showHandles(false);
        } else {
            editor.setSelection({ startLineNumber: start.lineNumber, startColumn: start.column,
                endLineNumber: end.lineNumber, endColumn: end.column }, 'monaco-mobile-ribbon');
            showHandles(true);
        }
        editor.revealRangeInCenterIfOutsideViewport({ startLineNumber: start.lineNumber, startColumn: start.column,
            endLineNumber: end.lineNumber, endColumn: end.column });
    };
    const ribbonWidget: monacoEditor.IOverlayWidget = {
        getId: () => 'monaco-mobile.editingRibbon',
        getDomNode: () => touchMenu,
        // The ribbon fills the editor width. Top-right alignment therefore
        // starts it at the editor's left edge in Monaco 0.44+; TOP_CENTER
        // subtracts half the widget width and pushes a full-width ribbon offscreen.
        getPosition: () => ({ preference: topRightCornerPreference }),
    };
    const seedFindFromSelection = () => {
        const model = editor.getModel();
        const selection = editor.getSelection();
        if (model && selection && !selection.isEmpty()) findSearchText = model.getValueInRange(selection);
    };
    const updateRibbonLayout = () => {
        const hidden = manuallyHidden || autoHidden;
        const scrollTopBeforeLayout = editor.getScrollTop();
        touchMenu.dataset.manuallyHidden = String(manuallyHidden);
        touchMenu.dataset.autoHidden = String(autoHidden);
        touchMenu.dataset.compact = String(hidden);
        ribbonHost.classList.toggle('monaco-mobile-ribbon-compact', hidden);
        if (!hidden) {
            // renderMenu() has already inserted the active controls. Measure
            // their current rendered height before padding Monaco, rather
            // than letting a frame use the previous tab's compact height.
            const renderedHeight = touchMenu.getBoundingClientRect().height;
            if (renderedHeight > 0) measuredRibbonInset = Math.max(compactRibbonHeight, Math.ceil(renderedHeight));
        }
        // The start handle extends 17px above its selected line. Reserve that
        // space below the ribbon too, otherwise a first-line selection puts
        // the handle underneath the ribbon's higher stacking layer.
        const ribbonInset = hidden ? 0 : measuredRibbonInset + selectionHandleTopClearance;
        if (appliedRibbonInset !== ribbonInset) {
            // Monaco applies padding in its layout pass. Keep stale handles
            // hidden until updateHandles reads the corresponding rendered text.
            if (handlesVisible) for (const handle of Object.values(handles)) handle.style.display = 'none';
            appliedRibbonInset = ribbonInset;
        }
        internalPaddingChange = true;
        try {
            originalUpdateOptions({ padding: {
                top: basePadding.top + ribbonInset,
                bottom: basePadding.bottom,
            } });
        } finally { internalPaddingChange = false; }
        editor.layoutOverlayWidget(ribbonWidget);
        if (editor.getScrollTop() !== scrollTopBeforeLayout) editor.setScrollTop(scrollTopBeforeLayout);
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (disposed) return;
                updateHandles();
                measureRibbonRows();
                requestAnimationFrame(() => { if (!disposed) updateHandles(); });
            });
        });
    };
    const measureRibbonRows = () => {
        const content = touchMenu.querySelector<HTMLElement>('[data-testid="ribbon-content"]');
        if (!content) return;
        const viewport = touchMenu.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]');
        if (ribbonMode === 'find') {
            ribbonRowCount = 1;
            ribbonWindowStart = 0;
            touchMenu.dataset.ribbonInitialized = 'true';
            touchMenu.dataset.ribbonRowCount = '1';
            touchMenu.dataset.ribbonWindowStart = '0';
            if (viewport) viewport.style.height = '';
            content.style.transform = 'none';
            for (const testId of ['ribbon-page-previous', 'ribbon-page-next']) {
                const button = touchMenu.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
                if (button) button.hidden = true;
            }
            const nextInset = manuallyHidden || autoHidden ? compactRibbonHeight
                : Math.max(compactRibbonHeight, Math.ceil(touchMenu.getBoundingClientRect().height));
            if (nextInset !== measuredRibbonInset) {
                measuredRibbonInset = nextInset;
                updateRibbonLayout();
            }
            return;
        }
        const items = [...content.querySelectorAll<HTMLElement>('.monaco-mobile-ribbon-button, [data-testid="ribbon-arrows"]')]
            .filter((item) => item.getClientRects().length > 0);
        const contentTop = content.getBoundingClientRect().top;
        const itemTops = items.map((item) => Math.round(item.getBoundingClientRect().top - contentTop)).sort((a, b) => a - b);
        // The arrow group and its buttons can differ by a couple of pixels due
        // to alignment. They still occupy one visual row and must page together.
        const tops = itemTops.reduce<number[]>((rows, top) => {
            if (!rows.length || top - rows[rows.length - 1] > 8) rows.push(top);
            return rows;
        }, []);
        const compact = manuallyHidden || autoHidden;
        const previousRowCount = ribbonRowCount;
        const wasAtBottom = previousRowCount > 1 && ribbonWindowStart >= previousRowCount - 1;
        if (!compact) ribbonRowCount = tops.length;
        if (previousRowCount !== ribbonRowCount && wasAtBottom && ribbonRowCount > 1 && !manuallyHidden && !autoHidden) {
            ribbonWindowStart = ribbonRowCount - 1;
        } else ribbonWindowStart = Math.max(0, Math.min(ribbonWindowStart, Math.max(0, ribbonRowCount - 1)));
        touchMenu.dataset.ribbonInitialized = 'true';
        touchMenu.dataset.ribbonRowCount = String(ribbonRowCount);
        touchMenu.dataset.ribbonWindowStart = String(ribbonWindowStart);
        for (const [testId, disabled] of [
            ['ribbon-page-previous', ribbonWindowStart <= 0],
            ['ribbon-page-next', ribbonWindowStart >= ribbonRowCount - 1],
        ] as const) {
            const button = touchMenu.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
            if (button) { button.hidden = compact || ribbonRowCount <= 1; button.disabled = disabled; }
        }
        let layoutChanged = previousRowCount !== ribbonRowCount;
        if (viewport) {
            const hidden = compact;
            const first = tops[ribbonWindowStart] ?? tops[0] ?? 0;
            // Show one command row beneath the category tabs. This keeps the
            // entire expanded ribbon to two visible rows on a phone.
            const height = hidden ? '0px' : ribbonRowCount > 1 ? '45px' : '';
            const transform = hidden ? 'translateY(0)' : `translateY(-${first}px)`;
            if (viewport.style.height !== height) { viewport.style.height = height; layoutChanged = true; }
            if (content.style.transform !== transform) { content.style.transform = transform; layoutChanged = true; }
        }
        const nextInset = compact ? compactRibbonHeight
            : Math.max(compactRibbonHeight, Math.ceil(touchMenu.getBoundingClientRect().height));
        if (nextInset !== measuredRibbonInset) { measuredRibbonInset = nextInset; layoutChanged = true; }
        if (layoutChanged) updateRibbonLayout();
    };
    const renderMenu = () => {
        const previousViewport = touchMenu.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]');
        if (previousViewport) ribbonScrollLeft = previousViewport.scrollLeft;
        const previousTabs = touchMenu.querySelector<HTMLElement>('.monaco-mobile-ribbon-tabs');
        if (previousTabs) ribbonTabsScrollLeft = previousTabs.scrollLeft;
        const activeControl = touchMenu.contains(document.activeElement) && document.activeElement instanceof HTMLElement
            ? { label: document.activeElement.getAttribute('aria-label'), role: document.activeElement.getAttribute('role'),
                testid: (document.activeElement as HTMLElement).dataset.testid,
                selectionStart: (document.activeElement as HTMLInputElement).selectionStart,
                selectionEnd: (document.activeElement as HTMLInputElement).selectionEnd,
                classes: [...document.activeElement.classList].filter((name) => name === 'mode' || name === 'more' || name === 'edge-toggle') }
            : undefined;
        touchMenu.replaceChildren();
        const selection = editor.getSelection();
        const hasSelection = !!selection && !selection.isEmpty();
        const mobileActions = configuredActions.filter((action) => {
            if (action === 'copy') return hasSelection && Boolean(clipboard?.writeText);
            if (action === 'cut') return isEditable() && hasSelection && Boolean(clipboard?.writeText);
            if (action === 'paste') return isEditable() && Boolean(clipboard?.readText);
            if (action === 'delete') return isEditable() && hasSelection;
            if (action === 'word') return !hasSelection;
            if (action === 'line' && hasSelection && selection && selection.startLineNumber !== selection.endLineNumber) return false;
            return true;
        });
        const mobileEntries: MenuEntry[] = mobileActions.map((action) => ({ id: action, label: actionLabels[action], mobileAction: action }));
        const customSource = options.customActions;
        const customActions = typeof customSource === 'function' ? customSource() : customSource ?? [];
        const customEntries: MenuEntry[] = customActions.filter((action) => !action.isEnabled || action.isEnabled(editor, selection))
            .map((action) => ({ id: `host:${action.id}`, label: action.label, customAction: action, icon: action.icon }));
        const menuCustomEntries = customEntries.filter((entry) => !entry.customAction?.placement || entry.customAction.placement === 'main-menu');
        const mobileLabels = new Set(mobileActions.map((action) => actionLabels[action].toLocaleLowerCase()));
        const editorActionSource = options.editorActions;
        const requestedEditorActionIds = typeof editorActionSource === 'function' ? editorActionSource()
            : Array.isArray(editorActionSource) ? editorActionSource : [];
        const availableEditorActions = editorActionSource === false ? [] : [
            ...(Array.isArray(editorActionSource) || typeof editorActionSource === 'function'
                ? [] : [
                    ...editor.getSupportedActions().filter((action) => curatedEditorActionIds.has(action.id)),
                    ...[...curatedEditorActionIds].map((id) => editor.getAction(id))
                        .filter((action): action is monacoEditor.IEditorAction => Boolean(action)),
                ]),
            ...requestedEditorActionIds.map((id) => editor.getAction(id)).filter((action): action is monacoEditor.IEditorAction => Boolean(action)),
        ];
        const seenEditorActionIds = new Set<string>();
        const editorEntries: MenuEntry[] = availableEditorActions
            .filter((action) => {
                if (seenEditorActionIds.has(action.id)) return false;
                seenEditorActionIds.add(action.id);
                return !duplicateEditorActionIds.has(action.id) && !excludedEditorActionIds.has(action.id) &&
                    !['actions.find', 'editor.action.startFindReplaceAction'].includes(action.id) && Boolean(action.label?.trim()) &&
                    !mobileLabels.has(action.label.trim().toLocaleLowerCase()) && action.isSupported();
            })
            .map((action) => ({ id: `monaco:${action.id}`, label: editorActionLabels[action.id] ?? action.label,
                editorAction: action, icon: editorActionIcons[action.id] ?? fallbackEditorActionIcon }));
        const editRow = document.createElement('div');
        editRow.className = 'monaco-mobile-ribbon-commands';
        editRow.setAttribute('role', 'toolbar');
        editRow.setAttribute('aria-label', `${ribbonMode} commands`);
        const overflow = document.createElement('div');
        overflow.className = 'monaco-mobile-ribbon-overflow';
        overflow.hidden = !moreExpanded;
        const addButton = (parent: HTMLElement, label: string, action: () => void, icon?: string, kind = 'command', disabled = false) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = `monaco-mobile-ribbon-button ${kind}`;
            button.setAttribute('aria-label', label);
            button.setAttribute('role', kind === 'mode' ? 'tab' : 'button');
            button.disabled = disabled;
            if (icon) {
                const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
                svg.setAttribute('viewBox', '0 0 24 24');
                svg.setAttribute('aria-hidden', 'true');
                svg.setAttribute('class', 'monaco-mobile-ribbon-icon');
                svg.innerHTML = icon;
                button.appendChild(svg);
            }
            const text = document.createElement('span');
            text.textContent = label;
            button.appendChild(text);
            button.addEventListener('pointerdown', (event) => { menuInteraction = true; event.stopPropagation(); });
            button.addEventListener('mousedown', (event) => event.preventDefault());
            button.addEventListener('pointerup', () => requestAnimationFrame(() => { menuInteraction = false; }));
            button.addEventListener('pointercancel', () => { menuInteraction = false; });
            button.addEventListener('click', () => { button.focus({ preventScroll: true }); action(); });
            parent.appendChild(button);
            return button;
        };
        if (moreExpanded) {
            const autoHide = addButton(overflow, 'Auto-hide ribbon', () => {
                autoHideEnabled = !autoHideEnabled;
                autoHide.setAttribute('aria-pressed', String(autoHideEnabled));
                requestAnimationFrame(onDocumentFocusOut);
            });
            autoHide.setAttribute('aria-pressed', String(autoHideEnabled));
            autoHide.addEventListener('blur', onDocumentFocusOut);
            for (const entry of menuCustomEntries) {
                addButton(overflow, entry.label, () => { void runMenuEntry(entry); }, entry.icon);
            }
        }
        const modeBar = document.createElement('div');
        modeBar.className = 'monaco-mobile-ribbon-modes';
        modeBar.setAttribute('role', 'group');
        modeBar.setAttribute('aria-label', 'Ribbon controls');
        modeBar.classList.toggle('has-find-controls', ribbonMode === 'find');
        const modeTabs = document.createElement('div');
        modeTabs.className = 'monaco-mobile-ribbon-tabs';
        modeTabs.setAttribute('role', 'tablist');
        modeTabs.setAttribute('aria-label', 'Editing modes');
        for (const mode of ribbonModes) {
            const selectEdgeIcon = mode.id === 'select' && ribbonMode === 'select'
                ? (selectionEdge === 'before'
                    ? '<path d="M6 4v16M9 8h9v8H9zM15 12H7m3-3-3 3 3 3"/>'
                    : '<path d="M18 4v16M6 8h9v8H6zM9 12h9m-3-3 3 3-3 3"/>')
                : undefined;
            const button = addButton(modeTabs, mode.label, () => {
                showHandles(false);
                if (mode.id === 'select' && ribbonMode === 'select') {
                    selectionEdge = selectionEdge === 'before' ? 'after' : 'before';
                    renderMenu();
                    updateRibbonLayout();
                    return;
                }
                if (ribbonMode === 'find' && mode.id !== 'find') clearFindHighlights();
                if (mode.id === 'find') seedFindFromSelection();
                ribbonMode = mode.id;
                if (mode.id === 'select') selectionEdge = 'before';
                moreExpanded = false;
                renderMenu();
                updateRibbonLayout();
                if (mode.id === 'find') {
                    refreshFindMatches();
                    requestAnimationFrame(() => touchMenu.querySelector<HTMLTextAreaElement>('[data-testid="find-input"]')?.focus({ preventScroll: true }));
                }
            }, selectEdgeIcon, 'mode');
            button.setAttribute('aria-selected', String(ribbonMode === mode.id));
            button.tabIndex = ribbonMode === mode.id ? 0 : -1;
            button.classList.toggle('active', ribbonMode === mode.id);
            if (mode.id === 'select') {
                button.dataset.edge = selectionEdge;
                button.title = `Select ${selectionEdge}`;
                button.classList.toggle('select-edge-active', ribbonMode === 'select');
                if (selectionEdge === 'after' && selectEdgeIcon) {
                    const icon = button.querySelector('svg');
                    if (icon) button.appendChild(icon);
                }
            }
            if (ribbonMode === mode.id) button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        }
        if (ribbonMode === 'find') {
            const panel = document.createElement('div');
            panel.className = 'monaco-mobile-find-panel';
            panel.dataset.testid = 'find-panel';
            panel.setAttribute('role', 'group');
            panel.setAttribute('aria-label', 'Find and replace');
            const searchRow = document.createElement('div');
            searchRow.className = 'monaco-mobile-find-row';
            const makeField = (label: 'Find' | 'Replace', value: string, testId: string, inputHandler: (next: string) => void) => {
                const kind = label === 'Find' ? 'find' : 'replace';
                const fieldWrap = document.createElement('div');
                fieldWrap.className = 'monaco-mobile-find-field';
                const field = document.createElement('textarea');
                field.className = 'monaco-mobile-find-input input';
                field.rows = 1;
                field.value = value;
                field.placeholder = label;
                field.setAttribute('aria-label', label);
                field.dataset.testid = testId;
                field.autocapitalize = 'off';
                field.autocomplete = 'off';
                field.spellcheck = false;
                const clear = addButton(fieldWrap, `Clear ${label}`, () => {
                    field.value = '';
                    clear.hidden = true;
                    inputHandler('');
                    field.focus({ preventScroll: true });
                }, '<path d="M6 6l12 12M18 6 6 18"/>', 'find-clear icon-only');
                clear.dataset.testid = `${kind}-clear`;
                clear.title = `Clear ${label}`;
                clear.hidden = !field.value;
                const historyEntries = kind === 'find' ? findHistory : replaceHistory;
                const openHistory = () => {
                    rememberFindHistory(kind, field.value);
                    if (!historyEntries.length) return;
                    fieldWrap.querySelector('[data-testid="find-history"]')?.remove();
                    const historyMenu = document.createElement('div');
                    historyMenu.className = 'monaco-mobile-find-history';
                    historyMenu.dataset.testid = 'find-history';
                    historyMenu.setAttribute('role', 'menu');
                    historyMenu.setAttribute('aria-label', `${label} history`);
                    for (const entry of historyEntries) {
                        const option = document.createElement('button');
                        option.type = 'button';
                        option.className = 'monaco-mobile-find-history-item';
                        option.setAttribute('role', 'menuitem');
                        option.setAttribute('aria-label', `Use ${label.toLowerCase()} text ${entry}`);
                        option.title = entry;
                        option.textContent = entry;
                        option.addEventListener('pointerdown', (event) => { event.preventDefault(); event.stopPropagation(); });
                        option.addEventListener('click', () => {
                            field.value = entry;
                            clear.hidden = false;
                            inputHandler(entry);
                            historyMenu.remove();
                            field.focus({ preventScroll: true });
                        });
                        historyMenu.appendChild(option);
                    }
                    fieldWrap.appendChild(historyMenu);
                };
                field.addEventListener('input', () => {
                    clear.hidden = !field.value;
                    inputHandler(field.value);
                });
                field.addEventListener('focus', () => { findLastFocusedField = testId; });
                field.addEventListener('blur', () => rememberFindHistory(kind, field.value));
                field.addEventListener('contextmenu', (event) => { event.preventDefault(); openHistory(); });
                field.addEventListener('keydown', (event) => {
                    if (event.altKey && event.key === 'ArrowDown') {
                        event.preventDefault();
                        openHistory();
                        return;
                    }
                    if (event.key === 'Escape' && fieldWrap.querySelector('[data-testid="find-history"]')) {
                        event.preventDefault();
                        fieldWrap.querySelector('[data-testid="find-history"]')?.remove();
                        field.focus({ preventScroll: true });
                        return;
                    }
                    if (event.key === 'Enter') {
                        event.preventDefault();
                        event.stopPropagation();
                        rememberFindHistory(kind, field.value);
                        moveFindMatch(event.shiftKey ? -1 : 1);
                    }
                });
                fieldWrap.appendChild(field);
                return fieldWrap;
            };
            const searchInput = makeField('Find', findSearchText, 'find-input', (value) => {
                findSearchText = value;
                refreshFindMatches();
            });
            searchRow.appendChild(searchInput);
            const status = document.createElement('span');
            status.className = 'monaco-mobile-find-status matchesCount';
            status.dataset.testid = 'find-status';
            status.setAttribute('role', 'status');
            status.setAttribute('aria-live', 'polite');
            status.textContent = !findSearchText ? ''
                : findMatches.length ? `${Math.max(0, currentFindIndex) + 1} of ${findMatches.length}` : 'No matches';
            searchRow.appendChild(status);
            const matchCase = addButton(searchRow, 'Aa', () => {
                findMatchCase = !findMatchCase;
                matchCase.setAttribute('aria-pressed', String(findMatchCase));
                refreshFindMatches();
            }, undefined, 'find-toggle');
            matchCase.setAttribute('aria-label', 'Match case');
            matchCase.title = 'Match case';
            matchCase.setAttribute('aria-pressed', String(findMatchCase));
            matchCase.dataset.testid = 'find-match-case';
            const wholeWord = addButton(searchRow, 'W', () => {
                findWholeWord = !findWholeWord;
                wholeWord.setAttribute('aria-pressed', String(findWholeWord));
                refreshFindMatches();
            }, undefined, 'find-toggle');
            wholeWord.setAttribute('aria-label', 'Match whole word');
            wholeWord.title = 'Match whole word';
            wholeWord.setAttribute('aria-pressed', String(findWholeWord));
            wholeWord.dataset.testid = 'find-whole-word';
            const regex = addButton(searchRow, '.*', () => {
                findRegex = !findRegex;
                regex.setAttribute('aria-pressed', String(findRegex));
                refreshFindMatches();
            }, undefined, 'find-toggle');
            regex.setAttribute('aria-label', 'Use regular expression');
            regex.title = 'Use regular expression';
            regex.setAttribute('aria-pressed', String(findRegex));
            regex.dataset.testid = 'find-regex';
            const previous = addButton(searchRow, '', () => moveFindMatch(-1), '<path d="m15 18-6-6 6-6"/>', 'find-icon');
            previous.setAttribute('aria-label', 'Previous match');
            previous.title = 'Previous match (Shift+Enter)';
            previous.dataset.testid = 'find-previous';
            const next = addButton(searchRow, '', () => moveFindMatch(1), '<path d="m9 18 6-6-6-6"/>', 'find-icon');
            next.setAttribute('aria-label', 'Next match');
            next.title = 'Next match (Enter)';
            next.dataset.testid = 'find-next';
            const replaceRow = document.createElement('div');
            replaceRow.className = 'monaco-mobile-find-row monaco-mobile-replace-row';
            replaceRow.dataset.testid = 'find-replace-row';
            const replaceInput = makeField('Replace', findReplaceText, 'replace-input', (value) => { findReplaceText = value; });
            replaceRow.appendChild(replaceInput);
            if (isEditable()) {
                const replace = addButton(replaceRow, '', replaceCurrentFindMatch,
                    '<path d="M4 7h15m-4-4 4 4-4 4M20 17H5m4-4-4 4 4 4"/>',
                    'find-action find-action-icon icon-only');
                replace.dataset.testid = 'find-replace-one';
                const oneCount = document.createElement('span');
                oneCount.className = 'find-count-badge';
                oneCount.setAttribute('aria-hidden', 'true');
                oneCount.textContent = '0';
                replace.appendChild(oneCount);
                const replaceAll = addButton(replaceRow, '', replaceAllFindMatches,
                    '<path d="m17.5 3.5 3.5 3.5-3.5 3.5M21 7H8a4.5 4.5 0 0 0-4.5 4.5"/><path d="m6.5 20.5-3.5-3.5 3.5-3.5M3 17h13a4.5 4.5 0 0 0 4.5-4.5"/>',
                    'find-action find-action-icon icon-only');
                replaceAll.dataset.testid = 'find-replace-all';
                replaceAll.title = 'Replace all matches';
                const allCount = document.createElement('span');
                allCount.className = 'find-count-badge';
                allCount.setAttribute('aria-hidden', 'true');
                allCount.textContent = '0';
                replaceAll.appendChild(allCount);
                const spacer = document.createElement('span');
                spacer.className = 'monaco-mobile-replace-spacer';
                spacer.setAttribute('aria-hidden', 'true');
                replaceRow.appendChild(spacer);
            }
            panel.append(searchRow, replaceRow);
            editRow.appendChild(panel);
            refreshFindMatches();
            updateFindStatus(findSearchText ? `${currentFindIndex + 1} of ${findMatches.length}` : '');
        } else if (ribbonMode === 'edit') {
            for (const action of ['cut', 'copy', 'paste', 'delete'] as const) {
                if (!mobileActions.includes(action)) continue;
                addButton(editRow, actionLabels[action], () => { void runAction(action); }, actionIcons[action]);
            }
            for (const action of ['undo', 'redo'] as const) {
                const undoRedoModel = editor.getModel() as unknown as { canUndo?: () => boolean; canRedo?: () => boolean } | null;
                if (isEditable()) addButton(editRow, action === 'undo' ? 'Undo' : 'Redo', () => {
                    editor.focus();
                    editor.trigger('monaco-mobile-ribbon', action, {});
                },
                    action === 'undo'
                        ? '<path d="M9 7 4 12l5 5M4 12h10a5 5 0 0 1 5 5"/>'
                        : '<path d="m15 7 5 5-5 5M20 12H10a5 5 0 0 0-5 5"/>', 'command',
                    !(undoRedoModel?.[action === 'undo' ? 'canUndo' : 'canRedo']?.() ?? false));
            }
        } else if (ribbonMode === 'indent') {
            addButton(editRow, 'Indent', () => {
                if (!isEditable()) return;
                const selection = editor.getSelection();
                const model = editor.getModel();
                if (!selection || !model) return;
                const { insertSpaces, indentSize } = model.getOptions();
                const unit = insertSpaces ? ' '.repeat(Math.max(1, indentSize)) : '\t';
                if (selection.isEmpty()) {
                    const position = selection.getPosition();
                    const visibleColumn = editor.getVisibleColumnFromPosition(position);
                    const text = insertSpaces
                        ? ' '.repeat(Math.max(1, indentSize - ((visibleColumn - 1) % indentSize))) : unit;
                    editor.executeEdits('monaco-mobile-ribbon-indent', [{ range: selection, text }]);
                    editor.setPosition({ lineNumber: position.lineNumber, column: position.column + text.length });
                    return;
                }
                const endLine = selection.endColumn === 1 && selection.startLineNumber !== selection.endLineNumber
                    ? selection.endLineNumber - 1 : selection.endLineNumber;
                const edits = [];
                for (let line = selection.startLineNumber; line <= endLine; line++) {
                    if (selection.startLineNumber !== endLine && model.getLineContent(line).length === 0) continue;
                    edits.push({ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: 1 }, text: unit });
                }
                if (!edits.length) return;
                editor.executeEdits('monaco-mobile-ribbon-indent', edits);
                const startShift = selection.startLineNumber <= endLine ? unit.length : 0;
                const endShift = selection.endLineNumber <= endLine ? unit.length : 0;
                editor.setSelection(new MonacoSelection(selection.startLineNumber, selection.startColumn + startShift,
                    selection.endLineNumber, selection.endColumn + endShift));
            }, '<path d="M4 5h16M4 12h8m0 0-3-3m3 3-3 3M4 19h16"/>');
            addButton(editRow, 'Outdent', () => {
                if (!isEditable()) return;
                const selection = editor.getSelection();
                const model = editor.getModel();
                if (!selection || !model) return;
                const { indentSize } = model.getOptions();
                const outdentSize = Math.max(1, indentSize);
                if (selection.isEmpty()) {
                    const line = selection.startLineNumber;
                    const content = model.getLineContent(line);
                    const count = content.startsWith('\t') ? 1 : Math.min(outdentSize, content.match(/^ */)?.[0].length ?? 0);
                    if (!count) return;
                    editor.executeEdits('monaco-mobile-ribbon-outdent', [{ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: count + 1 }, text: '' }]);
                    editor.setPosition({ lineNumber: line, column: Math.max(1, selection.startColumn - count) });
                    return;
                }
                const endLine = selection.endColumn === 1 && selection.startLineNumber !== selection.endLineNumber
                    ? selection.endLineNumber - 1 : selection.endLineNumber;
                const edits = [];
                const removedByLine = new Map<number, number>();
                for (let line = selection.startLineNumber; line <= endLine; line++) {
                    const content = model.getLineContent(line);
                    const count = content.startsWith('\t') ? 1 : Math.min(outdentSize, content.match(/^ */)?.[0].length ?? 0);
                    if (count) edits.push({ range: { startLineNumber: line, startColumn: 1, endLineNumber: line, endColumn: count + 1 }, text: '' });
                    removedByLine.set(line, count);
                }
                if (!edits.length) return;
                editor.executeEdits('monaco-mobile-ribbon-outdent', edits);
                const startRemoved = removedByLine.get(selection.startLineNumber) ?? 0;
                const endRemoved = removedByLine.get(selection.endLineNumber) ?? 0;
                editor.setSelection(new MonacoSelection(selection.startLineNumber, Math.max(1, selection.startColumn - startRemoved),
                    selection.endLineNumber, Math.max(1, selection.endColumn - endRemoved)));
            }, '<path d="M4 5h16M20 12h-8m0 0 3-3m-3 3 3 3M4 19h16"/>');
            const addPair = (label: string, open: string, close: string, icon: string) => addButton(editRow, label, () => {
                if (!isEditable()) return;
                const model = editor.getModel();
                const selection = editor.getSelection();
                if (!model || !selection) return;
                const selectedText = model.getValueInRange(selection);
                if (selection.isEmpty()) {
                    editor.executeEdits('monaco-mobile-ribbon-pair', [{ range: selection, text: `${open}${close}` }]);
                    editor.setPosition({ lineNumber: selection.positionLineNumber, column: selection.positionColumn + open.length });
                    editor.focus();
                    return;
                }
                const startOffsetBeforeEdit = model.getOffsetAt({ lineNumber: selection.startLineNumber, column: selection.startColumn });
                if (open === '{' && /[^\s]/.test(selectedText) && selection.startColumn === 1 &&
                    (selection.endColumn === 1 || selection.endColumn === model.getLineMaxColumn(selection.endLineNumber))) {
                    const startLine = selection.startLineNumber;
                    const endLine = selection.endColumn === 1 ? selection.endLineNumber - 1 : selection.endLineNumber;
                    const bodyLines = Array.from({ length: endLine - startLine + 1 }, (_, index) => model.getLineContent(startLine + index));
                    const { insertSpaces, indentSize } = model.getOptions();
                    const unit = insertSpaces ? ' '.repeat(Math.max(1, indentSize)) : '\t';
                    const headerLine = startLine > 1 ? model.getLineContent(startLine - 1) : '';
                    const headerIndent = headerLine.match(/^\s*/)?.[0] ?? '';
                    const hasHeader = Boolean(headerLine.trim()) && /(?:\)|\belse\b|\btry\b|\bfinally\b|\bdo\b|\bthen\b|:$|\{\s*)$/.test(headerLine.trim());
                    const baseIndent = hasHeader ? headerIndent : (bodyLines[0].match(/^\s*/)?.[0] ?? '');
                    const nonblank = bodyLines.filter((line) => line.trim());
                    const minIndent = nonblank.length ? Math.min(...nonblank.map((line) => (line.match(/^\s*/)?.[0] ?? '').length)) : 0;
                    const indentedLines = bodyLines.map((line) => line.trim() ? `${baseIndent}${unit}${line.slice(minIndent)}` : '');
                    const eol = model.getEOL();
                    const bodyText = indentedLines.join(eol);
                    const headerEnd = hasHeader ? model.getLineMaxColumn(startLine - 1) : 1;
                    const blockEdit = hasHeader
                        ? { range: { startLineNumber: startLine - 1, startColumn: headerEnd,
                            endLineNumber: endLine, endColumn: model.getLineMaxColumn(endLine) },
                            text: `${headerLine.trimEnd().endsWith('{') ? '' : ' {'}${eol}${bodyText}${eol}${baseIndent}}` }
                        : { range: { startLineNumber: startLine, startColumn: 1, endLineNumber: endLine,
                            endColumn: model.getLineMaxColumn(endLine) },
                            text: `${baseIndent}{${eol}${bodyText}${eol}${baseIndent}}` };
                    editor.executeEdits('monaco-mobile-ribbon-pair', [blockEdit]);
                    const bodyStart = { lineNumber: hasHeader ? startLine : startLine + 1,
                        column: baseIndent.length + unit.length + 1 };
                    const bodyEnd = model.getPositionAt(model.getOffsetAt(bodyStart) + indentedLines.join(model.getEOL()).length);
                    editor.setSelection({ startLineNumber: bodyStart.lineNumber, startColumn: bodyStart.column,
                        endLineNumber: bodyEnd.lineNumber, endColumn: bodyEnd.column });
                    editor.focus();
                    return;
                }
                if (open === '{' && /[^\s]/.test(selectedText)) {
                    // Prefer Monaco's language-aware typing behavior. Some language configurations
                    // do not define brace surround pairs, so recover the selection if typing only
                    // replaces it with the opening brace.
                    const valueBefore = model.getValue();
                    const autoSurroundOption = 14 as monacoEditor.EditorOption;
                    const previousAutoSurround = editor.getOption(autoSurroundOption);
                    try {
                        editor.updateOptions({ autoSurround: 'brackets' });
                        editor.trigger('monaco-mobile-ribbon', 'type', { text: open });
                    } finally {
                        editor.updateOptions({ autoSurround: previousAutoSurround });
                    }
                    const nativeSelection = editor.getSelection();
                    if (nativeSelection && model.getValueInRange(nativeSelection) === selectedText) {
                        editor.focus();
                        return;
                    }
                    const valueAfter = model.getValue();
                    let prefix = 0;
                    while (prefix < valueBefore.length && prefix < valueAfter.length && valueBefore[prefix] === valueAfter[prefix]) prefix++;
                    let suffix = 0;
                    while (suffix < valueBefore.length - prefix && suffix < valueAfter.length - prefix &&
                        valueBefore[valueBefore.length - 1 - suffix] === valueAfter[valueAfter.length - 1 - suffix]) suffix++;
                    const changedStart = model.getPositionAt(prefix);
                    const changedEnd = model.getPositionAt(valueAfter.length - suffix);
                    const fallbackRange = { startLineNumber: changedStart.lineNumber, startColumn: changedStart.column,
                        endLineNumber: changedEnd.lineNumber, endColumn: changedEnd.column };
                    editor.executeEdits('monaco-mobile-ribbon-pair', [{ range: fallbackRange, text: `${open}${selectedText}${close}` }]);
                    const innerStart = model.getPositionAt(prefix + open.length);
                    const innerEnd = model.getPositionAt(prefix + open.length + selectedText.length);
                    editor.setSelection({ startLineNumber: innerStart.lineNumber, startColumn: innerStart.column,
                        endLineNumber: innerEnd.lineNumber, endColumn: innerEnd.column });
                    editor.focus();
                    return;
                }
                editor.executeEdits('monaco-mobile-ribbon-pair', [{ range: selection, text: `${open}${selectedText}${close}` }]);
                const startOffset = startOffsetBeforeEdit + open.length;
                const endOffset = startOffset + selectedText.length;
                const start = model.getPositionAt(startOffset), end = model.getPositionAt(endOffset);
                editor.setSelection({ startLineNumber: start.lineNumber, startColumn: start.column, endLineNumber: end.lineNumber, endColumn: end.column });
                editor.focus();
            }, icon);
            addPair('[]', '[', ']', '<path d="M9 5H6v14h3M15 5h3v14h-3"/>');
            addPair('{}', '{', '}', '<path d="M10 4c-3 0-3 2-3 4v1c0 2-1 3-3 3 2 0 3 1 3 3v1c0 2 0 4 3 4M14 4c3 0 3 2 3 4v1c0 2 1 3 3 3-2 0-3 1-3 3v1c0 2 0 4-3 4"/>');
            addPair('()', '(', ')', '<path d="M10 5C7 7 7 17 10 19M14 5c3 2 3 12 0 14"/>');
        } else if (ribbonMode === 'select') {
            const navigation = document.createElement('div');
            navigation.className = 'monaco-mobile-ribbon-navigation';
            navigation.dataset.testid = 'ribbon-navigation';
            const arrowGroup = document.createElement('div');
            arrowGroup.className = 'monaco-mobile-ribbon-arrow-group';
            arrowGroup.dataset.testid = 'ribbon-arrows';
            for (const [label, glyph] of [
                ['Move left', '<path d="m14 5-7 7 7 7"/>'], ['Move up', '<path d="m5 14 7-7 7 7"/>'],
                ['Move down', '<path d="m5 10 7 7 7-7"/>'], ['Move right', '<path d="m10 5 7 7-7 7"/>'],
            ]) {
                const button = addButton(arrowGroup, '', () => {
                    const hasRange = Boolean(editor.getSelection() && !editor.getSelection()!.isEmpty());
                    const edge = selectionEdge;
                    const op = label === 'Move left' ? (hasRange ? (edge === 'before' ? 'growChar' : 'shrinkChar') : 'char')
                        : label === 'Move right' ? (hasRange ? (edge === 'after' ? 'growChar' : 'shrinkChar') : 'char')
                            : label === 'Move up' ? 'lineUp' : 'lineDown';
                    moveSelectionEdge(label === 'Move left' || label === 'Move up' ? (hasRange ? edge : 'before') : (hasRange ? edge : 'after'), op);
                }, glyph, 'icon-only navigation-icon');
                button.classList.add('icon-only', 'navigation-icon');
                button.setAttribute('aria-label', label);
                button.title = label;
            }
            navigation.appendChild(arrowGroup);
            const currentRange = Boolean(editor.getSelection() && !editor.getSelection()!.isEmpty());
            let selectionActions: HTMLElement | undefined;
            const wordGroup = document.createElement('div');
            wordGroup.className = 'monaco-mobile-ribbon-word-group';
            wordGroup.dataset.testid = 'ribbon-word-commands';
            for (const operation of currentRange
                ? (selectionEdge === 'before'
                    ? [{ label: 'Word −', op: 'growWord', icon: '<path d="M15 5 8 12l7 7"/><path d="M20 5 13 12l7 7"/>' }, { label: 'Word +', op: 'shrinkWord', icon: '<path d="m9 5 7 7-7 7"/><path d="m4 5 7 7-7 7"/>' }]
                    : [{ label: 'Word −', op: 'shrinkWord', icon: '<path d="M15 5 8 12l7 7"/><path d="M20 5 13 12l7 7"/>' }, { label: 'Word +', op: 'growWord', icon: '<path d="m9 5 7 7-7 7"/><path d="m4 5 7 7-7 7"/>' }])
                : [{ label: 'Word left', op: 'wordLeft', icon: '<path d="M15 5 8 12l7 7"/><path d="M20 5 13 12l7 7"/>' }, { label: 'Word right', op: 'wordRight', icon: '<path d="m9 5 7 7-7 7"/><path d="m4 5 7 7-7 7"/>' }]) {
                const button = addButton(wordGroup, '', () => {
                    if (operation.op === 'wordLeft') moveSelectionEdge('before', 'word');
                    else if (operation.op === 'wordRight') moveSelectionEdge('after', 'word');
                    else moveSelectionEdge(selectionEdge, operation.op);
                }, operation.icon, 'icon-only navigation-icon');
                button.setAttribute('aria-label', operation.label);
                button.title = operation.label;
            }
            navigation.appendChild(wordGroup);
            const boundaryGroup = document.createElement('div');
            boundaryGroup.className = 'monaco-mobile-ribbon-boundary-group';
            boundaryGroup.dataset.testid = 'ribbon-boundaries';
            for (const operation of [
                { label: 'Home', op: 'home', icon: '<path d="M5 4v16M20 7H9m0 0 4-4m-4 4 4 4"/>' },
                { label: 'End', op: 'end', icon: '<path d="M19 4v16M4 7h11m0 0-4-4m4 4-4 4"/>' },
            ]) {
                const button = addButton(boundaryGroup, '', () => moveSelectionEdge(selectionEdge, operation.op), operation.icon, 'icon-only navigation-icon');
                button.setAttribute('aria-label', operation.label);
                button.title = operation.label;
            }
            navigation.appendChild(boundaryGroup);
            const selectionShortcuts = document.createElement('div');
            selectionShortcuts.className = 'monaco-mobile-ribbon-selection-actions';
            selectionShortcuts.dataset.testid = 'ribbon-selection-shortcuts';
            // Select Line stays available with an existing range too, so using
            // Select All does not remove a command and shift the ribbon layout.
            const selectionShortcutActions = currentRange
                ? ['line'] as MonacoMobileAction[]
                : ['word', 'line', 'all'] as MonacoMobileAction[];
            for (const action of selectionShortcutActions) {
                addButton(selectionShortcuts, actionLabels[action], () => { void runAction(action); }, actionIcons[action]);
            }
            if (selectionShortcutActions.length) navigation.appendChild(selectionShortcuts);
            if (currentRange) {
                selectionActions = document.createElement('div');
                selectionActions.className = 'monaco-mobile-ribbon-selection-actions';
                selectionActions.dataset.testid = 'ribbon-selection-actions';
                const selectAll = addButton(selectionActions, 'Select All', () => moveSelectionEdge(selectionEdge, 'all'), actionIcons.all, 'icon-only');
                selectAll.title = 'Select all';
                const deselect = addButton(selectionActions, 'Deselect', () => moveSelectionEdge(selectionEdge, 'deselect'), '<path d="m6 6 12 12M18 6 6 18"/>', 'icon-only');
                deselect.title = 'Deselect';
                navigation.appendChild(selectionActions);
            }
            editRow.appendChild(navigation);
        } else if (ribbonMode === 'tools') {
            for (const entry of editorEntries) {
                addButton(editRow, entry.label, () => { void runMenuEntry(entry); }, entry.icon);
            }
        }
        for (const entry of customEntries.filter((candidate) => candidate.customAction?.placement === ribbonMode)) {
            addButton(editRow, entry.label, () => { void runMenuEntry(entry); }, entry.icon);
        }
        const viewport = document.createElement('div');
        viewport.className = 'monaco-mobile-ribbon-viewport';
        viewport.dataset.testid = 'ribbon-viewport';
        const content = document.createElement('div');
        content.className = 'monaco-mobile-ribbon-content';
        content.dataset.testid = 'ribbon-content';
        content.append(editRow);
        const collapse = document.createElement('button');
        collapse.type = 'button';
        collapse.className = 'monaco-mobile-ribbon-button ribbon-collapse';
        const expanding = manuallyHidden || autoHidden;
        const collapseLabel = expanding ? 'Expand ribbon' : 'Collapse ribbon';
        collapse.setAttribute('aria-label', collapseLabel);
        const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        chevron.setAttribute('viewBox', '0 0 20 20');
        chevron.setAttribute('aria-hidden', 'true');
        chevron.setAttribute('class', 'monaco-mobile-ribbon-icon');
        const chevronPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        chevronPath.setAttribute('d', expanding ? 'm5 7 5 5 5-5' : 'm5 13 5-5 5 5');
        chevron.appendChild(chevronPath);
        collapse.appendChild(chevron);
        collapse.addEventListener('click', () => {
            moreExpanded = false;
            const expanding = collapseLabel === 'Expand ribbon';
            if (expanding) {
                const reopenAutoHidden = autoHidden && !manuallyHidden;
                if (reopenAutoHidden) touchMenu.dataset.ribbonInitialized = 'true';
                manuallyHidden = false;
                autoHidden = false;
                if (!reopenAutoHidden) {
                    ribbonWindowStart = 0;
                }
            } else manuallyHidden = true;
            collapse.focus({ preventScroll: true });
            renderMenu();
            const replacement = touchMenu.querySelector<HTMLButtonElement>('[data-testid="ribbon-collapse"]');
            if (expanding || !('ontouchstart' in window)) replacement?.focus({ preventScroll: true });
            else replacement?.blur();
            updateRibbonLayout();
            if (expanding && ribbonMode === 'find') {
                requestAnimationFrame(() => {
                    if (manuallyHidden || autoHidden || ribbonMode !== 'find') return;
                    touchMenu.querySelector<HTMLTextAreaElement>(`[data-testid="${findLastFocusedField}"]`)?.focus({ preventScroll: true });
                });
            }
        });
        collapse.dataset.testid = 'ribbon-collapse';
        viewport.appendChild(content);
        viewport.scrollLeft = ribbonScrollLeft;
        modeBar.appendChild(modeTabs);
        const enableTrackpadRibbonScroll = (scroller: HTMLElement) => {
            scroller.addEventListener('wheel', (event) => {
                if (scroller.scrollWidth <= scroller.clientWidth) return;
                // Some trackpads and mouse wheels report a horizontal gesture as deltaY
                // (or as Shift+wheel). Route that input to the ribbon's horizontal lane.
                const delta = event.deltaX || event.deltaY;
                if (!delta) return;
                const next = Math.max(0, Math.min(scroller.scrollWidth - scroller.clientWidth, scroller.scrollLeft + delta));
                if (next === scroller.scrollLeft) return;
                event.preventDefault();
                scroller.scrollLeft = next;
            }, { passive: false });
        };
        enableTrackpadRibbonScroll(modeTabs);
        enableTrackpadRibbonScroll(viewport);
        modeTabs.addEventListener('scroll', () => { ribbonTabsScrollLeft = modeTabs.scrollLeft; }, { passive: true });
        const more = addButton(modeBar, moreExpanded ? 'Less' : 'Main menu', () => {
            moreExpanded = !moreExpanded;
            renderMenu();
        }, '<path d="M4 6h16M4 12h16M4 18h16"/>', 'more icon-only ribbon-menu');
        more.setAttribute('aria-label', moreExpanded ? 'Close main menu' : 'Main menu');
        more.title = moreExpanded ? 'Close main menu' : 'Main menu';
        modeBar.appendChild(collapse);
        touchMenu.append(modeBar, viewport, overflow);
        if (ribbonMode === 'find') updateFindStatus(findSearchText ? `${currentFindIndex + 1} of ${findMatches.length}` : '');
        modeTabs.scrollLeft = ribbonTabsScrollLeft;
        if (manuallyHidden || autoHidden) viewport.style.height = '0px';
        touchMenu.classList.toggle('find-mode', ribbonMode === 'find');
        touchMenu.classList.toggle('monaco-mobile-dark', node.classList.contains('vs-dark'));
        touchMenu.classList.toggle('monaco-mobile-light', !node.classList.contains('vs-dark'));
        if (activeControl) {
            const controls = [...touchMenu.querySelectorAll<HTMLElement>('[data-testid]')];
            const replacement = (activeControl.testid && controls.find((control) => control.dataset.testid === activeControl.testid)) ||
                [...touchMenu.querySelectorAll<HTMLButtonElement>('.monaco-mobile-ribbon-button')].find((button) =>
                    button.getAttribute('aria-label') === activeControl.label && button.getAttribute('role') === activeControl.role) ||
                [...touchMenu.querySelectorAll<HTMLButtonElement>('.monaco-mobile-ribbon-button')].find((button) =>
                    activeControl.classes.includes('more') && button.classList.contains('more'));
            replacement?.focus({ preventScroll: true });
            if (replacement instanceof HTMLTextAreaElement && activeControl.selectionStart !== null && activeControl.selectionStart !== undefined) {
                replacement.setSelectionRange(activeControl.selectionStart, activeControl.selectionEnd ?? activeControl.selectionStart);
            }
        }
        requestAnimationFrame(() => {
            if (disposed) return;
            viewport.scrollLeft = ribbonScrollLeft;
            measureRibbonRows();
        });
    };
    const openMenu = (position: MonacoMobilePosition, x: number, y: number) => {
        if (position && (!editor.getSelection() || editor.getSelection()?.isEmpty())) editor.setPosition(position, 'monaco-mobile-ribbon');
        if (editor.getSelection() && !editor.getSelection()!.isEmpty()) showHandles(true);
        menuAnchor = { position, x, y };
        autoHidden = false;
        if (!menuAnchor) ribbonMode = 'edit';
        moreExpanded = false;
        renderMenu();
        updateRibbonLayout();
    };
    const openMenuAfter = (position: MonacoMobilePosition, x: number, y: number) => {
        window.clearTimeout(menuTimer);
        openMenu(position, x, y);
    };
    const getHandleModelPosition = (edge: 'start' | 'end'): MonacoMobilePosition | null => {
        const selection = editor.getSelection();
        if (!handlesVisible || !selection || selection.isEmpty()) return null;
        if (drag) {
            const start = before(drag.moving, drag.fixed) ? drag.moving : drag.fixed;
            const end = before(drag.moving, drag.fixed) ? drag.fixed : drag.moving;
            return edge === 'start' ? start : end;
        }
        return edge === 'start'
            ? { lineNumber: selection.startLineNumber, column: selection.startColumn }
            : { lineNumber: selection.endLineNumber, column: selection.endColumn };
    };
    const updateHandles = () => {
        if (disposed) return;
        const selection = editor.getSelection();
        if (!handlesVisible || !selection || selection.isEmpty()) {
            if (handlesVisible) showHandles(false);
            return;
        }
        const layout = editor.getLayoutInfo();
        const hidden = manuallyHidden || autoHidden;
        const visibleTop = hidden ? 0 : Math.max(compactRibbonHeight, Math.ceil(touchMenu.offsetHeight || measuredRibbonInset));
        handleLayer.style.top = `${visibleTop}px`;
        for (const edge of ['start', 'end'] as const) {
            const position = getHandleModelPosition(edge);
            const point = position && editor.getScrolledVisiblePosition(position);
            const handle = handles[edge];
            if (!point || !handle.isConnected) { handle.style.display = 'none'; continue; }
            const lineTop = point.top;
            const lineBottom = point.top + point.height;
            const inHorizontalBounds = point.left >= layout.contentLeft - 0.5 && point.left <= layout.width + 0.5;
            const inVerticalBounds = edge === 'start'
                ? lineTop >= visibleTop - 0.5 && lineTop < layout.height
                : lineBottom > visibleTop && lineBottom <= layout.height + 0.5;
            if (!inHorizontalBounds || !inVerticalBounds) { handle.style.display = 'none'; continue; }
            handle.classList.toggle('touch-selection-handle-start', edge === 'start');
            handle.classList.toggle('touch-selection-handle-end', edge === 'end');
            handle.style.display = 'block';
            const handleWidth = handle.offsetWidth || 44;
            handle.style.left = `${point.left - handleWidth / 2}px`;
            handle.style.setProperty('--selection-line-height', `${point.height}px`);
            const localTop = edge === 'start' ? lineTop - 17 : lineBottom - 5;
            handle.style.top = `${localTop - visibleTop}px`;
        }
    };
    const refreshMenuForSelection = () => {
        moreExpanded = false;
        const selection = editor.getSelection();
        if (selection && !selection.isEmpty() && menuAnchor) {
            menuAnchor = { ...menuAnchor, position: { lineNumber: selection.startLineNumber, column: selection.startColumn } };
        }
        editor.focus();
        renderMenu();
        requestAnimationFrame(() => { editor.layoutOverlayWidget(ribbonWidget); menuInteraction = false; });
    };
    const runAction = async (action: MonacoMobileAction) => {
        const model = editor.getModel();
        const anchor = menuAnchor?.position ?? editor.getPosition();
        if (!model || !anchor) return;
        menuInteraction = true;
        if (action === 'word') selectWord(anchor);
        else if (action === 'line') selectLine(anchor);
        else if (action === 'all') {
            const lines = model.getLineCount();
            setRange({ lineNumber: 1, column: 1 }, { lineNumber: lines, column: model.getLineMaxColumn(lines) });
        } else if (action === 'delete') {
            const selection = editor.getSelection();
            if (isEditable() && selection && !selection.isEmpty()) editor.executeEdits('monaco-mobile-delete', [{ range: selection, text: '' }]);
        } else {
            const selection = editor.getSelection();
            if ((action === 'copy' || action === 'cut') && (!selection || selection.isEmpty())) {
                hideMenu();
                requestAnimationFrame(() => { menuInteraction = false; });
                return;
            }
            const text = selection ? model.getValueInRange(selection) : '';
            let succeeded = true;
            try {
                if (action === 'copy' || action === 'cut') {
                    if (!clipboard?.writeText) throw new Error('Clipboard write access is unavailable in this context.');
                    await clipboard.writeText(text);
                    if (action === 'cut' && selection && !selection.isEmpty()) editor.executeEdits('monaco-mobile-cut', [{ range: selection, text: '' }]);
                } else if (action === 'paste') {
                    if (!clipboard?.readText) throw new Error('Clipboard read access is unavailable in this context.');
                    const pasted = await clipboard.readText();
                    const range = selection && !selection.isEmpty() ? selection : editor.getSelection();
                    if (range) editor.executeEdits('monaco-mobile-paste', [{ range, text: pasted, forceMoveMarkers: true }]);
                }
            } catch (error) {
                succeeded = false;
                options.onClipboardError?.(error, action);
            }
            if (succeeded) options.onAction?.(action);
            hideMenu();
            editor.focus();
            requestAnimationFrame(() => { menuInteraction = false; });
            return;
        }
        options.onAction?.(action);
        if (action === 'word' || action === 'line' || action === 'all') {
            refreshMenuForSelection();
            return;
        }
        hideMenu();
        editor.focus();
        requestAnimationFrame(() => { menuInteraction = false; });
    };
    const runMenuEntry = async (entry: MenuEntry) => {
        if (entry.mobileAction) return runAction(entry.mobileAction);
        menuInteraction = true;
        const selection = editor.getSelection();
        if (entry.customAction) {
            if (entry.customAction.isEnabled && !entry.customAction.isEnabled(editor, selection)) {
                renderMenu();
                menuInteraction = false;
                return;
            }
            editor.focus();
            await entry.customAction.run(editor, selection);
            if (disposed) return;
        } else if (entry.editorAction) {
            if (!entry.editorAction.isSupported()) {
                renderMenu();
                menuInteraction = false;
                return;
            }
            editor.focus();
            await entry.editorAction.run();
        }
        if (entry.editorAction?.id === 'editor.action.rename') {
            hideMenu();
            const focusRenameInput = (attempt = 0) => {
                const renameInput = document.querySelector<HTMLInputElement>('.rename-input');
                if (renameInput) {
                    menuInteraction = false;
                    renameInput.focus({ preventScroll: true });
                } else if (attempt < 60) requestAnimationFrame(() => focusRenameInput(attempt + 1));
                else menuInteraction = false;
            };
            requestAnimationFrame(() => focusRenameInput());
            return;
        }
        editor.focus();
        if (menuAnchor) {
            const currentSelection = editor.getSelection();
            if (currentSelection && !currentSelection.isEmpty()) {
                menuAnchor = { ...menuAnchor, position: { lineNumber: currentSelection.startLineNumber, column: currentSelection.startColumn } };
            }
            renderMenu();
        }
        requestAnimationFrame(() => { menuInteraction = false; });
    };
    const onTouchStart = (event: TouchEvent) => {
        const touch = event.touches[0];
        const target = event.target instanceof Element ? event.target : null;
        if (!touch || !target || target.closest('.minimap, .scrollbar, .margin, .suggest-widget, .find-widget, .monaco-editor-hover, .monaco-editor-overlaymessage, .monaco-mobile-ribbon, .touch-selection-handle')) return;
        outsideDismissed = false;
        const position = getPosition(touch.clientX, touch.clientY);
        hideMenu();
        const selection = pendingTouchSelection ?? editor.getSelection();
        pendingTouchSelection = undefined;
        const current: Gesture = { x: touch.clientX, y: touch.clientY, position,
            initialSelection: selection && !selection.isEmpty() ? selection : undefined,
            moved: false, longPressed: false, timer: 0 };
        current.timer = window.setTimeout(() => {
            if (gesture !== current || current.moved || !current.position) return;
            current.longPressed = true;
            const selection = editor.getSelection();
            if (selection && !selection.isEmpty()) showHandles(true);
            else editor.setPosition(current.position, 'monaco-mobile-caret');
            openMenuAfter(current.position, current.x, current.y);
        }, 480);
        gesture = current;
    };
    const onTouchMove = (event: TouchEvent) => {
        const touch = event.touches[0];
        if (!gesture || !touch) return;
        if (Math.hypot(touch.clientX - gesture.x, touch.clientY - gesture.y) > 10) {
            gesture.moved = true;
            ribbonExpandTap = null;
            window.clearTimeout(gesture.timer);
        }
    };
    const onTouchEnd = (event: TouchEvent) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('.find-widget')) {
            event.stopPropagation();
            if (gesture) window.clearTimeout(gesture.timer);
            gesture = null;
            return;
        }
        const current = gesture;
        if (!current) return;
        gesture = null;
        window.clearTimeout(current.timer);
        if (event.type === 'touchcancel') return;
        const touch = event.changedTouches[0];
        if (!touch || Math.hypot(touch.clientX - current.x, touch.clientY - current.y) > 10) return;
        if (current.moved) return;
        const wasAutoHidden = autoHidden;
        if (!current.longPressed) focusEditor();
        if (current.longPressed || !current.position) return;
        const now = Date.now();
        const previous = tapSequence;
        const model = editor.getModel();
        const expandMatch = ribbonExpandTap && now - ribbonExpandTap.at < 600
            && Math.hypot(touch.clientX - ribbonExpandTap.x, touch.clientY - ribbonExpandTap.y) <= 28
            ? ribbonExpandTap : null;
        if (expandMatch) {
            ribbonExpandTap = null;
            requestAnimationFrame(() => {
                selectWord(expandMatch.position);
                openMenuAfter(expandMatch.position, expandMatch.x, expandMatch.y);
            });
            tapSequence = { position: expandMatch.position, at: now, count: 2 };
            return;
        }
        const previousWord = previous && model?.getWordAtPosition(previous.position);
        const currentWord = model?.getWordAtPosition(current.position);
        const same = previous && now - previous.at < 600 && previousWord && currentWord
            && previous.position.lineNumber === current.position.lineNumber
            && previousWord.startColumn === currentWord.startColumn && previousWord.endColumn === currentWord.endColumn;
        const count = same ? previous.count + 1 : 1;
        if (count === 1 && wasAutoHidden && currentWord) {
            // Focus will expand the ribbon and add top padding, shifting the
            // tapped word downward before the second tap of a double-tap lands.
            ribbonExpandTap = { x: touch.clientX, y: touch.clientY, position: current.position, at: now };
        } else {
            ribbonExpandTap = null;
        }
        const selection = current.initialSelection ?? editor.getSelection();
        if (selection && !selection.isEmpty() && !inside(current.position, selection)) {
            if (currentWord) {
                requestAnimationFrame(() => { selectWord(current.position); openMenuAfter(current.position!, current.x, current.y); });
                tapSequence = null;
            } else {
                editor.setPosition(current.position, 'monaco-mobile-caret');
                showHandles(false);
                hideMenu();
                tapSequence = { position: current.position, at: now, count: 1 };
            }
            return;
        }
        if (count === 2) requestAnimationFrame(() => { selectWord(current.position); openMenuAfter(current.position!, current.x, current.y); });
        else if (count >= 3) {
            requestAnimationFrame(() => { selectLine(current.position); openMenuAfter(current.position!, current.x, current.y); });
            tapSequence = null;
            return;
        }
        tapSequence = { position: current.position, at: now, count };
    };
    const onPointerDown = (event: PointerEvent) => {
        if (event.pointerType !== 'touch') return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target || target.closest('.monaco-mobile-ribbon, .touch-selection-handle, .find-widget, .suggest-widget, .monaco-editor-hover, .monaco-editor-overlaymessage')) return;
        outsideDismissed = false;
        const selection = editor.getSelection();
        pendingTouchSelection = selection && !selection.isEmpty() ? selection : undefined;
        const position = getPosition(event.clientX, event.clientY);
        if (!position || !selection || selection.isEmpty() || inside(position, selection)) return;
        const model = editor.getModel();
        if (model?.getWordAtPosition(position)) {
            selectWord(position);
            openMenuAfter(position, event.clientX, event.clientY);
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        editor.setPosition(position, 'monaco-mobile-caret');
        showHandles(false);
        hideMenu();
        event.preventDefault();
        event.stopPropagation();
        tapSequence = null;
    };
    const onContextMenu = (event: MouseEvent) => {
        if (!isMobile()) return;
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.closest('.view-lines, .selected-text')) return;
        const position = getPosition(event.clientX, event.clientY);
        if (!position) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        const selection = editor.getSelection();
        if (!selection || selection.isEmpty()) editor.setPosition(position, 'monaco-mobile-caret');
        openMenuAfter(position, event.clientX, event.clientY);
    };
    const onPointerMove = (event: PointerEvent) => {
        if (!drag || drag.pointerId !== event.pointerId) return;
        const position = getPosition(event.clientX, event.clientY);
        if (!position) return;
        drag.moving = position;
        const start = drag.edge === 'start' ? position : drag.fixed;
        const end = drag.edge === 'end' ? position : drag.fixed;
        setRange(start, end);
        event.preventDefault();
        event.stopPropagation();
    };
    const onPointerUp = (event: PointerEvent) => {
        if (!drag || drag.pointerId !== event.pointerId) return;
        const position = getPosition(event.clientX, event.clientY);
        drag = null;
        updateHandles();
        if (event.type === 'pointerup' && position && !editor.getSelection()?.isEmpty()) {
            openMenuAfter(position, event.clientX, event.clientY);
        }
    };
    const startHandleDrag = (edge: 'start' | 'end', event: PointerEvent) => {
        const selection = editor.getSelection();
        if (!selection) return;
        const moving = edge === 'start'
            ? { lineNumber: selection.startLineNumber, column: selection.startColumn }
            : { lineNumber: selection.endLineNumber, column: selection.endColumn };
        const fixed = edge === 'start'
            ? { lineNumber: selection.endLineNumber, column: selection.endColumn }
            : { lineNumber: selection.startLineNumber, column: selection.startColumn };
        drag = { edge, moving, fixed, pointerId: event.pointerId };
        try { (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); } catch { /* Synthetic test events may lack a native pointer. */ }
        event.preventDefault();
        event.stopPropagation();
    };
    for (const edge of ['start', 'end'] as const) handles[edge].addEventListener('pointerdown', (event) => startHandleDrag(edge, event));
    const hideAutomatically = (dismissedByOutsideTap = false) => {
        // Auto-hide must preserve the page already on screen. Without this,
        // a delayed first row measurement can initialize paging after the
        // ribbon is reopened and move it to a different pair of rows.
        touchMenu.dataset.ribbonInitialized = 'true';
        moreExpanded = false;
        autoHidden = true;
        outsideDismissed = dismissedByOutsideTap;
        renderMenu();
        updateRibbonLayout();
    };
    const dismissOutsideTarget = (target: Element | null) => {
        if (target?.closest('.monaco-mobile-ribbon, .touch-selection-handle, .find-widget')) return;
        // A ribbon transition or outside interaction breaks a consecutive
        // editor-tap sequence; otherwise the next deliberate double tap can
        // inherit a stale count and select a line instead of a word.
        tapSequence = null;
        ribbonExpandTap = null;
        hideMenu();
        // The outside handler belongs to this editor instance only. A host may
        // mount Monaco anywhere (including multiple editors on one page).
        if (manuallyHidden || (target && node.contains(target))) return;
        // An outside tap always dismisses the expanded ribbon. The auto-hide
        // preference only controls focus changes that happen without a tap.
        hideAutomatically(true);
    };
    const dismissOutside = (event: MouseEvent) => {
        const target = event.target instanceof Element ? event.target : null;
        dismissOutsideTarget(target);
    };
    const onSelection = (event: monacoEditor.ICursorSelectionChangedEvent) => {
        const selection = editor.getSelection();
        // Mirror deliberate user selections into Find. Ignore API/model
        // selections generated by search navigation and ribbon controls.
        if (selection && !selection.isEmpty() && (event.source === 'mouse' || event.source === 'keyboard')) {
            const model = editor.getModel();
            if (model) {
                const selectedText = model.getValueInRange(selection);
                if (selectedText && selectedText !== findSearchText) {
                    findSearchText = selectedText;
                    const findInput = touchMenu.querySelector<HTMLTextAreaElement>('[data-testid="find-input"]');
                    if (findInput) {
                        findInput.value = selectedText;
                        const clear = touchMenu.querySelector<HTMLButtonElement>('[data-testid="find-clear"]');
                        if (clear) clear.hidden = false;
                    }
                    if (ribbonMode === 'find') refreshFindMatches();
                }
            }
        }
        if (!selection || selection.isEmpty() || (ribbonMode === 'find' && !editor.hasTextFocus())) showHandles(false);
        else showHandles(true);
        if (touchMenu.contains(document.activeElement)) autoHidden = false;
        if (ribbonMode === 'find') {
            window.cancelAnimationFrame(findSelectionRefreshFrame);
            findSelectionRefreshFrame = window.requestAnimationFrame(() => {
                findSelectionRefreshFrame = 0;
                if (!disposed && ribbonMode === 'find') refreshFindMatches();
            });
            return;
        }
        renderMenu();
        updateRibbonLayout();
    };
    const onEditorViewportChange = () => {
        updateHandles();
        editor.layoutOverlayWidget(ribbonWidget);
        measureRibbonRows();
        requestAnimationFrame(() => { if (!disposed) updateHandles(); });
    };
    const onMobileFindKey = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && ribbonMode === 'find') {
            event.preventDefault();
            event.stopPropagation();
            clearFindHighlights();
            ribbonMode = 'edit';
            renderMenu();
            updateRibbonLayout();
            touchMenu.querySelector<HTMLElement>('[role="tab"][aria-label="Edit"]')?.focus({ preventScroll: true });
            return;
        }
        if (!(event.metaKey || event.ctrlKey)) return;
        const key = event.key.toLocaleLowerCase();
        if (key !== 'f' && key !== 'h') return;
        event.preventDefault();
        event.stopPropagation();
        if (ribbonMode !== 'find') seedFindFromSelection();
        ribbonMode = 'find';
        renderMenu();
        updateRibbonLayout();
        requestAnimationFrame(() => touchMenu.querySelector<HTMLTextAreaElement>(
            `[data-testid="${key === 'h' ? 'replace-input' : 'find-input'}"]`)?.focus({ preventScroll: true }));
    };
    const onBlur = () => {
        const generation = ++blurGeneration;
        requestAnimationFrame(() => {
        if (generation !== blurGeneration) return;
        if (menuInteraction || editor.hasTextFocus()) return;
        if (touchMenu.contains(document.activeElement)) return;
        if (autoHideEnabled) {
            hideAutomatically();
            return;
        }
        showHandles(false);
        hideMenu();
        });
    };
    const checkRibbonFocus = () => {
        const generation = ++focusGeneration;
        requestAnimationFrame(() => {
            if (generation !== focusGeneration) return;
            const active = document.activeElement;
            const editorFocused = node.contains(active) || editor.hasTextFocus();
            const ribbonFocused = touchMenu.contains(active);
            if (editorFocused || ribbonFocused) {
                if (editorFocused && !ribbonFocused) {
                    const selection = editor.getSelection();
                    if (selection && !selection.isEmpty()) showHandles(true);
                }
                // Focus restoration caused by rebuilding the ribbon after an
                // outside tap must not reopen it; a new pointer interaction
                // clears outsideDismissed in onRibbonPointerDown.
                if (autoHidden && outsideDismissed) return;
                if (autoHidden && !manuallyHidden && (editorFocused || ribbonFocused)) {
                    autoHidden = false;
                    renderMenu();
                    updateRibbonLayout();
                }
                return;
            }
            if (!autoHideEnabled || autoHidden) return;
            hideAutomatically();
        });
    };
    const onDocumentFocusIn = () => checkRibbonFocus();
    const onDocumentFocusOut = () => checkRibbonFocus();
    const onRibbonPointerDown = () => {
        // A ribbon interaction takes focus away from Monaco. Keep the model
        // selection, but never leave its touch handles floating over Find or
        // another ribbon control.
        showHandles(false);
        tapSequence = null;
        ribbonExpandTap = null;
        outsideDismissed = false;
        if (!autoHidden) return;
        autoHidden = false;
        renderMenu();
        updateRibbonLayout();
    };
    const matchingRibbonExpandTap = (x: number, y: number) =>
        ribbonExpandTap && Date.now() - ribbonExpandTap.at < 600
        && Math.hypot(x - ribbonExpandTap.x, y - ribbonExpandTap.y) <= 28
            ? ribbonExpandTap : null;
    const completeRibbonExpandTap = (match: NonNullable<typeof ribbonExpandTap>, event: Event) => {
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
        ribbonExpandTap = null;
        suppressRibbonClickUntil = Date.now() + 450;
        tapSequence = { position: match.position, at: Date.now(), count: 2 };
        requestAnimationFrame(() => {
            selectWord(match.position);
            openMenuAfter(match.position, match.x, match.y);
        });
    };
    const onRibbonPointerDownCapture = (event: PointerEvent) => {
        if (matchingRibbonExpandTap(event.clientX, event.clientY)) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            return;
        }
        if ((event.target instanceof Element) && event.target.closest('[data-testid="ribbon-collapse"]')) return;
        onRibbonPointerDown();
    };
    const onRibbonPointerUpCapture = (event: PointerEvent) => {
        const match = matchingRibbonExpandTap(event.clientX, event.clientY);
        if (match) completeRibbonExpandTap(match, event);
    };
    const onRibbonTouchEndCapture = (event: TouchEvent) => {
        const touch = event.changedTouches[0];
        const match = touch && matchingRibbonExpandTap(touch.clientX, touch.clientY);
        if (match) completeRibbonExpandTap(match, event);
    };
    const onRibbonClickCapture = (event: MouseEvent) => {
        if (Date.now() < suppressRibbonClickUntil) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            return;
        }
        const match = matchingRibbonExpandTap(event.clientX, event.clientY);
        if (match) completeRibbonExpandTap(match, event);
    };
    let viewportRefreshFrame = 0;
    let handleScrollRefreshFrame = 0;
    // Handles are rooted in the editor's own coordinate space, so Monaco scroll
    // updates them directly from getScrolledVisiblePosition without DOM lag.
    const onScrollPositionChange = () => updateHandles();
    const onEditorScroll = () => updateHandles();
    const onViewportChange = () => {
        window.cancelAnimationFrame(viewportRefreshFrame);
        viewportRefreshFrame = window.requestAnimationFrame(() => {
            viewportRefreshFrame = 0;
            updateHandles();
            editor.layoutOverlayWidget(ribbonWidget);
            measureRibbonRows();
            requestAnimationFrame(() => {
                if (disposed) return;
                updateHandles();
            });
        });
    };
    const handleLayoutMutationObserver = new MutationObserver(onViewportChange);
    const handleLayoutResizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onViewportChange);
    for (let ancestor: HTMLElement | null = node; ancestor && ancestor !== document.documentElement; ancestor = ancestor.parentElement) {
        handleLayoutMutationObserver.observe(ancestor, { attributes: true, attributeFilter: ['class', 'style'], childList: true });
        handleLayoutResizeObserver?.observe(ancestor);
    }
    internalPaddingChange = true;
    try { editor.updateOptions({ contextmenu: false }); }
    finally { internalPaddingChange = false; }
    const subscriptions = [
        editor.onDidChangeCursorSelection(onSelection), editor.onDidScrollChange(onEditorScroll),
        editor.onDidFocusEditorText(() => {
            const selection = editor.getSelection();
            if (selection && !selection.isEmpty()) showHandles(true);
            if (autoHidden) { autoHidden = false; renderMenu(); updateRibbonLayout(); }
        }),
        editor.onDidLayoutChange(onEditorViewportChange),
        editor.onDidChangeModel(() => { showHandles(false); clearFindHighlights(); hideMenu(); }),
        editor.onDidChangeConfiguration((event) => {
            if (internalPaddingChange) return;
            if (!event.hasChanged(contextmenuOption) && !event.hasChanged(paddingOption)) return;
            renderMenu();
            updateRibbonLayout();
        }),
        editor.onDidChangeModelContent(() => {
            if (ribbonMode === 'find') refreshFindMatches(currentFindIndex);
            else if (!menuInteraction) hideMenu();
        }),
        editor.onDidBlurEditorText(onBlur),
    ];
    node.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    node.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    node.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    node.addEventListener('touchcancel', onTouchEnd, { capture: true, passive: true });
    node.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    document.addEventListener('click', dismissOutside, true);
    document.addEventListener('focusout', onDocumentFocusOut, true);
    document.addEventListener('blur', onDocumentFocusOut, true);
    document.addEventListener('focusin', onDocumentFocusIn, true);
    touchMenu.addEventListener('focusout', onDocumentFocusOut);
    touchMenu.addEventListener('pointerdown', onRibbonPointerDownCapture, true);
    touchMenu.addEventListener('pointerup', onRibbonPointerUpCapture, true);
    touchMenu.addEventListener('touchend', onRibbonTouchEndCapture, true);
    touchMenu.addEventListener('click', onRibbonClickCapture, true);
    node.addEventListener('keydown', onMobileFindKey, true);
    editor.addOverlayWidget(ribbonWidget);
    renderMenu();
    updateRibbonLayout();
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('scroll', onScrollPositionChange, true);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onScrollPositionChange);

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        window.clearTimeout(menuTimer);
        window.cancelAnimationFrame(findSelectionRefreshFrame);
        window.cancelAnimationFrame(findPanelLayoutFrame);
        if (gesture) window.clearTimeout(gesture.timer);
        window.cancelAnimationFrame(viewportRefreshFrame);
        window.cancelAnimationFrame(handleScrollRefreshFrame);
        subscriptions.forEach((subscription) => subscription.dispose());
        node.removeEventListener('touchstart', onTouchStart, true);
        node.removeEventListener('touchmove', onTouchMove, true);
        node.removeEventListener('touchend', onTouchEnd, true);
        node.removeEventListener('touchcancel', onTouchEnd, true);
        node.removeEventListener('pointerdown', onPointerDown, true);
        window.removeEventListener('contextmenu', onContextMenu, true);
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerUp, true);
        document.removeEventListener('click', dismissOutside, true);
        document.removeEventListener('focusout', onDocumentFocusOut, true);
        document.removeEventListener('blur', onDocumentFocusOut, true);
        document.removeEventListener('focusin', onDocumentFocusIn, true);
        touchMenu.removeEventListener('focusout', onDocumentFocusOut);
        touchMenu.removeEventListener('pointerdown', onRibbonPointerDownCapture, true);
        touchMenu.removeEventListener('pointerup', onRibbonPointerUpCapture, true);
        touchMenu.removeEventListener('touchend', onRibbonTouchEndCapture, true);
        touchMenu.removeEventListener('click', onRibbonClickCapture, true);
        node.removeEventListener('keydown', onMobileFindKey, true);
        window.removeEventListener('resize', onViewportChange);
        window.removeEventListener('scroll', onViewportChange, true);
        window.removeEventListener('scroll', onScrollPositionChange, true);
        handleLayoutMutationObserver.disconnect();
        handleLayoutResizeObserver?.disconnect();
        window.visualViewport?.removeEventListener('resize', onViewportChange);
        window.visualViewport?.removeEventListener('scroll', onViewportChange);
        window.visualViewport?.removeEventListener('scroll', onScrollPositionChange);
        editor.removeOverlayWidget(ribbonWidget);
        ribbonHost.classList.remove('monaco-mobile-ribbon-compact');
        if (updateOptionsDescriptor) Object.defineProperty(editor, 'updateOptions', updateOptionsDescriptor);
        else delete (editor as Partial<Editor>).updateOptions;
        originalUpdateOptions({ padding: basePadding, contextmenu: baseContextMenu });
        touchMenu.remove();
        handles.start.remove();
        handles.end.remove();
        handleLayer.remove();
        delete node.dataset.monacoMobile;
        attachedEditors.delete(editor);
    };
    editor.onDidDispose(dispose);
    const controller = {
        dispose,
        refresh: () => { updateHandles(); renderMenu(); updateRibbonLayout(); },
        showRibbon: (mode: MonacoMobileRibbonMode = 'edit') => {
            blurGeneration++;
            if (mode === 'before' || mode === 'after') selectionEdge = mode;
            else if (mode === 'select') selectionEdge = 'before';
            ribbonMode = mode === 'before' || mode === 'after' ? 'select' : mode;
            if (ribbonMode === 'find') seedFindFromSelection();
            else clearFindHighlights();
            autoHidden = false;
            moreExpanded = false;
            renderMenu();
            updateRibbonLayout();
            if (autoHideEnabled && !editor.hasTextFocus()) {
                touchMenu.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')?.focus({ preventScroll: true });
            }
            if (ribbonMode === 'find') {
                refreshFindMatches();
                requestAnimationFrame(() => touchMenu.querySelector<HTMLTextAreaElement>('[data-testid="find-input"]')?.focus({ preventScroll: true }));
            }
        },
    };
    attachedEditors.set(editor, controller);
    return controller;
}

