import { expect, test } from '@playwright/test';

const demoUrl = process.env.MONACO_MOBILE_DEMO_URL ?? 'http://127.0.0.1:4179/';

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
  await expect(page.locator('[data-testid="touch-selection-handle-start"]')).toBeVisible();
  await page.evaluate(() => window.demoEditor.dispose());
  await expect(page.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toHaveCount(0);
  expect(errors).toEqual([]);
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
  await page.getByRole('button', { name: 'More actions' }).click();
  await page.getByRole('menuitem', { name: 'Copy' }).click();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('greet');
});

test('selection handles stay aligned after page scroll and a late editor layout shift', async ({ page }) => {
  await page.goto('/');
  const point = await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel();
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    if (!model || !node) throw new Error('Could not find the Monaco demo editor.');
    const startOffset = model.getValue().indexOf('greet');
    const startPosition = model.getPositionAt(startOffset);
    const endPosition = model.getPositionAt(startOffset + 'greet'.length);
    const start = editor.getScrolledVisiblePosition(startPosition);
    const end = editor.getScrolledVisiblePosition(endPosition);
    if (!start || !end) throw new Error('The sample word is not visible in the Monaco demo.');
    const bounds = node.getBoundingClientRect();
    return { x: bounds.left + (start.left + end.left) / 2, y: bounds.top + start.top + start.height / 2 };
  });

  await page.evaluate(({ x, y }) => {
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!surface) throw new Error('Could not find the Monaco text surface.');
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: x, clientY: y }));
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
