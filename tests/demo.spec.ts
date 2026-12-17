import { expect, test } from '@playwright/test';

const demoUrl = process.env.MONACO_MOBILE_DEMO_URL ?? 'http://127.0.0.1:4179/';

async function dispatchContextMenuForSelection(page: import('@playwright/test').Page, startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number) {
  await page.evaluate(({ startLineNumber, startColumn, endLineNumber, endColumn }) => {
    const editor = window.demoEditor;
    editor.setSelection({ startLineNumber, startColumn, endLineNumber, endColumn });
    const position = { lineNumber: startLineNumber, column: startColumn };
    const visible = editor.getScrolledVisiblePosition(position);
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!visible || !node || !surface) throw new Error('Could not locate the selected text in Monaco.');
    const bounds = node.getBoundingClientRect();
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true,
      clientX: bounds.left + visible.left + 2, clientY: bounds.top + visible.top + visible.height / 2 }));
  }, { startLineNumber, startColumn, endLineNumber, endColumn });
}

async function dispatchContextMenuAtCaret(page: import('@playwright/test').Page, lineNumber = 3, column = 9) {
  await page.evaluate(({ lineNumber, column }) => {
    const editor = window.demoEditor;
    const visible = editor.getScrolledVisiblePosition({ lineNumber, column });
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!visible || !node || !surface) throw new Error('Could not locate the Monaco context-menu target.');
    const bounds = node.getBoundingClientRect();
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true,
      clientX: bounds.left + visible.left + 2, clientY: bounds.top + visible.top + visible.height / 2 }));
  }, { lineNumber, column });
}

async function openMenuWithLongPressWithoutSelection(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    const editor = window.demoEditor;
    const position = { lineNumber: 3, column: 9 };
    const visible = editor.getScrolledVisiblePosition(position);
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!visible || !node || !surface) throw new Error('Could not locate the Monaco long-press target.');
    const bounds = node.getBoundingClientRect();
    const touch = { clientX: bounds.left + visible.left + 2, clientY: bounds.top + visible.top + visible.height / 2 } as Touch;
    const start = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperty(start, 'touches', { value: [touch] });
    surface.dispatchEvent(start);
  });
  await page.clock.runFor(800);
  await page.evaluate(() => {
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!surface) throw new Error('Could not locate the Monaco text surface.');
    const touch = { clientX: 0, clientY: 0 } as Touch;
    const end = new Event('touchend', { bubbles: true }) as TouchEvent;
    Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [touch] } });
    surface.dispatchEvent(end);
  });
}

async function findMenuActionAcrossPages(page: import('@playwright/test').Page, label: string) {
  for (let pageNumber = 0; pageNumber < 100; pageNumber++) {
    const previous = page.getByRole('button', { name: 'Previous actions' });
    if (!(await previous.count())) break;
    await previous.tap();
  }
  for (let pageNumber = 0; pageNumber < 100; pageNumber++) {
    const action = page.getByRole('button', { name: label, exact: true });
    if (await action.count()) return true;
    const more = page.getByRole('button', { name: 'More actions' });
    if (!(await more.count())) return false;
    await more.tap();
  }
  throw new Error(`Could not find menu action ${label} within 100 pages.`);
}

test('demo boots with Monaco and disposes its mobile controls', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await dispatchContextMenuAtCaret(page);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
  await page.waitForTimeout(300);
  await page.evaluate(() => window.demoEditor.dispose());
  await expect(page.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('disposing the ribbon restores host context-menu and padding options', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => window.demoEditor.updateOptions({
    contextmenu: true, padding: { top: 28, bottom: 12 },
  }));
  await expect.poll(() => page.evaluate(() => window.demoEditor.getRawOptions().contextmenu)).toBe(false);
  await page.evaluate(() => window.demoMobile.dispose());
  const restored = await page.evaluate(() => ({
    contextmenu: window.demoEditor.getRawOptions().contextmenu,
    padding: window.demoEditor.getRawOptions().padding,
  }));
  expect(restored.contextmenu).toBe(true);
  expect(restored.padding).toMatchObject({ top: 28, bottom: 12 });
});

test('a normal long-press without a selection omits copy and cut', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await openMenuWithLongPressWithoutSelection(page);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select word' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select line' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cut' })).toHaveCount(0);
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
  const caret = await page.evaluate(() => window.demoEditor.getPosition());
  expect(caret?.lineNumber).toBe(3);
  expect(caret?.column).toBeGreaterThanOrEqual(8);
  expect(caret?.column).toBeLessThan(12);
});

test('an existing single-line selection puts copy first and omits select word', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  const firstAction = page.getByRole('button', { name: 'Copy' });
  await expect(firstAction).toHaveAccessibleName('Copy');
  await expect(page.getByRole('button', { name: 'Cut' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select word' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select line' })).toBeVisible();
});

test('a multi-line selection omits select line', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 9, 4, 17);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select word' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Select line' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select line' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Select all' })).toBeVisible();
});

test('clipboard action icons use one monochrome vector style on mobile', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  for (const label of ['Copy', 'Cut', 'Paste', 'Delete']) {
    const item = page.getByRole('button', { name: label, exact: true });
    await expect(item).toBeAttached();
    const icon = item.locator('svg.monaco-mobile-ribbon-icon');
    await expect(icon).toHaveCount(1);
    await expect(icon).toHaveCSS('width', '19px');
    await expect(icon).toHaveCSS('height', '19px');
    await expect(icon).toHaveCSS('stroke-width', '1.8px');
    await expect(icon).not.toHaveCSS('stroke', 'none');
  }
});

test('Replace keeps the selected word handles and docks the stock widget below the ribbon', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await page.getByRole('tab', { name: 'Find' }).tap();
  await page.getByRole('button', { name: 'Replace', exact: true }).tap();
  const widget = page.locator('#editor .find-widget');
  await expect(widget).toBeVisible();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  const docked = await page.evaluate(() => {
    const ribbon = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const widget = document.querySelector<HTMLElement>('#editor .find-widget')!;
    return { top: widget.getBoundingClientRect().top, bottom: ribbon.getBoundingClientRect().bottom,
      position: getComputedStyle(widget).position, cssTop: getComputedStyle(widget).top,
      cssVar: getComputedStyle(document.querySelector<HTMLElement>('#editor .monaco-editor')!).getPropertyValue('--monaco-mobile-find-top'),
      inEditor: document.querySelector<HTMLElement>('#editor .monaco-editor')!.contains(widget),
      editorClass: document.querySelector<HTMLElement>('#editor .monaco-editor')!.className };
  });
  expect(docked.top, JSON.stringify(docked)).toBeGreaterThanOrEqual(docked.bottom - 2);
  await expect(page.locator('[data-testid="touch-selection-handle-start"]')).toBeVisible();
  await expect(page.locator('[data-testid="touch-selection-handle-end"]')).toBeVisible();
  const alignment = await page.evaluate(() => {
    const selection = window.demoEditor.getSelection()!;
    const start = window.demoEditor.getScrolledVisiblePosition({ lineNumber: selection.startLineNumber, column: selection.startColumn })!;
    const end = window.demoEditor.getScrolledVisiblePosition({ lineNumber: selection.endLineNumber, column: selection.endColumn })!;
    const editorBounds = document.querySelector<HTMLElement>('#editor .monaco-editor')!.getBoundingClientRect();
    return { startX: editorBounds.left + start.left, endX: editorBounds.left + end.left,
      startY: editorBounds.top + start.top + start.height + 17, endY: editorBounds.top + end.top + end.height + 17 };
  });
  const [startHandle, endHandle] = await Promise.all([
    page.locator('[data-testid="touch-selection-handle-start"]').boundingBox(),
    page.locator('[data-testid="touch-selection-handle-end"]').boundingBox(),
  ]);
  expect(startHandle).not.toBeNull();
  expect(endHandle).not.toBeNull();
  expect(Math.abs(startHandle!.x + startHandle!.width / 2 - alignment.startX)).toBeLessThan(8);
  expect(Math.abs(endHandle!.x + endHandle!.width / 2 - alignment.endX)).toBeLessThan(8);
  expect(Math.abs(startHandle!.y + startHandle!.height / 2 - alignment.startY)).toBeLessThan(4);
  expect(Math.abs(endHandle!.y + endHandle!.height / 2 - alignment.endY)).toBeLessThan(4);
});

test('ribbon mode switches preserve selection and scroll state', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const ribbonHeight = await ribbon.evaluate((element) => element.getBoundingClientRect().height);
  const before = await page.evaluate(() => ({
    selection: window.demoEditor.getModel()!.getValueInRange(window.demoEditor.getSelection()!),
    scrollTop: window.demoEditor.getScrollTop(),
    position: window.demoEditor.getPosition(),
  }));
  for (const mode of ['Find', 'Indent', 'Before', 'After', 'Edit']) {
    await page.getByRole('tab', { name: mode }).tap();
    await expect(page.getByRole('tab', { name: mode })).toHaveAttribute('aria-selected', 'true');
    const after = await page.evaluate(() => ({
      selection: window.demoEditor.getModel()!.getValueInRange(window.demoEditor.getSelection()!),
      scrollTop: window.demoEditor.getScrollTop(),
      position: window.demoEditor.getPosition(),
    }));
    expect(after.selection).toBe(before.selection);
    expect(after.position).toEqual(before.position);
    expect(after.scrollTop).toBe(before.scrollTop);
    expect(await ribbon.evaluate((element) => element.getBoundingClientRect().height)).toBe(ribbonHeight);
  }
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  expect(await ribbon.evaluate((element) => element.getBoundingClientRect().height)).toBe(ribbonHeight);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toHaveCount(0);
});

test('Before and After move independent selection edges and expose full-size word controls', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 22);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Before' }).tap();
  await expect(page.getByRole('tab', { name: 'Before' })).toHaveAttribute('aria-selected', 'true');
  let selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 22 });
  await page.getByRole('button', { name: 'Character', exact: true }).tap();
  selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection?.startColumn).toBe(8);
  expect(selection?.endColumn).toBe(22);

  await page.getByRole('tab', { name: 'After' }).tap();
  await expect(page.getByRole('tab', { name: 'After' })).toHaveAttribute('aria-selected', 'true');
  selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection).toMatchObject({ startLineNumber: 3, startColumn: 8, endLineNumber: 3, endColumn: 22 });
  await page.getByRole('button', { name: 'Character', exact: true }).tap();
  selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection?.startColumn).toBe(8);
  expect(selection?.endColumn).toBe(23);
  const wordMinus = page.getByRole('button', { name: 'Word −' });
  const wordPlus = page.getByRole('button', { name: 'Word +' });
  const [minusWidth, plusWidth] = await Promise.all([
    wordMinus.evaluate((button) => button.getBoundingClientRect().width),
    wordPlus.evaluate((button) => button.getBoundingClientRect().width),
  ]);
  expect(minusWidth).toBeGreaterThanOrEqual(44);
  expect(plusWidth).toBeGreaterThanOrEqual(44);

  await wordMinus.tap();
  selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection?.startColumn).toBe(8);
  expect(selection?.endColumn).toBe(14);
  await page.getByRole('button', { name: 'Deselect' }).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
});

test('showRibbon supports explicit cursor-only movement in Before and After modes', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    window.demoEditor.setPosition({ lineNumber: 3, column: 9 });
    window.demoMobile.showRibbon('before');
  });
  await page.getByRole('button', { name: 'Character \u2190' }).tap();
  expect(await page.evaluate(() => window.demoEditor.getPosition())).toMatchObject({ lineNumber: 3, column: 8 });
  await page.evaluate(() => window.demoEditor.setPosition({ lineNumber: 3, column: 8 }));
  await page.getByRole('button', { name: 'Word \u2190' }).tap();
  expect(await page.evaluate(() => window.demoEditor.getPosition())).toMatchObject({ lineNumber: 3, column: 7 });
  await page.getByRole('button', { name: 'Line Start' }).tap();
  expect(await page.evaluate(() => window.demoEditor.getPosition()?.column)).toBe(1);
  await page.getByRole('tab', { name: 'After' }).tap();
  await page.getByRole('button', { name: 'Character \u2192' }).tap();
  expect(await page.evaluate(() => window.demoEditor.getPosition())).toMatchObject({ lineNumber: 3, column: 2 });
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
});

test('Indent uses Monaco Tab and Untab actions on a multiline selection', async ({ page }) => {
  await page.goto('/');
  const originalLines = await page.evaluate(() => [window.demoEditor.getModel()!.getLineContent(3), window.demoEditor.getModel()!.getLineContent(4)]);
  const indentText = await page.evaluate(() => window.demoEditor.getModel()!.getOptions().insertSpaces
    ? ' '.repeat(window.demoEditor.getModel()!.getOptions().indentSize) : '\t');
  await page.evaluate(() => window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 1, endLineNumber: 4, endColumn: 3 }));
  await page.getByRole('tab', { name: 'Indent' }).tap();
  await expect(page.getByRole('tab', { name: 'Indent' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Tab / Indent' })).toBeVisible();
  await page.getByRole('button', { name: 'Tab / Indent' }).tap();
  await expect.poll(() => page.evaluate(({ indent, originalLine4 }) => window.demoEditor.getModel()!.getLineContent(3) === indent + 'const greet: Greeting = (name) => {'
    && window.demoEditor.getModel()!.getLineContent(4) === indent + originalLine4, { indent: indentText, originalLine4: originalLines[1] })).toBe(true);
  await page.getByRole('button', { name: 'Untab / Outdent' }).tap();
  await expect.poll(() => page.evaluate(() => [window.demoEditor.getModel()!.getLineContent(3), window.demoEditor.getModel()!.getLineContent(4)]))
    .toEqual(originalLines);

  await page.evaluate(() => {
    const model = window.demoEditor.getModel()!;
    model.updateOptions({ insertSpaces: false, tabSize: 4, indentSize: 4 });
    window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 1, endLineNumber: 4, endColumn: 1 });
  });
  await page.getByRole('button', { name: 'Tab / Indent' }).tap();
  await expect.poll(() => page.evaluate(() => [
    window.demoEditor.getModel()!.getLineContent(3), window.demoEditor.getModel()!.getLineContent(4),
  ])).toEqual(['\tconst greet: Greeting = (name) => {', originalLines[1]]);
  await page.getByRole('button', { name: 'Untab / Outdent' }).tap();
  await expect.poll(() => page.evaluate(() => [window.demoEditor.getModel()!.getLineContent(3), window.demoEditor.getModel()!.getLineContent(4)]))
    .toEqual(originalLines);

  await page.evaluate(() => window.demoEditor.setPosition({ lineNumber: 3, column: 7 }));
  await page.getByRole('button', { name: 'Tab / Indent' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getModel()!.getLineContent(3)))
    .toBe('const \tgreet: Greeting = (name) => {');
});

test('Find keyboard shortcut and ribbon controls share Monaco search, Replace All, and undo', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.evaluate(() => window.demoEditor.focus());
  await page.keyboard.press('Control+f');
  const widget = page.locator('#editor .find-widget');
  await expect(widget).toBeVisible();
  await expect(widget.locator('input, textarea').first()).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Find' })).toHaveAttribute('aria-selected', 'true');
  await expect(widget.locator('input, textarea').first()).toHaveValue('greet');
  await page.getByRole('button', { name: 'Close Find' }).tap();
  await expect(widget).toHaveAttribute('aria-hidden', 'true');

  await page.getByRole('tab', { name: 'Find' }).tap();
  await page.getByRole('button', { name: 'Replace', exact: true }).tap();
  await expect(widget).toBeVisible();
  await expect(widget.locator('input, textarea').first()).toBeFocused();
  await expect(widget.locator('.matchesCount')).toContainText('of');
  await expect(widget.locator('input, textarea').first()).toHaveValue('greet');
  await expect(widget.getByRole('checkbox', { name: /Use Regular Expression/ })).toBeVisible();
  await expect(widget.getByRole('checkbox', { name: /Match Whole Word/ })).toBeVisible();
  await expect(widget.getByRole('checkbox', { name: /Match Case/ })).toBeVisible();
  await expect(widget.getByRole('checkbox', { name: /Find in Selection/ })).toBeVisible();
  await expect(widget.getByRole('button', { name: 'Previous Match' })).toBeVisible();
  await expect(widget.getByRole('button', { name: 'Next Match' })).toBeVisible();
  await expect(widget.locator('.matchesCount')).toContainText('of');
  await widget.getByRole('checkbox', { name: /Use Regular Expression/ }).tap();
  await expect(widget.getByRole('checkbox', { name: /Use Regular Expression/ })).toHaveAttribute('aria-checked', 'true');
  await widget.getByRole('checkbox', { name: /Use Regular Expression/ }).tap();
  await widget.locator('input, textarea').nth(1).fill('hello');
  await widget.getByRole('button', { name: /Replace All/ }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).not.toContain('greet');
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('greet');
  await page.keyboard.press('Control+f');
  await expect(widget).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(widget).toHaveAttribute('aria-hidden', 'true');
  await expect.poll(() => page.getByRole('tab', { name: 'Edit' }).getAttribute('aria-selected')).toBe('true');
});

test('read-only editors keep search while preventing ribbon edits and replacement', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    window.demoEditor.updateOptions({ readOnly: true });
    window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 });
    window.demoMobile.showRibbon('edit');
  });
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cut' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(page.getByRole('button', { name: 'Replace', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Find', exact: true }).tap();
  const widget = page.locator('#editor .find-widget');
  await expect(widget).toBeVisible();
  await expect(widget.locator('input, textarea').first()).toHaveValue('greet');
  expect(await page.evaluate(() => window.demoEditor.getValue())).toContain('greet');
});

test('ribbon selection commands select a word and all text without dismissing the ribbon', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    window.demoEditor.setPosition({ lineNumber: 3, column: 9 });
    window.demoMobile.showRibbon('edit');
  });
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await page.getByRole('button', { name: 'Select word' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getModel()!.getValueInRange(window.demoEditor.getSelection()!))).toBe('greet');
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('button', { name: 'Select all' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(false);
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
});

test('Rename Symbol is available only with a provider and uses Monaco rename UI', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const editor = window.demoEditor;
    window.demoMonaco.editor.setModelLanguage(editor.getModel()!, 'plaintext');
    editor.setPosition({ lineNumber: 3, column: 9 });
    window.demoMobile.refresh();
  });
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rename Symbol' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Less actions' }).tap();

  await page.evaluate(() => window.demoMonaco.languages.registerRenameProvider('plaintext', {
    provideRenameEdits(model, position, newName) {
      const word = model.getWordAtPosition(position);
      if (!word) return { edits: [] };
      const range = { startLineNumber: position.lineNumber, startColumn: word.startColumn,
        endLineNumber: position.lineNumber, endColumn: word.endColumn };
      return { edits: [{ resource: model.uri, textEdit: { range, text: newName }, versionId: model.getVersionId() }] };
    },
  }));
  await page.evaluate(() => window.demoMobile.refresh());
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rename Symbol' })).toBeVisible();
  await page.getByRole('button', { name: 'Rename Symbol' }).tap();
  const renameInput = page.locator('.rename-input');
  await expect(renameInput).toBeVisible();
  await expect(renameInput).toBeFocused();
  await renameInput.fill('hello');
  await renameInput.press('Enter');
  await expect.poll(() => page.evaluate(() => window.demoEditor.getModel()!.getLineContent(3))).toContain('hello');
});

test('editor context menu exposes mobile selection actions', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuAtCaret(page);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.locator('.context-view:visible')).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await page.getByRole('button', { name: 'Select line' }).tap();
  const selection = await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty());
  expect(selection).toBe(false);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Copy' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('const greet: Greeting = (name) => {');
  expect(await page.evaluate(() => window.demoEditor.hasTextFocus())).toBe(true);
});

test('demo TypeScript suggestions provide console methods for Trigger Suggest', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const editor = window.demoEditor;
    editor.setValue('console.');
    editor.setPosition({ lineNumber: 1, column: 9 });
    editor.focus();
  });
  await expect.poll(() => page.evaluate(() => window.demoEditor.getAction('editor.action.triggerSuggest')?.isSupported()),
    { timeout: 15_000 }).toBe(true);

  await page.evaluate(() => {
    const editor = window.demoEditor;
    const position = { lineNumber: 1, column: 9 };
    const visible = editor.getScrolledVisiblePosition(position);
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!visible || !node || !surface) throw new Error('Could not locate the console completion position.');
    const bounds = node.getBoundingClientRect();
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true,
      clientX: bounds.left + visible.left, clientY: bounds.top + visible.top + visible.height / 2 }));
  });
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  expect(await findMenuActionAcrossPages(page, 'Trigger Suggest')).toBe(true);
  await page.getByRole('button', { name: 'Trigger Suggest' }).tap();
  const suggestions = page.locator('.suggest-widget');
  await expect(suggestions).toBeVisible();
  await expect(suggestions).toContainText('log', { timeout: 15_000 });
  await expect(suggestions).toContainText('error');

  await page.evaluate(() => {
    const editor = window.demoEditor;
    editor.setValue('console.w');
    editor.setPosition({ lineNumber: 1, column: 10 });
    editor.getAction('editor.action.triggerSuggest')?.run();
  });
  await expect(suggestions).toContainText('warn', { timeout: 15_000 });
});

test('select word and select all keep the menu open for copying the new selection', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await openMenuWithLongPressWithoutSelection(page);
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await page.getByRole('button', { name: 'Select word' }).tap();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await page.getByRole('button', { name: 'Copy' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('greet');

  await page.evaluate(() => {
    const editor = window.demoEditor;
    editor.setPosition({ lineNumber: 3, column: 9 });
    const visible = editor.getScrolledVisiblePosition({ lineNumber: 3, column: 9 });
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const surface = document.querySelector<HTMLElement>('#editor .view-lines')!;
    const bounds = node.getBoundingClientRect();
    if (!visible) throw new Error('Could not locate the Select all menu target.');
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true,
      clientX: bounds.left + visible.left + 2, clientY: bounds.top + visible.top + visible.height / 2 }));
  });
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await page.getByRole('button', { name: 'Select all' }).tap();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await page.getByRole('button', { name: 'Copy' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toContain('console.log(greet("Monaco Mobile"))');
});

test('menu actions follow read-only state and include Delete for editable selections', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await page.evaluate(() => { window.demoEditor.updateOptions({ readOnly: true }); window.demoMobile.refresh(); });
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cut' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Paste' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Delete' })).toHaveCount(0);

  await page.evaluate(() => { window.demoEditor.updateOptions({ readOnly: false }); window.demoMobile.refresh(); });
  await expect(page.getByRole('button', { name: 'Cut' })).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible();
  await page.getByRole('button', { name: 'Delete' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).not.toContain('greet:');
});

test('cut and paste apply the current selection through the configured clipboard', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('button', { name: 'Cut' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('greet');
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).not.toContain('greet:');

  await page.goto('/');
  await page.evaluate(() => window.demoClipboard = 'hello');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('button', { name: 'More actions' }).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await page.getByRole('button', { name: 'Paste' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('const hello:');
});

test('clipboard actions stay hidden when the host has no clipboard adapter', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.evaluate(() => window.demoMobileWithoutClipboard());
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cut' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Paste' })).toHaveCount(0);
});

test('ordinary tap outside the selection deselects while keeping the ribbon available', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.evaluate(() => {
    const editor = window.demoEditor;
    const position = { lineNumber: 3, column: 31 };
    const visible = editor.getScrolledVisiblePosition(position);
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    const bounds = document.querySelector<HTMLElement>('#editor .monaco-editor')?.getBoundingClientRect();
    if (!visible || !surface || !bounds) throw new Error('Could not locate the deselection tap target.');
    const target = document.elementFromPoint(bounds.left + visible.left, bounds.top + visible.top + visible.height / 2) as Element;
    const touch = { identifier: 1, target, clientX: bounds.left + visible.left, clientY: bounds.top + visible.top + visible.height / 2 } as Touch;
    const start = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperties(start, { touches: { value: [touch] }, targetTouches: { value: [touch] }, changedTouches: { value: [touch] } });
    target.dispatchEvent(start);
    const end = new Event('touchend', { bubbles: true }) as TouchEvent;
    Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [touch] } });
    target.dispatchEvent(end);
  });
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
});

test('a double tap still selects the same word after the editor moves when the keyboard opens', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel()!;
    model.setValue(`${model.getValue()}\nconsole.`);
    editor.setPosition({ lineNumber: model.getLineCount(), column: 9 });
    editor.focus();
  });
  await expect.poll(() => page.evaluate(() => window.demoEditor.getAction('editor.action.triggerSuggest')?.isSupported()),
    { timeout: 15_000 }).toBe(true);
  await page.evaluate(() => window.demoEditor.getAction('editor.action.triggerSuggest')?.run());
  const suggestions = page.locator('.suggest-widget');
  await expect(suggestions).toContainText('log', { timeout: 15_000 });
  await page.keyboard.press('Escape');
  await expect(suggestions).not.toBeVisible();
  await page.evaluate(() => {
    const node = document.querySelector<HTMLElement>('#editor');
    const input = document.querySelector<HTMLTextAreaElement>('#editor textarea.inputarea');
    if (!node || !input) throw new Error('Could not locate Monaco to simulate keyboard focus movement.');
    input.blur();
    input.addEventListener('focus', () => { node.style.transform = 'translateY(72px)'; }, { once: true });
  });

  const tapWord = async () => page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel();
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!model || !node || !surface) throw new Error('Could not locate Monaco for the tap test.');
    const offset = model.getValue().indexOf('greet');
    const position = model.getPositionAt(offset + 2);
    const visible = editor.getScrolledVisiblePosition(position);
    if (!visible) throw new Error('The sample word is not visible.');
    const bounds = node.getBoundingClientRect();
    const touch = { clientX: bounds.left + visible.left, clientY: bounds.top + visible.top + visible.height / 2 } as Touch;
    const start = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperty(start, 'touches', { value: [touch] });
    surface.dispatchEvent(start);
    const end = new Event('touchend', { bubbles: true }) as TouchEvent;
    Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [touch] } });
    surface.dispatchEvent(end);
  });

  await tapWord();
  await tapWord();

  await expect.poll(() => page.evaluate(() => {
    const selection = window.demoEditor.getSelection();
    return selection && window.demoEditor.getModel()?.getValueInRange(selection);
  })).toBe('greet');
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  const placement = await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel();
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    const startHandle = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-start"]');
    const endHandle = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-end"]');
    const menu = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]');
    const selection = editor.getSelection();
    if (!model || !node || !startHandle || !endHandle || !menu || !selection) throw new Error('Selection controls were not rendered.');
    const bounds = node.getBoundingClientRect();
    const start = editor.getScrolledVisiblePosition({ lineNumber: selection.startLineNumber, column: selection.startColumn });
    const end = editor.getScrolledVisiblePosition({ lineNumber: selection.endLineNumber, column: selection.endColumn });
    if (!start || !end) throw new Error('Could not locate selected text.');
    return {
      startHandleX: startHandle.getBoundingClientRect().left + 22,
      endHandleX: endHandle.getBoundingClientRect().left + 22,
      startHandleY: startHandle.getBoundingClientRect().top + 22,
      endHandleY: endHandle.getBoundingClientRect().top + 22,
      expectedStartX: bounds.left + start.left,
      expectedEndX: bounds.left + end.left,
      expectedHandleY: bounds.top + start.top + start.height + 17,
      menu: menu.getBoundingClientRect().toJSON(),
      wordTop: bounds.top + start.top,
      wordBottom: bounds.top + start.top + start.height,
    };
  });
  expect(Math.abs(placement.startHandleX - placement.expectedStartX)).toBeLessThan(3);
  expect(Math.abs(placement.endHandleX - placement.expectedEndX)).toBeLessThan(3);
  expect(Math.abs(placement.startHandleY - placement.expectedHandleY)).toBeLessThan(4);
  expect(Math.abs(placement.endHandleY - placement.expectedHandleY)).toBeLessThan(4);
  expect(placement.wordTop - placement.menu.bottom).toBeGreaterThanOrEqual(16);
});

test('configured mobile actions update dynamically and Monaco actions honor preconditions', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  expect(await findMenuActionAcrossPages(page, 'Reset Suggest Widget Size')).toBe(false);
  await expect(page.getByRole('button', { name: 'Host Monaco action' })).toHaveCount(0);
  const supportedMonacoAction = await page.evaluate(() => window.demoEditor.getSupportedActions()
    .find((action) => action.isSupported())?.label);
  expect(supportedMonacoAction).toBeTruthy();
  expect(await findMenuActionAcrossPages(page, supportedMonacoAction!)).toBe(true);

  await page.evaluate(() => window.demoWrapSelectionEnabled = true);
  await page.evaluate(() => window.demoMobile.refresh());

  expect(await findMenuActionAcrossPages(page, 'Wrap selection')).toBe(true);
  await page.getByRole('button', { name: 'Wrap selection' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue().includes('(greet)'))).toBe(true);
  expect(await page.evaluate(() => window.demoWrapSelectionRuns)).toBe(1);
});

test('clipboard action uses the configured adapter and selected text', async ({ page }) => {
  await page.goto('/');
  const selectedWordPoint = await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel()!;
    const value = model.getValue();
    const startOffset = value.indexOf('greet');
    const start = model.getPositionAt(startOffset);
    const end = model.getPositionAt(startOffset + 'greet'.length);
    editor.setSelection({ startLineNumber: start.lineNumber, startColumn: start.column,
      endLineNumber: end.lineNumber, endColumn: end.column });
    const position = editor.getScrolledVisiblePosition(start)!;
    const bounds = document.querySelector<HTMLElement>('#editor .monaco-editor')!.getBoundingClientRect();
    return { x: bounds.left + position.left + 2, y: bounds.top + position.top + position.height / 2 };
  });
  await page.evaluate(({ x, y }) => {
    const surface = document.querySelector<HTMLElement>('#editor .view-lines')!;
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: x, clientY: y }));
  }, selectedWordPoint);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('button', { name: 'Copy' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('greet');
});

test('selection handles stay aligned after page scroll and a late editor layout shift', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  const point = await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel();
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    if (!model || !node) throw new Error('Could not find the Monaco demo editor.');
    const startOffset = model.getValue().indexOf('greet');
    const startPosition = model.getPositionAt(startOffset);
    const endPosition = model.getPositionAt(startOffset + 'greet'.length);
    editor.setSelection({ startLineNumber: startPosition.lineNumber, startColumn: startPosition.column,
      endLineNumber: endPosition.lineNumber, endColumn: endPosition.column });
    const start = editor.getScrolledVisiblePosition(startPosition);
    const end = editor.getScrolledVisiblePosition(endPosition);
    if (!start || !end) throw new Error('The sample word is not visible in the Monaco demo.');
    const bounds = node.getBoundingClientRect();
    return { x: bounds.left + (start.left + end.left) / 2, y: bounds.top + start.top + start.height / 2 };
  });

  await page.evaluate(({ x, y }) => {
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!surface) throw new Error('Could not find the Monaco text surface.');
    const touch = { clientX: x, clientY: y } as Touch;
    const start = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperty(start, 'touches', { value: [touch] });
    surface.dispatchEvent(start);
  }, point);
  await page.clock.runFor(800);
  await page.evaluate(({ x, y }) => {
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!surface) throw new Error('Could not find the Monaco text surface.');
    const touch = { clientX: x, clientY: y } as Touch;
    const end = new Event('touchend', { bubbles: true }) as TouchEvent;
    Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [touch] } });
    surface.dispatchEvent(end);
  }, point);
  const startHandle = page.locator('[data-testid="touch-selection-handle-start"]');
  const endHandle = page.locator('[data-testid="touch-selection-handle-end"]');
  await expect(startHandle).toBeVisible();
  await expect(endHandle).toBeVisible();

  await page.evaluate(() => window.scrollBy(0, 180));
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await page.evaluate(() => {
    const headingText = document.querySelector('header h1')?.firstChild;
    if (!headingText || headingText.nodeType !== Node.TEXT_NODE) throw new Error('Could not find selectable text outside Monaco.');
    const range = document.createRange();
    range.setStart(headingText, 0);
    range.setEnd(headingText, Math.min(5, headingText.textContent?.length ?? 0));
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
  });
  await page.evaluate(() => {
    // Model scroll arriving just before the viewport's final layout shift.
    window.dispatchEvent(new Event('scroll'));
    const editor = document.querySelector<HTMLElement>('#editor');
    if (!editor) throw new Error('Could not find the Monaco demo editor.');
    editor.style.transform = 'translateY(24px)';
  });

  const wordBounds = await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel();
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    if (!model || !node) throw new Error('Could not find the Monaco demo editor.');
    const startOffset = model.getValue().indexOf('greet');
    const startPosition = model.getPositionAt(startOffset);
    const endPosition = model.getPositionAt(startOffset + 'greet'.length);
    const start = editor.getScrolledVisiblePosition(startPosition);
    const end = editor.getScrolledVisiblePosition(endPosition);
    if (!start || !end) throw new Error('The selected sample word is not visible.');
    const bounds = node.getBoundingClientRect();
    return { left: bounds.left + start.left, right: bounds.left + end.left,
      bottom: bounds.top + end.top + end.height };
  });
  const [startBounds, endBounds] = await Promise.all([startHandle.boundingBox(), endHandle.boundingBox()]);
  if (!startBounds || !endBounds) throw new Error('Selection handles did not have screen positions.');
  expect(Math.abs(startBounds.x + startBounds.width / 2 - wordBounds.left)).toBeLessThan(8);
  expect(Math.abs(endBounds.x + endBounds.width / 2 - wordBounds.right)).toBeLessThan(8);
  expect(Math.abs(startBounds.y + startBounds.height / 2 - (wordBounds.bottom + 17))).toBeLessThan(4);
  expect(Math.abs(endBounds.y + endBounds.height / 2 - (wordBounds.bottom + 17))).toBeLessThan(4);
});

test('desktop pointer mode shows the TypeScript sample without touch controls', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: false });
  const desktop = await context.newPage();
  await desktop.goto(demoUrl);
  await expect(desktop.locator('.monaco-editor')).toBeVisible();
  await expect.poll(() => desktop.evaluate(() => window.demoEditor.getModel()?.getLanguageId())).toBe('typescript');
  const bounds = await desktop.locator('#editor .view-lines').boundingBox();
  if (!bounds) throw new Error('Editor surface is not visible');
  await desktop.mouse.click(bounds.x + 20, bounds.y + 20, { button: 'right' });
  await expect(desktop.locator('.context-view:visible')).toBeVisible();
  await expect(desktop.locator('[data-testid="touch-editing-ribbon"]')).toHaveCount(0);
  await expect(desktop.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  await context.close();
});
