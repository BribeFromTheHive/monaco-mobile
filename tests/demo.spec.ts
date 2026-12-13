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
