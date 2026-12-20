import { expect, test } from '@playwright/test';

test('packed consumer imports public entry and stylesheet, edits, searches, runs host actions, and reattaches', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/');
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await expect(page.locator('#editor .view-line').first()).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.consumer.editor.getValue())).toContain('greeting');
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  expect(await page.locator('[data-testid="touch-editing-ribbon"]').evaluate((node) => getComputedStyle(node).position)).toBe('absolute');

  const word = () => page.evaluate(() => {
    const line = [...document.querySelectorAll<HTMLElement>('#editor .view-line')]
      .find((candidate) => candidate.textContent?.includes('greeting'));
    if (!line) throw new Error('Expected rendered consumer text.');
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode as Text;
      const index = text.data.indexOf('greeting');
      if (index >= 0) {
        const range = document.createRange(); range.setStart(text, index); range.setEnd(text, index + 8);
        const bounds = range.getBoundingClientRect();
        return { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2 };
      }
    }
    throw new Error('Could not measure the consumer selection target.');
  });
  let selected = false;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const firstTap = await word();
    await page.touchscreen.tap(firstTap.x, firstTap.y);
    await page.waitForTimeout(300);
    const secondTap = await word();
    await page.touchscreen.tap(secondTap.x, secondTap.y);
    try {
      await expect.poll(() => page.evaluate(() => {
        const selection = window.consumer.editor.getSelection();
        return selection ? window.consumer.editor.getModel()?.getValueInRange(selection) : '';
      }), { timeout: 1500 }).toBe('greeting');
      selected = true;
      break;
    } catch (error) {
      if (attempt === 2) throw error;
    }
  }
  expect(selected).toBe(true);

  await page.getByRole('tab', { name: 'Find' }).tap();
  const find = page.getByRole('textbox', { name: 'Find' });
  await find.fill('console');
  await expect(page.getByTestId('find-status')).toContainText('of');
  await page.getByRole('tab', { name: 'Tools' }).tap();
  await page.evaluate(() => window.consumer.refresh());
  await expect(page.getByRole('button', { name: 'Host action' })).toBeVisible();
  await page.getByRole('button', { name: 'Host action' }).tap();
  expect(await page.evaluate(() => window.consumer.hostActionCount)).toBe(1);

  await page.evaluate(() => window.consumer.dispose());
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toHaveCount(0);
  await page.evaluate(() => window.consumer.reattach());
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  expect(pageErrors).toEqual([]);
});
