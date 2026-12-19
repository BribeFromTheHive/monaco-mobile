import { expect, test } from '@playwright/test';

const demoUrl = process.env.MONACO_MOBILE_DEMO_URL ?? 'http://127.0.0.1:4179/';

test('showcase tabs load their editor examples and both themes are available', async ({ page }) => {
  await page.goto(demoUrl);
  await expect(page.getByRole('heading', { name: /Edit Monaco code on your phone/i })).toBeVisible();
  const editorCard = page.locator('[data-editor-card]');
  await expect(editorCard).toBeVisible();
  await expect(page.locator('#editor .monaco-editor')).toBeVisible();

  await page.evaluate(() => window.demoMobile.showRibbon('find'));
  await expect(page.locator('[data-testid="find-input"]')).toHaveValue('');
  await expect(page.locator('[data-testid="find-replace-row"]')).toBeHidden();
  await expect(page.locator('[data-testid="find-previous"]')).toBeHidden();
  await expect(page.locator('[data-testid="find-next"]')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);

  await page.getByRole('tab', { name: 'Text gestures' }).click();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('formatPlayerName');
  await expect(page.locator('[data-testid="touch-editing-ribbon"]').getByRole('tab', { name: 'Select' }))
    .toHaveAttribute('aria-selected', 'true');
  const selectionShot = page.locator('[data-panel="selection"] .feature-shot img');
  await selectionShot.scrollIntoViewIfNeeded();
  await expect.poll(() => selectionShot.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0);
  const lightSelectionSrc = await selectionShot.getAttribute('src');

  await page.getByRole('tab', { name: 'Commands' }).click();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('renderCard');
  await expect(page.locator('[data-testid="touch-editing-ribbon"]').getByRole('tab', { name: 'Blocks' }))
    .toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('[data-testid="find-panel"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="find-replace-row"]')).toHaveCount(0);

  await page.getByRole('tab', { name: 'App setup' }).click();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('attachMonacoMobile');
  const initialTheme = await page.locator('html').getAttribute('data-theme');
  await page.locator('#theme-toggle').click();
  const nextTheme = initialTheme === 'dark' ? 'light' : 'dark';
  await expect(page.locator('html')).toHaveAttribute('data-theme', nextTheme);
  await expect(selectionShot).toHaveAttribute('src', nextTheme === 'dark'
    ? './screenshots/dark/touch-selection.png' : './screenshots/touch-selection.png');
  await expect(page.locator('.monaco-mobile-ribbon')).toHaveClass(new RegExp(`monaco-mobile-${nextTheme}`));
  await page.locator('#theme-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', initialTheme!);
  await expect(selectionShot).toHaveAttribute('src', lightSelectionSrc!);
  await expect(editorCard).toBeVisible();
});

test('Monaco mode switch detaches and restores controls without replacing the document', async ({ page }) => {
  await page.goto(demoUrl);
  const editorIdentity = await page.evaluate(() => window.demoEditor);
  const toggle = page.getByRole('checkbox', { name: 'Monaco / Monaco Mobile' });
  for (let index = 0; index < 5; index++) {
    await toggle.tap();
    if (index % 2 === 0) await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toHaveCount(0);
    else await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
    expect(await page.evaluate(() => window.demoEditor)).toBe(editorIdentity);
    await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('greet');
  }
});
