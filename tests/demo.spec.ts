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
    await previous.click();
  }
  for (let pageNumber = 0; pageNumber < 100; pageNumber++) {
    const action = page.getByRole('menuitem', { name: label, exact: true });
    if (await action.count()) return true;
    const more = page.getByRole('button', { name: 'More actions' });
    if (!(await more.count())) return false;
    await more.click();
  }
  throw new Error(`Could not find menu action ${label} within 100 pages.`);
}

test('demo boots with Monaco and disposes its mobile controls', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await page.evaluate(() => {
    const surface = document.querySelector<HTMLElement>('#editor .view-lines')!;
    const bounds = surface.getBoundingClientRect();
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: bounds.left + 12, clientY: bounds.top + 12 }));
  });
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await expect(page.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
  await page.evaluate(() => window.demoEditor.dispose());
  await expect(page.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a normal long-press without a selection omits copy and cut', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await openMenuWithLongPressWithoutSelection(page);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Select word' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Select line' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Cut' })).toHaveCount(0);
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
  const caret = await page.evaluate(() => window.demoEditor.getPosition());
  expect(caret?.lineNumber).toBe(3);
  expect(caret?.column).toBeGreaterThanOrEqual(8);
  expect(caret?.column).toBeLessThan(12);
});

test('an existing single-line selection puts copy first and omits select word', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  const firstAction = page.getByRole('menuitem').first();
  await expect(firstAction).toHaveAccessibleName('Copy');
  await expect(page.getByRole('menuitem', { name: 'Cut' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Select word' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Select line' })).toBeVisible();
});

test('a multi-line selection omits select line', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 9, 4, 17);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await expect(page.getByRole('menuitem').first()).toHaveAccessibleName('Copy');
  await expect(page.getByRole('menuitem', { name: 'Select word' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Select line' })).toHaveCount(0);
  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Select all' })).toBeVisible();
});

test('clipboard action icons use one monochrome vector style on mobile', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  for (const label of ['Copy', 'Cut', 'Paste', 'Delete']) {
    expect(await findMenuActionAcrossPages(page, label), `Could not find ${label}; current menu: ${await page.getByRole('menuitem').allTextContents()}`).toBe(true);
    const item = page.getByRole('menuitem', { name: label, exact: true });
    await expect(item.locator('svg.touch-selection-menu-icon')).toHaveCount(1);
    const style = await item.locator('svg').evaluate((svg) => ({
      size: svg.getBoundingClientRect().width,
      stroke: getComputedStyle(svg).stroke,
      width: getComputedStyle(svg).strokeWidth,
    }));
    expect(style.size).toBe(20);
    expect(style.stroke).not.toBe('none');
    expect(style.width).toBe('1.8px');
  }
});

test('Replace keeps the selected word handles and closes the floating menu', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  expect(await findMenuActionAcrossPages(page, 'Replace'), `Current menu: ${await page.getByRole('menuitem').allTextContents()}`).toBe(true);
  await page.getByRole('menuitem', { name: 'Replace', exact: true }).click();
  const widget = page.locator('#editor .find-widget');
  await expect(widget).toBeVisible();
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeHidden();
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

test('editor context menu exposes mobile selection actions', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => {
    const surface = document.querySelector<HTMLElement>('#editor .view-lines')!;
    const bounds = surface.getBoundingClientRect();
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: bounds.left + 12, clientY: bounds.top + 12 }));
  });
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Select line' }).click();
  const selection = await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty());
  expect(selection).toBe(false);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toHaveCount(1);
  await page.getByRole('menuitem', { name: 'Copy' }).click();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toContain('type Greeting');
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
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  expect(await findMenuActionAcrossPages(page, 'Trigger Suggest')).toBe(true);
  await page.getByRole('menuitem', { name: 'Trigger Suggest' }).click();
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
  await page.getByRole('menuitem', { name: 'Select word' }).click();
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Copy' }).click();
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
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Select all' }).click();
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Copy' }).click();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toContain('console.log(greet("Monaco Mobile"))');
});

test('menu actions follow read-only state and include Delete for editable selections', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  await page.evaluate(() => { window.demoEditor.updateOptions({ readOnly: true }); window.demoMobile.refresh(); });
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Cut' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Paste' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toHaveCount(0);

  await page.evaluate(() => { window.demoEditor.updateOptions({ readOnly: false }); window.demoMobile.refresh(); });
  await expect(page.getByRole('menuitem', { name: 'Cut' })).toBeVisible();
  await page.getByRole('button', { name: 'More actions' }).click();
  await expect(page.getByRole('menuitem', { name: 'Delete' })).toBeVisible();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).not.toContain('greet:');
});

test('cut and paste apply the current selection through the configured clipboard', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('menuitem', { name: 'Cut' }).click();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('greet');
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).not.toContain('greet:');

  await page.goto('/');
  await page.evaluate(() => window.demoClipboard = 'hello');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Paste' }).click();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('const hello:');
});

test('clipboard actions stay hidden when the host has no clipboard adapter', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await page.evaluate(() => window.demoMobileWithoutClipboard());
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.getByRole('menuitem', { name: 'Copy' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Cut' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Paste' })).toHaveCount(0);
});

test('ordinary tap outside the selection still deselects and closes the menu', async ({ page }) => {
  await page.goto('/');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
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
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toHaveCount(0);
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
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  const placement = await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel();
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    const startHandle = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-start"]');
    const endHandle = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-end"]');
    const menu = document.querySelector<HTMLElement>('[data-testid="touch-selection-menu"]');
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
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  expect(await findMenuActionAcrossPages(page, 'Reset Suggest Widget Size')).toBe(false);
  await expect(page.getByRole('menuitem', { name: 'Host Monaco action' })).toHaveCount(0);
  const supportedMonacoAction = await page.evaluate(() => window.demoEditor.getSupportedActions()
    .find((action) => action.isSupported())?.label);
  expect(supportedMonacoAction).toBeTruthy();
  expect(await findMenuActionAcrossPages(page, supportedMonacoAction!)).toBe(true);

  await page.evaluate(() => window.demoWrapSelectionEnabled = true);
  await page.evaluate(() => window.demoMobile.refresh());

  expect(await findMenuActionAcrossPages(page, 'Wrap selection')).toBe(true);
  await page.getByRole('menuitem', { name: 'Wrap selection' }).click();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue().includes('(greet)'))).toBe(true);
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
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toBeVisible();
  await page.getByRole('menuitem', { name: 'Copy' }).click();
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
  await expect(desktop.locator('[data-testid="touch-selection-menu"]')).toHaveCount(0);
  await expect(desktop.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  await context.close();
});
