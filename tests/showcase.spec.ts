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

test('touch devices keep one mobile editor and hide desktop comparison controls', async ({ page }) => {
  await page.goto(demoUrl);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.locator('.view-switch')).toBeHidden();
  await expect(page.locator('.phone-qr')).toBeHidden();
  expect(await page.evaluate(() => ({ editors: window.demoEditorCreationCount, attachments: window.demoAttachmentCount,
    plainEditors: window.demoPlainEditorCreationCount }))).toEqual({ editors: 1, attachments: 1, plainEditors: 0 });
  await page.setViewportSize({ width: 900, height: 900 });
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  expect(await page.evaluate(() => window.demoEditorCreationCount)).toBe(1);
});

test('desktop rotates one mobile editor and keeps Plain Monaco independently unwrapped', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, hasTouch: false });
  const desktop = await context.newPage();
  await desktop.goto(demoUrl);
  await expect(desktop.getByRole('button', { name: 'Portrait' })).toBeVisible();
  await expect(desktop.locator('[data-view="landscape"]')).toBeVisible();
  const identity = await desktop.evaluate(() => ({ editorId: window.demoMobileEditor.getId(), model: window.demoMobileEditor.getModel()?.uri.toString(),
    count: window.demoEditorCreationCount, attachments: window.demoAttachmentCount }));
  for (let index = 0; index < 5; index++) {
    await desktop.locator('#rotate-preview').click();
    expect(await desktop.locator('.editor-frame').getAttribute('data-orientation')).toBe(index % 2 === 0 ? 'landscape' : 'portrait');
  }
  expect(await desktop.evaluate(() => ({ editorId: window.demoMobileEditor.getId(), model: window.demoMobileEditor.getModel()?.uri.toString(),
    count: window.demoEditorCreationCount, attachments: window.demoAttachmentCount }))).toEqual(identity);
  await desktop.getByRole('button', { name: 'Plain Monaco' }).click();
  await expect(desktop.locator('[data-testid="touch-editing-ribbon"]')).toHaveCount(0);
  expect(await desktop.evaluate(() => ({ creations: window.demoEditorCreationCount, plain: window.demoPlainEditorCreationCount,
    attachmentCount: window.demoAttachmentCount, shared: window.demoEditor.getModel() === window.demoMobileEditor.getModel() })))
    .toEqual({ creations: 1, plain: 1, attachmentCount: 1, shared: true });
  await desktop.locator('[data-view="portrait"]').click();
  await expect(desktop.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  expect(await desktop.evaluate(() => ({ creations: window.demoEditorCreationCount, plain: window.demoPlainEditorCreationCount,
    attachmentCount: window.demoAttachmentCount }))).toEqual({ creations: 1, plain: 1, attachmentCount: 2 });
  await context.close();
});
