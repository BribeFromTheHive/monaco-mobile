import type { editor as monacoEditor } from 'monaco-editor';

// editor.api omits these built-in contributions. Import them here so the
// package restores Monaco's native suggestions, snippets, and find widget.
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestController';
import 'monaco-editor/esm/vs/editor/contrib/suggest/browser/suggestInlineCompletions';
import 'monaco-editor/esm/vs/editor/contrib/snippet/browser/snippetController2';
import 'monaco-editor/esm/vs/editor/contrib/find/browser/findController';

export type MonacoMobileAction = 'word' | 'line' | 'all' | 'copy' | 'cut' | 'paste' | 'delete';
export type MonacoMobilePosition = { lineNumber: number; column: number };
export type MonacoMobileCustomAction = {
    id: string;
    label: string;
    icon?: string;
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
    /** Include Monaco actions from getSupportedActions(), or list registered action IDs when the host needs an explicit set. Defaults to true. */
    editorActions?: boolean | readonly string[] | (() => readonly string[]);
    /** Override clipboard access; useful for permission-aware host applications. */
    clipboard?: Partial<Pick<Clipboard, 'readText' | 'writeText'>>;
    onClipboardError?: (error: unknown, action: 'copy' | 'cut' | 'paste') => void;
    /** Notify the host after a menu action, for application-specific behavior. */
    onAction?: (action: MonacoMobileAction) => void;
};

export type MonacoMobileController = { dispose(): void; refresh(): void };
type Editor = monacoEditor.IStandaloneCodeEditor;
type Selection = import('monaco-editor').Selection;
type Gesture = { x: number; y: number; position?: MonacoMobilePosition; moved: boolean; longPressed: boolean; timer: number };
type Drag = { edge: 'start' | 'end'; fixed: MonacoMobilePosition; moving: MonacoMobilePosition; pointerId: number };
type Point = { x: number; y: number };
type MenuEntry = { id: string; label: string; mobileAction?: MonacoMobileAction; customAction?: MonacoMobileCustomAction; editorAction?: monacoEditor.IEditorAction; icon?: string };

const defaultActions: MonacoMobileAction[] = ['word', 'line', 'all', 'copy', 'cut', 'paste', 'delete'];
const attachedEditors = new WeakMap<Editor, MonacoMobileController>();
const actionLabels: Record<MonacoMobileAction, string> = {
    word: 'Select word', line: 'Select line', all: 'Select all', copy: 'Copy', cut: 'Cut', paste: 'Paste', delete: 'Delete',
};
const actionIcons: Partial<Record<MonacoMobileAction, string>> = {
    copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h2"/>',
    cut: '<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><path d="m8 8 12 12M8 16 20 4"/>',
    paste: '<rect x="5" y="5" width="14" height="17" rx="2"/><path d="M9 5V3h6v2M9 12h6M9 16h6"/>',
    delete: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3"/>',
};
const duplicateEditorActionIds = new Set([
    'editor.action.selectAll', 'editor.action.clipboardCopyAction', 'editor.action.clipboardCutAction',
    'editor.action.clipboardPasteAction', 'editor.action.deleteLeft',
]);
const excludedEditorActionIds = new Set(['editor.action.resetSuggestSize']);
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

/** Attach touch selection, draggable range handles, and a compact action menu to a Monaco editor. */
export function attachMonacoMobile(editor: Editor, options: MonacoMobileOptions = {}): MonacoMobileController {
    const attached = attachedEditors.get(editor);
    if (attached) return attached;
    const enabled = options.enabled ?? isMobile();
    if (!enabled) return { dispose() {}, refresh() {} };
    const node = editor.getDomNode();
    if (!node) return { dispose() {}, refresh() {} };

    const isEditable = () => options.editable ?? !editor.getRawOptions().readOnly;
    const clipboard = options.clipboard ?? (typeof navigator !== 'undefined' ? navigator.clipboard : undefined);
    const configuredActions = options.actions ?? defaultActions;
    const touchMenu = document.createElement('div');
    touchMenu.className = 'touch-selection-menu';
    touchMenu.setAttribute('aria-label', 'Text selection actions');
    touchMenu.dataset.testid = 'touch-selection-menu';
    touchMenu.style.display = 'none';
    const themeClass = node.classList.contains('vs-dark') ? 'monaco-mobile-dark' : 'monaco-mobile-light';
    touchMenu.classList.add(themeClass);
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
    let tapSequence: { position: MonacoMobilePosition; at: number; count: number } | null = null;
    let drag: Drag | null = null;
    let menuAnchor: { x: number; y: number; position: MonacoMobilePosition } | null = null;
    let menuPage = 0;
    let handlesVisible = false;
    let menuInteraction = false;
    let menuTimer = 0;
    let frame = 0;

    const hideMenu = () => {
        window.clearTimeout(menuTimer);
        menuAnchor = null;
        touchMenu.style.display = 'none';
        touchMenu.remove();
    };
    const showHandles = (visible: boolean) => {
        handlesVisible = visible;
        if (!visible) {
            for (const handle of Object.values(handles)) { handle.style.display = 'none'; handle.remove(); }
        } else {
            for (const handle of Object.values(handles)) if (!handle.isConnected) document.body.appendChild(handle);
            updateHandles();
        }
    };
    const getPosition = (x: number, y: number): MonacoMobilePosition | undefined => {
        const position = editor.getTargetAtClientPoint(x, y)?.position;
        return position ? { lineNumber: position.lineNumber, column: position.column } : undefined;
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
    const positionMenu = () => {
        if (!menuAnchor || touchMenu.style.display === 'none') return;
        const viewport = window.visualViewport;
        const left = viewport?.offsetLeft ?? 0;
        const top = viewport?.offsetTop ?? 0;
        const width = viewport?.width ?? window.innerWidth;
        const height = viewport?.height ?? window.innerHeight;
        const box = touchMenu.getBoundingClientRect();
        let anchorTop = menuAnchor.y;
        let anchorBottom = menuAnchor.y;
        const selection = editor.getSelection();
        const bounds = node.getBoundingClientRect();
        if (selection && !selection.isEmpty()) {
            const start = editor.getScrolledVisiblePosition({ lineNumber: selection.startLineNumber, column: selection.startColumn });
            const end = editor.getScrolledVisiblePosition({ lineNumber: selection.endLineNumber, column: selection.endColumn });
            if (start && end) {
                anchorTop = bounds.top + Math.min(start.top, end.top);
                anchorBottom = bounds.top + Math.max(start.top + start.height, end.top + end.height);
            }
        }
        const above = anchorTop - box.height - 16;
        const below = anchorBottom + 16;
        const x = Math.max(left + 8, Math.min(left + width - box.width - 8, menuAnchor.x));
        const clampY = (value: number) => Math.max(top + 8, Math.min(top + height - box.height - 8, value));
        const findWidget = node.querySelector<HTMLElement>('.find-widget');
        const widget = findWidget && getComputedStyle(findWidget).display !== 'none' ? findWidget.getBoundingClientRect() : undefined;
        const overlapsWidget = (y: number) => Boolean(widget && x < widget.right && x + box.width > widget.left
            && y < widget.bottom && y + box.height > widget.top);
        const candidates = [above, below].filter((value) => value >= top + 8 && value + box.height <= top + height - 8);
        const clearCandidate = candidates.map(clampY).find((value) => !overlapsWidget(value));
        const y = clearCandidate ?? (above >= top + 8 ? clampY(above) : clampY(below));
        touchMenu.style.left = `${x}px`;
        touchMenu.style.top = `${y}px`;
    };
    const renderMenu = () => {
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
        const orderedMobileActions = hasSelection
            ? [...(['copy', 'cut', 'paste', 'delete'] as const).filter((action) => mobileActions.includes(action)),
                ...mobileActions.filter((action) => !['copy', 'cut', 'paste', 'delete'].includes(action))]
            : mobileActions;
        const mobileEntries: MenuEntry[] = orderedMobileActions.map((action) => ({ id: action, label: actionLabels[action], mobileAction: action }));
        const customSource = options.customActions;
        const customActions = typeof customSource === 'function' ? customSource() : customSource ?? [];
        const customEntries: MenuEntry[] = customActions.filter((action) => !action.isEnabled || action.isEnabled(editor, selection))
            .map((action) => ({ id: `host:${action.id}`, label: action.label, customAction: action, icon: action.icon }));
        const mobileLabels = new Set(mobileActions.map((action) => actionLabels[action].toLocaleLowerCase()));
        const editorActionSource = options.editorActions;
        const requestedEditorActionIds = typeof editorActionSource === 'function' ? editorActionSource()
            : Array.isArray(editorActionSource) ? editorActionSource : [];
        const availableEditorActions = editorActionSource === false ? [] : [
            ...(Array.isArray(editorActionSource) || typeof editorActionSource === 'function' ? [] : editor.getSupportedActions()),
            ...requestedEditorActionIds.map((id) => editor.getAction(id)).filter((action): action is monacoEditor.IEditorAction => Boolean(action)),
        ];
        const seenEditorActionIds = new Set<string>();
        const editorEntries: MenuEntry[] = availableEditorActions
            .filter((action) => {
                if (seenEditorActionIds.has(action.id)) return false;
                seenEditorActionIds.add(action.id);
                return !duplicateEditorActionIds.has(action.id) && !excludedEditorActionIds.has(action.id) && Boolean(action.label?.trim()) &&
                    !mobileLabels.has(action.label.trim().toLocaleLowerCase()) && action.isSupported();
            })
            .map((action) => ({ id: `monaco:${action.id}`, label: action.label, editorAction: action }));
        const entries: MenuEntry[] = [...mobileEntries, ...customEntries, ...editorEntries];
        const pages = Math.ceil(entries.length / 2);
        const items = document.createElement('div');
        items.className = 'touch-selection-menu-items';
        items.setAttribute('role', 'menu');
        const addButton = (label: string, action: () => void, nav = false) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = label;
            if (nav) button.className = 'touch-selection-menu-nav';
            else button.setAttribute('role', 'menuitem');
            button.addEventListener('pointerdown', (event) => { menuInteraction = true; event.stopPropagation(); });
            button.addEventListener('pointerup', () => requestAnimationFrame(() => { menuInteraction = false; }));
            button.addEventListener('pointercancel', () => { menuInteraction = false; });
            button.addEventListener('click', action);
            return button;
        };
        if (menuPage > 0) {
            const previous = addButton('‹', () => { menuPage--; renderMenu(); }, true);
            previous.setAttribute('aria-label', 'Previous actions');
            touchMenu.appendChild(previous);
        }
        for (const entry of entries.slice(menuPage * 2, menuPage * 2 + 2)) {
            const button = addButton(entry.label, () => { void runMenuEntry(entry); });
            button.setAttribute('aria-label', entry.label);
            const iconMarkup = entry.mobileAction ? actionIcons[entry.mobileAction] : undefined;
            if (iconMarkup || entry.icon) {
                button.replaceChildren();
                const icon = iconMarkup
                    ? document.createElementNS('http://www.w3.org/2000/svg', 'svg')
                    : document.createElement('span');
                if (iconMarkup) {
                    icon.setAttribute('viewBox', '0 0 24 24');
                    icon.innerHTML = iconMarkup;
                } else icon.textContent = entry.icon ?? '';
                icon.setAttribute('aria-hidden', 'true');
                icon.setAttribute('class', 'touch-selection-menu-icon');
                const text = document.createElement('span');
                text.textContent = entry.label;
                button.append(icon, text);
            }
            items.appendChild(button);
        }
        touchMenu.appendChild(items);
        if (menuPage < pages - 1) {
            const next = addButton('›', () => { menuPage++; renderMenu(); }, true);
            next.setAttribute('aria-label', 'More actions');
            touchMenu.appendChild(next);
        }
        positionMenu();
    };
    const openMenu = (position: MonacoMobilePosition, x: number, y: number) => {
        menuPage = 0;
        menuAnchor = { position, x: x + 12, y: y + 12 };
        if (!touchMenu.isConnected) document.body.appendChild(touchMenu);
        touchMenu.style.display = 'flex';
        renderMenu();
    };
    const openMenuAfter = (position: MonacoMobilePosition, x: number, y: number) => {
        window.clearTimeout(menuTimer);
        menuTimer = window.setTimeout(() => openMenu(position, x, y), 240);
    };
    const updateHandles = () => {
        if (!handlesVisible || disposed) return;
        const selection = editor.getSelection();
        const bounds = node.getBoundingClientRect();
        if (!selection || selection.isEmpty()) { showHandles(false); return; }
        const start = drag
            ? (before(drag.moving, drag.fixed) ? drag.moving : drag.fixed)
            : { lineNumber: selection.startLineNumber, column: selection.startColumn };
        const end = drag
            ? (before(drag.moving, drag.fixed) ? drag.fixed : drag.moving)
            : { lineNumber: selection.endLineNumber, column: selection.endColumn };
        const startPos = editor.getScrolledVisiblePosition(start);
        const endPos = editor.getScrolledVisiblePosition(end);
        if (!startPos || !endPos) { showHandles(false); return; }
        for (const [edge, point] of [['start', startPos], ['end', endPos]] as const) {
            const handle = handles[edge];
            handle.style.display = 'block';
            handle.style.left = `${bounds.left + point.left - 22}px`;
            handle.style.top = `${bounds.top + point.top + point.height - 5}px`;
        }
    };
    const refreshMenuForSelection = () => {
        const selection = editor.getSelection();
        if (selection && !selection.isEmpty() && menuAnchor) {
            menuAnchor = { ...menuAnchor, position: { lineNumber: selection.startLineNumber, column: selection.startColumn } };
        }
        menuPage = 0;
        editor.focus();
        if (menuAnchor) renderMenu();
        requestAnimationFrame(() => { positionMenu(); menuInteraction = false; });
    };
    const runAction = async (action: MonacoMobileAction) => {
        const model = editor.getModel();
        const anchor = menuAnchor;
        if (!model || !anchor) return;
        menuInteraction = true;
        if (action === 'word') selectWord(anchor.position);
        else if (action === 'line') selectLine(anchor.position);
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
        } else if (entry.editorAction) {
            if (!entry.editorAction.isSupported()) {
                renderMenu();
                menuInteraction = false;
                return;
            }
            editor.focus();
            await entry.editorAction.run();
        }
        if (node.querySelector<HTMLElement>('.find-widget')?.getBoundingClientRect().height) {
            hideMenu();
            requestAnimationFrame(() => { menuInteraction = false; });
            return;
        }
        editor.focus();
        if (menuAnchor) {
            const currentSelection = editor.getSelection();
            if (currentSelection && !currentSelection.isEmpty()) {
                menuAnchor = { ...menuAnchor, position: { lineNumber: currentSelection.startLineNumber, column: currentSelection.startColumn } };
            }
            menuPage = 0;
            renderMenu();
        }
        requestAnimationFrame(() => { menuInteraction = false; });
    };
    const onTouchStart = (event: TouchEvent) => {
        const touch = event.touches[0];
        const target = event.target instanceof Element ? event.target : null;
        if (!touch || !target || target.closest('.minimap, .scrollbar, .margin, .suggest-widget, .monaco-editor-hover, .monaco-editor-overlaymessage, .touch-selection-menu, .touch-selection-handle')) return;
        const position = getPosition(touch.clientX, touch.clientY);
        focusEditor();
        hideMenu();
        const current: Gesture = { x: touch.clientX, y: touch.clientY, position, moved: false, longPressed: false, timer: 0 };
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
            window.clearTimeout(gesture.timer);
        }
    };
    const onTouchEnd = (event: TouchEvent) => {
        const current = gesture;
        if (!current) return;
        gesture = null;
        window.clearTimeout(current.timer);
        if (!current.moved) focusEditor();
        if (current.moved || current.longPressed || !current.position) return;
        const touch = event.changedTouches[0];
        if (!touch || Math.hypot(touch.clientX - current.x, touch.clientY - current.y) > 10) return;
        const now = Date.now();
        const previous = tapSequence;
        const model = editor.getModel();
        const previousWord = previous && model?.getWordAtPosition(previous.position);
        const currentWord = model?.getWordAtPosition(current.position);
        const same = previous && now - previous.at < 600 && previousWord && currentWord
            && previous.position.lineNumber === current.position.lineNumber
            && previousWord.startColumn === currentWord.startColumn && previousWord.endColumn === currentWord.endColumn;
        const count = same ? previous.count + 1 : 1;
        const selection = editor.getSelection();
        if (selection && !selection.isEmpty() && !inside(current.position, selection)) {
            editor.setPosition(current.position, 'monaco-mobile-caret');
            showHandles(false);
            hideMenu();
            tapSequence = null;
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
        if (!target || target.closest('.suggest-widget, .monaco-editor-hover, .monaco-editor-overlaymessage')) return;
        const selection = editor.getSelection();
        const position = getPosition(event.clientX, event.clientY);
        if (!position || !selection || selection.isEmpty() || inside(position, selection)) return;
        editor.setPosition(position, 'monaco-mobile-caret');
        showHandles(false);
        hideMenu();
        tapSequence = null;
    };
    const onContextMenu = (event: MouseEvent) => {
        const target = event.target instanceof Element ? event.target : null;
        if (!target?.closest('.view-lines, .selected-text')) return;
        const position = getPosition(event.clientX, event.clientY);
        if (!position) return;
        event.preventDefault();
        event.stopPropagation();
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
    const dismissOutside = (event: PointerEvent) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest('.touch-selection-menu, .touch-selection-handle')) return;
        hideMenu();
    };
    const onSelection = () => {
        if (editor.getSelection()?.isEmpty()) showHandles(false);
        else updateHandles();
        if (menuAnchor && touchMenu.style.display !== 'none') renderMenu();
    };
    const onBlur = () => requestAnimationFrame(() => {
        if (menuAnchor || menuInteraction || editor.hasTextFocus()) return;
        if (node.querySelector<HTMLElement>('.find-widget')?.getBoundingClientRect().height) {
            if (editor.getSelection() && !editor.getSelection()!.isEmpty()) showHandles(true);
            return;
        }
        showHandles(false);
        hideMenu();
    });
    let viewportRefreshFrame = 0;
    const onViewportChange = () => {
        window.cancelAnimationFrame(viewportRefreshFrame);
        viewportRefreshFrame = window.requestAnimationFrame(() => {
            viewportRefreshFrame = 0;
            updateHandles();
            positionMenu();
        });
    };
    const subscriptions = [
        editor.onDidChangeCursorSelection(onSelection), editor.onDidScrollChange(onSelection),
        editor.onDidLayoutChange(onSelection), editor.onDidChangeModel(() => { showHandles(false); hideMenu(); }),
        editor.onDidChangeConfiguration(() => { if (menuAnchor) renderMenu(); }),
        editor.onDidChangeModelContent(() => { if (!menuInteraction) hideMenu(); }),
        editor.onDidBlurEditorText(onBlur),
    ];
    node.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    node.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    node.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    node.addEventListener('touchcancel', onTouchEnd, { capture: true, passive: true });
    node.addEventListener('pointerdown', onPointerDown, true);
    node.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('pointermove', onPointerMove, { capture: true, passive: false });
    window.addEventListener('pointerup', onPointerUp, true);
    window.addEventListener('pointercancel', onPointerUp, true);
    document.addEventListener('pointerdown', dismissOutside, true);
    window.addEventListener('resize', onViewportChange);
    window.addEventListener('scroll', onViewportChange, true);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);

    const dispose = () => {
        if (disposed) return;
        disposed = true;
        window.clearTimeout(menuTimer);
        if (gesture) window.clearTimeout(gesture.timer);
        window.cancelAnimationFrame(viewportRefreshFrame);
        subscriptions.forEach((subscription) => subscription.dispose());
        node.removeEventListener('touchstart', onTouchStart, true);
        node.removeEventListener('touchmove', onTouchMove, true);
        node.removeEventListener('touchend', onTouchEnd, true);
        node.removeEventListener('touchcancel', onTouchEnd, true);
        node.removeEventListener('pointerdown', onPointerDown, true);
        node.removeEventListener('contextmenu', onContextMenu, true);
        window.removeEventListener('pointermove', onPointerMove, true);
        window.removeEventListener('pointerup', onPointerUp, true);
        window.removeEventListener('pointercancel', onPointerUp, true);
        document.removeEventListener('pointerdown', dismissOutside, true);
        window.removeEventListener('resize', onViewportChange);
        window.removeEventListener('scroll', onViewportChange, true);
        window.visualViewport?.removeEventListener('resize', onViewportChange);
        window.visualViewport?.removeEventListener('scroll', onViewportChange);
        touchMenu.remove();
        handles.start.remove();
        handles.end.remove();
        attachedEditors.delete(editor);
    };
    editor.onDidDispose(dispose);
    const controller = { dispose, refresh: () => { updateHandles(); if (menuAnchor) { menuPage = 0; renderMenu(); } positionMenu(); } };
    attachedEditors.set(editor, controller);
    return controller;
}

