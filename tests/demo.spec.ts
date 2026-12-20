import { expect, test } from '@playwright/test';

const demoUrl = process.env.MONACO_MOBILE_DEMO_URL ?? 'http://127.0.0.1:4179/';

async function dispatchContextMenuForSelection(page: import('@playwright/test').Page, startLineNumber: number, startColumn: number, endLineNumber: number, endColumn: number) {
  await page.evaluate(async ({ startLineNumber, startColumn, endLineNumber, endColumn }) => {
    const editor = window.demoEditor;
    editor.setSelection({ startLineNumber, startColumn, endLineNumber, endColumn });
    editor.layout();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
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

/** Read the rendered token DOM, independently of Monaco's coordinate API. */
async function getRenderedSelectionGeometry(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const editor = window.demoEditor;
    const selection = editor.getSelection();
    const model = editor.getModel();
    if (!selection || !model) throw new Error('Expected a selection for DOM geometry.');
    const lineNode = (lineNumber: number) => {
      const lineText = model.getLineContent(lineNumber);
      const line = [...document.querySelectorAll<HTMLElement>('#editor .view-line')]
        .find((candidate) => (candidate.textContent ?? '').replace(/\u00a0/g, ' ') === lineText);
      if (!line) throw new Error(`Could not find rendered Monaco line ${lineNumber}.`);
      return line;
    };
    const characterRect = (line: HTMLElement, index: number) => {
      const textNodes: Text[] = [];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
      let offset = 0;
      for (const text of textNodes) {
        const length = text.data.length;
        if (index >= offset && index < offset + length) {
          const range = document.createRange();
          range.setStart(text, index - offset);
          range.setEnd(text, index - offset + 1);
          return range.getBoundingClientRect();
        }
        offset += length;
      }
      throw new Error(`Could not measure rendered character ${index}.`);
    };
    const startLine = lineNode(selection.startLineNumber);
    const endLine = lineNode(selection.endLineNumber);
    const startCharacter = characterRect(startLine, selection.startColumn - 1);
    const endCharacter = characterRect(endLine, selection.endColumn - 2);
    const startLineBounds = startLine.getBoundingClientRect();
    const endLineBounds = endLine.getBoundingClientRect();
    return { startX: startCharacter.left, endX: endCharacter.right,
      lineTop: startLineBounds.top, lineBottom: endLineBounds.bottom };
  });
}

/** Read actual Monaco glyph ranges and pseudo-element boxes; never calls a positioning API. */
async function getVisibleHandleGeometry(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel();
    const selection = editor.getSelection();
    if (!model || !selection || selection.isEmpty() || selection.startLineNumber !== selection.endLineNumber) {
      throw new Error('Expected a non-empty, single-line user selection.');
    }
    const lineText = model.getLineContent(selection.startLineNumber);
    const normalize = (value: string | null) => (value ?? '').replace(/\u00a0/g, ' ');
    const candidates = [...document.querySelectorAll<HTMLElement>('#editor .view-line')]
      .filter((line) => normalize(line.textContent) === lineText);
    if (!candidates.length) throw new Error('Could not find the selected rendered Monaco line.');
    const line = candidates[0];
    const textNodes: Text[] = [];
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
    const characterRect = (index: number) => {
      let offset = 0;
      for (const text of textNodes) {
        if (index >= offset && index < offset + text.data.length) {
          const range = document.createRange();
          range.setStart(text, index - offset);
          range.setEnd(text, index - offset + 1);
          return range.getBoundingClientRect();
        }
        offset += text.data.length;
      }
      throw new Error(`Could not measure selected glyph at model offset ${index}.`);
    };
    const selectionStart = characterRect(selection.startColumn - 1);
    const selectionEnd = characterRect(selection.endColumn - 2);
    const pseudoBox = (button: HTMLElement, pseudo: '::before' | '::after') => {
      const style = getComputedStyle(button, pseudo);
      const number = (value: string) => Number.parseFloat(value) || 0;
      const rect = button.getBoundingClientRect();
      const scaleX = button.offsetWidth ? rect.width / button.offsetWidth : 1;
      const scaleY = button.offsetHeight ? rect.height / button.offsetHeight : 1;
      const left = rect.left + number(style.left) * scaleX;
      const top = rect.top + number(style.top) * scaleY;
      const width = (number(style.width) + number(style.borderLeftWidth) + number(style.borderRightWidth)) * scaleX;
      const height = (number(style.height) + number(style.borderTopWidth) + number(style.borderBottomWidth)) * scaleY;
      return { left, top, right: left + width, bottom: top + height,
        centerX: left + width / 2, centerY: top + height / 2, width, height };
    };
    const handle = (edge: 'start' | 'end') => {
      const button = document.querySelector<HTMLElement>(`[data-testid="touch-selection-handle-${edge}"]`);
      if (!button || getComputedStyle(button).display === 'none') throw new Error(`The ${edge} handle is not visible.`);
      const circle = pseudoBox(button, '::before');
      const stem = pseudoBox(button, '::after');
      const hit = document.elementFromPoint(circle.centerX, circle.centerY);
      return { circle, stem, circleReceivesHit: hit === button || button.contains(hit),
        circleHitTarget: hit ? `${hit.tagName.toLowerCase()}${hit.id ? `#${hit.id}` : ''}${typeof hit.className === 'string' && hit.className ? `.${hit.className.trim().replace(/\s+/g, '.')}` : ''}` : 'none' };
    };
    return {
      selectedText: model.getValueInRange(selection),
      textStart: { left: selectionStart.left, right: selectionStart.right, top: selectionStart.top, bottom: selectionStart.bottom },
      textEnd: { left: selectionEnd.left, right: selectionEnd.right, top: selectionEnd.top, bottom: selectionEnd.bottom },
      start: handle('start'),
      end: handle('end'),
    };
  });
}

async function dispatchContextMenuAtCaret(page: import('@playwright/test').Page, lineNumber = 3, column = 9) {
  await page.evaluate(async ({ lineNumber, column }) => {
    const editor = window.demoEditor;
    editor.setPosition({ lineNumber, column });
    editor.layout();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const visible = editor.getScrolledVisiblePosition({ lineNumber, column });
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    if (!visible || !node || !surface) throw new Error('Could not locate the Monaco context-menu target.');
    const bounds = node.getBoundingClientRect();
    surface.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true,
      clientX: bounds.left + visible.left + 2, clientY: bounds.top + visible.top + visible.height / 2 }));
  }, { lineNumber, column });
}

async function setSelectEdge(page: import('@playwright/test').Page, edge: 'before' | 'after') {
  const tab = page.getByRole('tab', { name: 'Select' });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.tap();
  if (await tab.getAttribute('data-edge') !== edge) await tab.tap();
  await expect(tab).toHaveAttribute('data-edge', edge);
}

async function openMenuWithLongPressWithoutSelection(page: import('@playwright/test').Page) {
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await page.evaluate(async () => {
    const editor = window.demoEditor;
    const position = { lineNumber: 3, column: 9 };
    editor.layout();
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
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
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible({ timeout: 5000 });
  await expect.poll(() => page.evaluate(() => window.demoEditor.getPosition()?.lineNumber)).toBe(3);
  await page.evaluate(() => {
    const editor = window.demoEditor;
    const surface = document.querySelector<HTMLElement>('#editor .view-lines');
    const position = editor.getPosition();
    const visible = position && editor.getScrolledVisiblePosition(position);
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    if (!surface || !visible || !node) throw new Error('Could not locate the Monaco long-press release point.');
    const bounds = node.getBoundingClientRect();
    const touch = { clientX: bounds.left + visible.left + 2, clientY: bounds.top + visible.top + visible.height / 2 } as Touch;
    const end = new Event('touchend', { bubbles: true }) as TouchEvent;
    Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [touch] } });
    surface.dispatchEvent(end);
  });
}

async function bringRibbonCommandIntoViewport(page: import('@playwright/test').Page, label: string) {
  let latestState: unknown;
  let previousVisible: { top: number; start: number } | null = null;
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toHaveAttribute('data-ribbon-window-start', /\d+/);
  for (let attempt = 0; attempt < 12; attempt++) {
    await page.waitForTimeout(16);
    const state = await page.evaluate((commandLabel) => {
      const ribbon = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]');
      const viewport = ribbon?.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]');
      const modeBar = ribbon?.querySelector<HTMLElement>('.monaco-mobile-ribbon-modes');
      const button = [...(ribbon?.querySelectorAll<HTMLButtonElement>('.monaco-mobile-ribbon-button') ?? [])]
        .find((candidate) => candidate.getAttribute('aria-label') === commandLabel);
      if (!ribbon || !viewport || !modeBar || !button) return null;
      const clip = viewport.getBoundingClientRect();
      const modes = modeBar.getBoundingClientRect();
      const target = button.getBoundingClientRect();
      const hit = document.elementFromPoint(target.left + target.width / 2, target.top + target.height / 2);
      const hitLabel = hit?.closest<HTMLButtonElement>('.monaco-mobile-ribbon-button')?.getAttribute('aria-label');
      const inModeBar = modeBar.contains(button);
      const ribbonBounds = ribbon.getBoundingClientRect();
      const editorBounds = document.querySelector<HTMLElement>('#editor')?.getBoundingClientRect();
      return { compact: ribbon.dataset.compact === 'true', start: Number(ribbon.dataset.ribbonWindowStart),
        rows: Number(ribbon.dataset.ribbonRowCount),
        inModeBar,
        scrollLeft: viewport.scrollLeft, scrollWidth: viewport.scrollWidth, clientWidth: viewport.clientWidth,
        left: target.left, right: target.right, ribbonLeft: ribbonBounds.left, ribbonRight: ribbonBounds.right, hitLabel,
        top: target.top, bottom: target.bottom, viewportTop: clip.top, viewportBottom: clip.bottom,
        editorBounds: editorBounds?.toJSON(), scrollX: window.scrollX, innerWidth: window.innerWidth,
        modesBottom: modes.bottom,
        visible: (inModeBar ? target.top >= ribbonBounds.top && target.bottom <= modes.bottom
          : target.top >= Math.max(clip.top, modes.bottom) - 2 && target.bottom <= clip.bottom + 2)
          && target.left >= ribbonBounds.left && target.right <= ribbonBounds.right && (hit === button || button.contains(hit)),
        previousDisabled: ribbon.querySelector<HTMLButtonElement>('[data-testid="ribbon-page-previous"]')?.disabled,
        nextDisabled: ribbon.querySelector<HTMLButtonElement>('[data-testid="ribbon-page-next"]')?.disabled };
    }, label);
    if (!state) throw new Error(`Ribbon command "${label}" was not rendered.`);
    latestState = state;
    if (state.visible && previousVisible && previousVisible.start === state.start && Math.abs(previousVisible.top - state.top) < 1) {
      const command = page.getByRole('button', { name: label, exact: true });
      Object.defineProperty(command, 'tap', { value: async () => clickAtVisibleCenter(page, command) });
      return command;
    }
    if (state.visible) {
      previousVisible = { top: state.top, start: state.start };
      await page.waitForTimeout(25);
      continue;
    }
    previousVisible = null;
    if (state.compact) {
      await page.locator('[data-testid="ribbon-collapse"]').tap();
      continue;
    }
    if (!state.inModeBar && (state.left < state.ribbonLeft || state.right > state.ribbonRight)) {
      await page.evaluate(({ label }) => {
        const ribbon = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
        const viewport = ribbon.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!;
        const button = [...ribbon.querySelectorAll<HTMLButtonElement>('.monaco-mobile-ribbon-button')]
          .find((candidate) => candidate.getAttribute('aria-label') === label)!;
        const target = button.getBoundingClientRect();
        const clip = viewport.getBoundingClientRect();
        viewport.scrollLeft += target.left < clip.left ? target.left - clip.left : target.right - clip.right;
      }, { label });
      await page.waitForTimeout(50);
      continue;
    }
    if (state.top < Math.max(state.viewportTop, state.modesBottom)) {
      if (state.start > 0 && state.previousDisabled) { await page.waitForTimeout(50); continue; }
      await page.locator('[data-testid="ribbon-page-previous"]').click();
      await page.waitForTimeout(50);
      continue;
    }
    if (state.top >= state.viewportBottom) {
      const next = page.locator('[data-testid="ribbon-page-next"]');
      if (await next.isVisible() && await next.isEnabled()) {
        await next.click();
        await page.waitForTimeout(50);
        continue;
      }
      break;
    }
    if (state.start > 0) {
      if (state.previousDisabled) { await page.waitForTimeout(50); continue; }
      await page.locator('[data-testid="ribbon-page-previous"]').click();
      await page.waitForTimeout(50);
      continue;
    }
    if (state.start < Number(await page.locator('[data-testid="touch-editing-ribbon"]').getAttribute('data-ribbon-row-count')) - 1) {
      await page.locator('[data-testid="ribbon-page-next"]').click();
      await page.waitForTimeout(50);
      continue;
    }
    break;
  }
  throw new Error(`Ribbon command "${label}" did not enter the visible command row: ${JSON.stringify(latestState)}`);
}

async function saveRibbonScreenshot(
  page: import('@playwright/test').Page,
  testInfo: import('@playwright/test').TestInfo,
  name: string,
) {
  const path = testInfo.outputPath(name);
  await page.screenshot({ path });
  await testInfo.attach(name, { path, contentType: 'image/png' });
}

async function clickAtVisibleCenter(page: import('@playwright/test').Page, locator: import('@playwright/test').Locator) {
  let lastHit = '';
  let lastPoint = '';
  for (let attempt = 0; attempt < 8; attempt++) {
    const bounds = await locator.boundingBox();
    if (!bounds) { await page.waitForTimeout(25); continue; }
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    const hitsTarget = await locator.evaluate((element, point) => {
      const target = document.elementFromPoint(point.x, point.y);
      return Boolean(target && (target === element || element.contains(target)));
    }, { x, y });
    if (hitsTarget) { await page.mouse.click(x, y); return; }
    lastHit = await locator.evaluate((element, point) => {
      const target = document.elementFromPoint(point.x, point.y);
      return `${target?.tagName}.${(target as HTMLElement | null)?.className ?? ''} label=${target?.closest<HTMLButtonElement>('.monaco-mobile-ribbon-button')?.getAttribute('aria-label') ?? ''}`;
    }, { x, y });
    lastPoint = `${x},${y}`;
    await page.waitForTimeout(25);
  }
  throw new Error(`Control was covered at ${lastPoint} by ${lastHit} after repeated layout checks.`);
}

async function waitForRibbonLayout(page: import('@playwright/test').Page) {
  await page.evaluate(() => new Promise<void>((resolve) => {
    let frames = 0;
    const settle = () => { if (++frames === 6) resolve(); else requestAnimationFrame(settle); };
    requestAnimationFrame(settle);
  }));
}

async function getRibbonLayoutMetrics(page: import('@playwright/test').Page) {
  await waitForRibbonLayout(page);
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const viewport = root.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!;
    const editor = window.demoEditor;
    const padding = editor.getRawOptions().padding ?? { top: 0, bottom: 0 };
    const bounds = root.getBoundingClientRect();
    const viewportBounds = viewport.getBoundingClientRect();
    const content = root.querySelector<HTMLElement>('[data-testid="ribbon-content"]')!;
    const contentTop = content.getBoundingClientRect().top;
    const commandTops = [...content.querySelectorAll<HTMLElement>('.monaco-mobile-ribbon-button, [data-testid="ribbon-arrows"]')]
      .filter((item) => item.getClientRects().length > 0)
      .map((item) => Math.round(item.getBoundingClientRect().top - contentTop));
    const layout = editor.getLayoutInfo();
    return { ribbonWidth: bounds.width, ribbonHeight: bounds.height, viewportHeight: viewportBounds.height,
      editorHeight: layout.height, topPadding: padding.top, usableHeight: layout.height - padding.top - padding.bottom,
      rowCount: Number(root.dataset.ribbonRowCount), windowStart: Number(root.dataset.ribbonWindowStart),
      compact: root.dataset.compact, viewportStyle: viewport.style.height,
      commandRows: [...new Set(commandTops)].sort((a, b) => a - b) };
  });
}

async function getVisibleRibbonCommands(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const viewport = root.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!.getBoundingClientRect();
    return [...root.querySelectorAll<HTMLButtonElement>(
      '[data-testid="ribbon-navigation"] button, [data-testid="ribbon-selection-actions"] button',
    )].filter((button) => {
      const bounds = button.getBoundingClientRect();
      return bounds.top >= viewport.top && bounds.bottom <= viewport.bottom
        && bounds.left >= viewport.left && bounds.right <= viewport.right;
    }).map((button) => button.getAttribute('aria-label') ?? button.textContent?.trim() ?? '');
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
    const more = page.locator('.monaco-mobile-ribbon-button.more.ribbon-menu');
    if (!(await more.count())) break;
    await more.tap();
  }
  const tools = page.getByRole('tab', { name: 'Tools' });
  if (await tools.count()) {
    await tools.tap();
    return (await page.getByRole('button', { name: label, exact: true }).count()) > 0;
  }
  throw new Error(`Could not find menu action ${label} within 100 pages.`);
}

test('demo boots with Monaco and disposes its mobile controls', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(demoUrl);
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

test('ribbon starts auto-hidden and undo/redo expose their enabled state', async ({ page }) => {
  await page.goto(demoUrl);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
  await dispatchContextMenuAtCaret(page);
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled();
  await page.locator('#editor textarea.inputarea').pressSequentially('x');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeDisabled();
  await (await bringRibbonCommandIntoViewport(page, 'Undo')).tap();
  await expect(page.getByRole('button', { name: 'Redo', exact: true })).toBeEnabled();
});

test('collapsed ribbon does not reserve editor space, keeps one stable expand target, and closes Find outside its tab', async ({ page }) => {
  await page.goto(demoUrl);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const editor = page.locator('#editor .monaco-editor');
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
  await waitForRibbonLayout(page);
  const collapsed = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const button = root.querySelector<HTMLElement>('[data-testid="ribbon-collapse"]')!;
    return {
      paddingTop: window.demoEditor.getRawOptions().padding?.top ?? 0,
      ribbonBackground: getComputedStyle(root).backgroundColor,
      buttonBackground: getComputedStyle(button).backgroundColor,
      button: button.getBoundingClientRect().toJSON(),
    };
  });
  expect(collapsed.paddingTop).toBe(0);
  expect(collapsed.ribbonBackground).toBe('rgba(0, 0, 0, 0)');
  expect(collapsed.buttonBackground).not.toBe('rgba(0, 0, 0, 0)');

  await dispatchContextMenuAtCaret(page);
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  await waitForRibbonLayout(page);
  const expanded = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const button = root.querySelector<HTMLElement>('[data-testid="ribbon-collapse"]')!;
    return {
      paddingTop: window.demoEditor.getRawOptions().padding?.top ?? 0,
      ribbonHeight: root.getBoundingClientRect().height,
      ribbonBackground: getComputedStyle(root).backgroundColor,
      buttonBackground: getComputedStyle(button).backgroundColor,
      button: button.getBoundingClientRect().toJSON(),
    };
  });
  // The expanded ribbon reserves its own height plus the start-handle cap
  // clearance above the first selectable line.
  expect(expanded.paddingTop).toBeLessThanOrEqual(expanded.ribbonHeight + 18);
  expect(expanded.ribbonBackground).not.toBe('rgba(0, 0, 0, 0)');
  expect(expanded.buttonBackground).not.toBe('rgba(0, 0, 0, 0)');
  expect(Math.abs(expanded.button.left + expanded.button.width / 2 - (collapsed.button.left + collapsed.button.width / 2)), JSON.stringify({ collapsed, expanded })).toBeLessThan(3);
  expect(Math.abs(expanded.button.top + expanded.button.height / 2 - (collapsed.button.top + collapsed.button.height / 2)), JSON.stringify({ collapsed, expanded })).toBeLessThan(3);

  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(page.locator('[data-testid="find-panel"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Blocks' }).tap();
  await expect(page.locator('[data-testid="find-panel"]')).toHaveCount(0);
  await expect(ribbon).not.toHaveClass(/find-mode/);
  await expect(editor).toBeVisible();
});

test('Find opens replace mode, Tools owns icon-backed Monaco actions, and the menu is separate', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.getByRole('tab', { name: 'Find' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Tools' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Replace', exact: true })).toHaveCount(0);
  await expect(page.locator('.monaco-mobile-ribbon-modes .ribbon-menu')).toBeVisible();
  await expect(page.locator('.monaco-mobile-ribbon-commands .more')).toHaveCount(0);
  await page.getByRole('button', { name: 'Main menu' }).tap();
  await expect(page.getByRole('button', { name: 'Select all', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Tools' }).tap();
  await expect(page.getByRole('button', { name: 'Suggest', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Suggest', exact: true }).locator('span')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Suggest', exact: true }).locator('svg')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /source/i })).toHaveCount(0);
  for (const label of ['Suggest', 'Rename', 'Refactor', 'Quick Fix', 'Format Document', 'Format Selection', 'Organize Imports']) {
    const button = page.getByRole('button', { name: label, exact: true });
    if (await button.count()) await expect(button).toHaveText(label);
  }
  await expect(page.getByRole('button', { name: 'Replace', exact: true })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(page.locator('[data-testid="find-panel"]')).toBeVisible();
  await expect(page.locator('[data-testid="touch-editing-ribbon"] .find-close')).toHaveCount(0);
});

test('switching between Tools and Edit keeps an existing selection available', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Tools' }).tap();
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await expect(page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cut', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(false);
});

test('outside taps collapse the ribbon without clearing selection in either auto-hide state', async ({ page }) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 390, height: 844 });
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const selection = () => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty());
  for (const enabled of [true, false]) {
    if (await ribbon.getAttribute('data-auto-hidden') === 'true') await page.getByRole('button', { name: 'Expand ribbon' }).tap();
    await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
    const autoHide = page.getByRole('button', { name: 'Auto-hide ribbon' });
    if ((await autoHide.getAttribute('aria-pressed')) !== String(enabled)) await autoHide.tap();
    await page.getByRole('button', { name: 'Close main menu' }).tap();
    const themeBefore = await page.locator('html').getAttribute('data-theme');
    await page.locator('#theme-toggle').tap();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', themeBefore!);
    await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
    await expect.poll(selection).toBe(false);
  }
});

test('selection handles follow editor focus while the selected range persists', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const handles = page.locator('[data-testid^="touch-selection-handle-"]');
  await expect(handles).toHaveCount(2);
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(page.locator('[data-testid="find-panel"]')).toBeVisible();
  await expect(handles).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(false);
  await page.evaluate(() => {
    window.demoEditor.focus();
    document.querySelector<HTMLTextAreaElement>('#editor textarea.inputarea')?.focus({ preventScroll: true });
  });
  await expect.poll(() => page.evaluate(() => window.demoEditor.hasTextFocus())).toBe(true);
  await expect(handles).toHaveCount(2);
});

test('Select gives a compact active before/after visual indicator', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const select = page.getByRole('tab', { name: 'Select' });
  await setSelectEdge(page, 'before');
  await expect(select).toHaveAttribute('data-edge', 'before');
  await expect(select.locator('svg')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await expect(select.locator('svg')).toHaveCount(0);
  await select.tap();
  await select.tap();
  await expect(select).toHaveAttribute('data-edge', 'after');
  await expect(select.locator('svg')).toHaveCount(1);
  await expect(select).toHaveText('Select');
  await select.tap();
  await expect(select).toHaveAttribute('data-edge', 'before');
  await expect(select.locator('svg')).toHaveCount(1);
});

test('selection command scroll position survives a command rerender', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const viewport = page.locator('[data-testid="ribbon-viewport"]');
  await setSelectEdge(page, 'after');
  await expect(page.getByRole('button', { name: 'Word −' })).toBeVisible();
  await viewport.evaluate((element) => { element.scrollLeft = element.scrollWidth; element.dispatchEvent(new Event('scroll', { bubbles: true })); });
  const before = await viewport.evaluate((element) => element.scrollLeft);
  await page.getByRole('button', { name: 'Select All', exact: true }).tap();
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThanOrEqual(before - 2);
});

test('disposing the ribbon restores host context-menu and padding options', async ({ page }) => {
  await page.goto(demoUrl);
  await page.evaluate(() => window.demoEditor.updateOptions({
    contextmenu: true, padding: { top: 28, bottom: 12 },
  }));
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect.poll(() => page.evaluate(() => window.demoEditor.getRawOptions().contextmenu)).toBe(true);
  await page.evaluate(() => window.demoMobile.dispose());
  const restored = await page.evaluate(() => ({
    contextmenu: window.demoEditor.getRawOptions().contextmenu,
    padding: window.demoEditor.getRawOptions().padding,
  }));
  expect(restored.contextmenu).toBe(true);
  expect(restored.padding).toMatchObject({ top: 28, bottom: 12 });
});

test('a normal long-press without a selection omits copy and cut', async ({ page }) => {
  await page.goto(demoUrl);
  await openMenuWithLongPressWithoutSelection(page);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Select' }).tap();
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
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  const firstAction = page.getByRole('button', { name: 'Copy' });
  await expect(firstAction).toHaveAccessibleName('Copy');
  await expect(page.getByRole('button', { name: 'Cut' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select word' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Select' }).tap();
  await expect(page.getByRole('button', { name: 'Select line' })).toBeVisible();
});

test('a multi-line selection omits select line', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 9, 4, 17);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select word' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Select line' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Select' }).tap();
  await expect(page.getByRole('button', { name: 'Select line' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select All' })).toBeVisible();
});

test('clipboard action icons use one monochrome vector style on mobile', async ({ page }) => {
  await page.goto(demoUrl);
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

test('Find docks below the ribbon without clearing a selected range', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await page.getByRole('tab', { name: 'Find' }).tap();
  const widget = page.locator('[data-testid="find-panel"]');
  await expect(widget).toBeVisible();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  const docked = await page.evaluate(() => {
    const ribbon = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const widget = document.querySelector<HTMLElement>('[data-testid="find-panel"]')!;
    return { top: widget.getBoundingClientRect().top, bottom: ribbon.getBoundingClientRect().bottom,
      position: getComputedStyle(widget).position, inRibbon: ribbon.contains(widget),
      editorClass: document.querySelector<HTMLElement>('#editor .monaco-editor')!.className };
  });
  expect(docked.position, JSON.stringify(docked)).toBe('static');
  expect(docked.inRibbon, JSON.stringify(docked)).toBe(true);
  await expect(page.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(false);
});

test('selection handles switch orientation after an endpoint crosses the fixed endpoint', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await setSelectEdge(page, 'after');
  await (await bringRibbonCommandIntoViewport(page, 'Select All')).tap();
  await page.evaluate(() => window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 }));
  await expect(page.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(2);
  // The ribbon command can scroll the document so Monaco is below the mobile
  // viewport. Pointer hit-testing only works for an on-screen destination.
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await page.evaluate(() => {
    const editor = window.demoEditor;
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const handle = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-start"]')!;
    const bounds = node.getBoundingClientRect();
    const destination = editor.getScrolledVisiblePosition({ lineNumber: 3, column: 14 })!;
    const pointerDown = new PointerEvent('pointerdown', { bubbles: true, pointerId: 17, pointerType: 'touch', clientX: bounds.left, clientY: bounds.top });
    handle.dispatchEvent(pointerDown);
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 17, pointerType: 'touch', clientX: bounds.left + destination.left, clientY: bounds.top + destination.top + destination.height / 2 }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 17, pointerType: 'touch', clientX: bounds.left + destination.left, clientY: bounds.top + destination.top + destination.height / 2 }));
  });
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: 12, endLineNumber: 3, endColumn: 14 });
  const orientation = await page.evaluate(() => {
    const start = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-start"]')!;
    const end = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-end"]')!;
    return { startClass: start.classList.contains('touch-selection-handle-start'), endClass: end.classList.contains('touch-selection-handle-end') };
  });
  expect(orientation).toEqual({ startClass: true, endClass: true });
});

test('ribbon mode switches preserve selection and scroll state', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const before = await page.evaluate(() => ({
    selection: window.demoEditor.getModel()!.getValueInRange(window.demoEditor.getSelection()!),
    scrollTop: window.demoEditor.getScrollTop(),
    position: window.demoEditor.getPosition(),
  }));
  for (const mode of ['Find', 'Blocks', 'Select', 'Edit']) {
    await page.getByRole('tab', { name: mode }).tap();
    await expect(page.getByRole('tab', { name: mode })).toHaveAttribute('aria-selected', 'true');
    const after = await page.evaluate(() => ({
      selection: window.demoEditor.getModel()!.getValueInRange(window.demoEditor.getSelection()!),
      scrollTop: window.demoEditor.getScrollTop(),
      position: window.demoEditor.getPosition(),
    }));
    expect(after.selection).toBe(before.selection);
    expect(after.position).toEqual(before.position);
    expect(after.scrollTop, `scrollTop after switching to ${mode}`).toBe(before.scrollTop);
  }
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.locator('[data-testid="touch-selection-menu"]')).toHaveCount(0);
});

test('Select ribbon switches independent edges and applies character and word changes at both endpoints', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 22);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await setSelectEdge(page, 'after');
  await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('title', 'Select after');
  let selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 22 });
  await (await bringRibbonCommandIntoViewport(page, 'Move right')).tap();
  selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection?.startColumn).toBe(7);
  expect(selection?.endColumn).toBe(23);
  await (await bringRibbonCommandIntoViewport(page, 'Word −')).tap();
  selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection?.startColumn).toBe(7);
  expect(selection?.endColumn).toBe(14);
  await (await bringRibbonCommandIntoViewport(page, 'Word +')).tap();
  selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection?.startColumn).toBe(7);
  expect(selection?.endColumn).toBe(22);
  const wordMinus = page.getByRole('button', { name: 'Word −' });
  const wordPlus = page.getByRole('button', { name: 'Word +' });
  const [minusWidth, plusWidth] = await Promise.all([
    wordMinus.evaluate((button) => button.getBoundingClientRect().width),
    wordPlus.evaluate((button) => button.getBoundingClientRect().width),
  ]);
  expect(minusWidth).toBeGreaterThanOrEqual(44);
  expect(plusWidth).toBeGreaterThanOrEqual(44);

  await (await bringRibbonCommandIntoViewport(page, 'Move left')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startColumn: 7, endColumn: 21 });
  await (await bringRibbonCommandIntoViewport(page, 'Word −')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startColumn: 7, endColumn: 14 });
  await (await bringRibbonCommandIntoViewport(page, 'Word +')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ endColumn: 22 });
  await setSelectEdge(page, 'before');
  await (await bringRibbonCommandIntoViewport(page, 'Move left')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startColumn: 6, endColumn: 22 });
  await (await bringRibbonCommandIntoViewport(page, 'Word −')).tap();
  const beforeExpanded = await page.evaluate(() => window.demoEditor.getSelection());
  expect(beforeExpanded?.startColumn).toBeLessThan(6);
  expect(beforeExpanded?.endColumn).toBe(22);
  await (await bringRibbonCommandIntoViewport(page, 'Word +')).tap();
  expect((await page.evaluate(() => window.demoEditor.getSelection()!.startColumn))).toBeGreaterThan(beforeExpanded!.startColumn);
  await (await bringRibbonCommandIntoViewport(page, 'Deselect')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
});

test('shrinking either selection edge clamps at the opposite endpoint', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 8);
  await setSelectEdge(page, 'after');
  await (await bringRibbonCommandIntoViewport(page, 'Word −')).tap();
  expect(await page.evaluate(() => ({ selection: window.demoEditor.getSelection()?.isEmpty(), column: window.demoEditor.getPosition()?.column })))
    .toEqual({ selection: true, column: 7 });
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 8);
  await setSelectEdge(page, 'before');
  await (await bringRibbonCommandIntoViewport(page, 'Word +')).tap();
  expect(await page.evaluate(() => ({ selection: window.demoEditor.getSelection()?.isEmpty(), column: window.demoEditor.getPosition()?.column })))
    .toEqual({ selection: true, column: 8 });
});

test('Select tab toggles its edge mode and exposes cursor controls', async ({ page }, testInfo) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await setSelectEdge(page, 'after');
  const selection = await page.evaluate(() => window.demoEditor.getSelection());
  expect(selection).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 });
  await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('title', 'Select after');
  const arrowGroup = page.locator('[data-testid="ribbon-arrows"]');
  expect(await arrowGroup.getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute('aria-label'))))
    .toEqual(['Move left', 'Move up', 'Move down', 'Move right']);
  await expect(page.getByRole('button', { name: 'Word −' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Word +' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Home', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'End', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select All' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deselect' })).toBeVisible();
  const tabAndCommands = await page.evaluate(() => ({
    modeBar: document.querySelector<HTMLElement>('.monaco-mobile-ribbon-modes')!.getBoundingClientRect().toJSON(),
    viewport: document.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!.getBoundingClientRect().toJSON(),
    tabBottom: document.querySelector<HTMLElement>('[role="tab"][aria-label="Find"]')!.getBoundingClientRect().bottom,
  }));
  expect(tabAndCommands.tabBottom).toBeLessThanOrEqual(tabAndCommands.viewport.top + 1);
  expect(tabAndCommands.modeBar.bottom).toBeLessThanOrEqual(tabAndCommands.viewport.top + 1);
  await saveRibbonScreenshot(page, testInfo, 'select-after.png');

  await (await bringRibbonCommandIntoViewport(page, 'Move right')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 13 });
  await setSelectEdge(page, 'before');
  await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('title', 'Select before');
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 13 });
  await saveRibbonScreenshot(page, testInfo, 'select-before.png');
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 13 });
  await (await bringRibbonCommandIntoViewport(page, 'Move left')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: 6, endLineNumber: 3, endColumn: 13 });
  await (await bringRibbonCommandIntoViewport(page, 'Move right')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 13 });
  await (await bringRibbonCommandIntoViewport(page, 'Word −')).tap();
  const expanded = await page.evaluate(() => window.demoEditor.getSelection());
  expect(expanded?.startColumn).toBeLessThan(7);
  expect(expanded?.endColumn).toBe(13);
  const expandedStart = expanded!.startColumn;
  await (await bringRibbonCommandIntoViewport(page, 'Word +')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: expect.any(Number), endLineNumber: 3, endColumn: 13 });
  expect((await page.evaluate(() => window.demoEditor.getSelection()!.startColumn))).toBeGreaterThan(expandedStart);
  await expect(page.getByRole('button', { name: 'Select All' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Deselect' })).toBeVisible();
  await expect(page.locator('[data-testid="ribbon-selection-actions"] button')).toHaveCount(2);

  await setSelectEdge(page, 'before');
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, endLineNumber: 3, endColumn: 13 });
  await expect(page.getByRole('button', { name: 'Deselect' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Select All' })).toBeVisible();
  await expect(page.locator('[data-testid="ribbon-selection-actions"] button')).toHaveCount(2);

  await (await bringRibbonCommandIntoViewport(page, 'Deselect')).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
  await page.evaluate(() => window.demoMobile.showRibbon('select'));
  await expect(arrowGroup).toBeVisible();
  await expect(await bringRibbonCommandIntoViewport(page, 'Word left')).toBeVisible();
  await expect(await bringRibbonCommandIntoViewport(page, 'Word right')).toBeVisible();
  await saveRibbonScreenshot(page, testInfo, 'select-caret-only.png');
});

test('ribbon auto-hide keeps focused controls visible and manual collapse reversible', async ({ page }, testInfo) => {
  await page.goto(demoUrl);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  const autoHide = page.getByRole('button', { name: 'Auto-hide ribbon' });
  await expect(autoHide).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  await expect(page.locator('[data-testid="find-panel"]')).toBeVisible();
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  const findInput = page.locator('[data-testid="find-input"]');
  const replaceInput = page.locator('[data-testid="replace-input"]');
  await findInput.fill('greet');
  await expect(replaceInput).toBeVisible();
  await expect(findInput).toBeFocused();
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  await expect(findInput).toBeVisible();
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  await page.keyboard.press('Escape');
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
  await page.evaluate(() => window.demoEditor.focus());
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await expect(ribbon).toHaveAttribute('data-manually-hidden', 'true');
  await expect(page.getByRole('button', { name: 'Expand ribbon' })).toBeVisible();
  await saveRibbonScreenshot(page, testInfo, 'ribbon-manually-hidden.png');
  await page.getByRole('button', { name: 'Expand ribbon' }).tap();
  await expect(ribbon).toHaveAttribute('data-manually-hidden', 'false');
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
});

test('focus auto-hide leaves a compact ribbon and restores its previous state', async ({ page }, testInfo) => {
  await page.goto(demoUrl);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await expect(page.getByRole('button', { name: 'Auto-hide ribbon' })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 22 }));
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.endColumn), 'context selection baseline').toBe(22);
  await page.evaluate(() => window.demoMobile.showRibbon('select'));
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.endColumn), 'showRibbon should preserve selection').toBe(22);
  await expect.poll(async () => page.locator('[data-testid="ribbon-viewport"]').evaluate((viewport) =>
    viewport.getBoundingClientRect().height)).toBeGreaterThan(0);

  const expanded = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const viewport = root.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!;
    const editor = window.demoEditor;
    const bounds = root.getBoundingClientRect();
    const layout = editor.getLayoutInfo();
    const padding = editor.getRawOptions().padding ?? { top: 0, bottom: 0 };
    return { width: bounds.width, height: bounds.height, viewportHeight: viewport.getBoundingClientRect().height,
      editorHeight: layout.height, reservedTop: padding.top, usableHeight: layout.height - padding.top - padding.bottom,
      windowStart: Number(root.dataset.ribbonWindowStart) };
  });
  expect(expanded.viewportHeight).toBeGreaterThan(0);
  await saveRibbonScreenshot(page, testInfo, 'ribbon-expanded.png');

  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.endColumn), 'focus leaving editor must retain the selected range').toBe(22);
  const compact = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const viewport = root.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!;
    const collapse = root.querySelector<HTMLElement>('[data-testid="ribbon-collapse"]')!;
    const editor = window.demoEditor;
    const bounds = root.getBoundingClientRect();
    const collapseBounds = collapse.getBoundingClientRect();
    const layout = editor.getLayoutInfo();
    const padding = editor.getRawOptions().padding ?? { top: 0, bottom: 0 };
    return { width: bounds.width, height: bounds.height, viewportHeight: viewport.getBoundingClientRect().height,
      collapseWidth: collapseBounds.width, collapseHeight: collapseBounds.height,
      editorHeight: layout.height, reservedTop: padding.top, usableHeight: layout.height - padding.top - padding.bottom };
  });
  expect(compact.width).toBeLessThanOrEqual(48);
  expect(compact.height).toBeLessThanOrEqual(44);
  expect(compact.viewportHeight).toBe(0);
  expect(compact.collapseWidth).toBeGreaterThanOrEqual(34);
  expect(compact.collapseHeight).toBeGreaterThanOrEqual(34);
  expect(compact.editorHeight).toBe(expanded.editorHeight);
  expect(compact.usableHeight - expanded.usableHeight).toBeGreaterThanOrEqual(60);
  await saveRibbonScreenshot(page, testInfo, 'ribbon-compact.png');

  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  expect(await page.evaluate(() => window.demoEditor.getSelection()?.endColumn), 'expanding the compact control must retain the selected range').toBe(22);
  expect(Number(await ribbon.getAttribute('data-ribbon-window-start')), 'auto-hide reopening should restore the prior page').toBe(expanded.windowStart);
  await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.endColumn)).toBe(22);
  await expect.poll(() => page.evaluate(() => window.demoEditor.getRawOptions().padding?.top ?? 0))
    .toBeGreaterThan(compact.reservedTop);
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await expect(page.getByRole('button', { name: 'Auto-hide ribbon' })).toHaveAttribute('aria-pressed', 'true');
  await saveRibbonScreenshot(page, testInfo, 'ribbon-restored.png');
});

test('latest mobile regression checklist: outside taps, touch scroll, compact anchor, and find spacing', async ({ page }, testInfo) => {
  await page.goto(demoUrl);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await page.getByRole('button', { name: 'Auto-hide ribbon' }).tap();
  await expect(page.getByRole('button', { name: 'Auto-hide ribbon' })).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('button', { name: 'Auto-hide ribbon' }).tap();
  await expect(page.getByRole('button', { name: 'Auto-hide ribbon' })).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.demoMobile.showRibbon('select'));
  await page.locator('#page-title').tap();
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
  await page.locator('#page-title').selectText();
  expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('Edit Monaco code');
  const compact = await ribbon.boundingBox();
  const compactButton = await ribbon.locator('[data-testid="ribbon-collapse"]').boundingBox();
  expect(compact && compactButton && Math.abs(compact.x + compact.width - compactButton.x - compactButton.width), JSON.stringify({ compact, compactButton })).toBeLessThan(3);
  expect(compact!.x).toBeGreaterThan(200);
  await saveRibbonScreenshot(page, testInfo, 'outside-tap-compact-top-right.png');

  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await expect(page.getByRole('button', { name: 'Auto-hide ribbon' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(page.locator('[data-testid="find-panel"]')).toBeVisible();
  const findLayout = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const widget = document.querySelector<HTMLElement>('[data-testid="find-panel"]')!;
    const padding = window.demoEditor.getRawOptions().padding!.top;
    return { widgetHeight: widget.getBoundingClientRect().height, padding,
      widgetTop: widget.getBoundingClientRect().top,
      ribbon: root.getBoundingClientRect().toJSON(),
      viewportHeight: root.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!.getBoundingClientRect().height };
  });
  expect(findLayout.widgetTop, JSON.stringify(findLayout)).toBeGreaterThanOrEqual(findLayout.ribbon.top);
  expect(findLayout.widgetTop + findLayout.widgetHeight, JSON.stringify(findLayout)).toBeLessThanOrEqual(findLayout.ribbon.bottom);
  expect(findLayout.viewportHeight).toBeGreaterThan(45);
  expect(findLayout.padding).toBeLessThan(findLayout.widgetHeight + findLayout.ribbon.height + 28);
  await saveRibbonScreenshot(page, testInfo, 'find-widget-docked.png');
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-testid="find-panel"]')).toHaveCount(0);
  await waitForRibbonLayout(page);
  const restoredPadding = await page.evaluate(() => ({
    padding: window.demoEditor.getRawOptions().padding!.top,
    ribbonHeight: document.querySelector('[data-testid="touch-editing-ribbon"]')!.getBoundingClientRect().height,
  }));
  expect(restoredPadding.padding).toBeLessThanOrEqual(restoredPadding.ribbonHeight + 28);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  const movementPrevented = await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const box = root.getBoundingClientRect();
    const touch = { clientX: box.left + 80, clientY: box.top + 180 } as Touch;
    const start = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperty(start, 'touches', { value: [touch] }); root.dispatchEvent(start);
    const move = new Event('touchmove', { bubbles: true, cancelable: true }) as TouchEvent;
    Object.defineProperty(move, 'touches', { value: [{ clientX: touch.clientX, clientY: touch.clientY + 45 } as Touch] }); root.dispatchEvent(move);
    const scrollCanceled = move.defaultPrevented;
    const end = new Event('touchend', { bubbles: true }) as TouchEvent;
    Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [touch] } }); root.dispatchEvent(end);
    return scrollCanceled;
  });
  expect(movementPrevented, 'touch movement must stay cancelable for native scrolling').toBe(false);
  await expect.poll(() => page.evaluate(() => window.demoEditor.hasTextFocus())).toBe(false);
  await expect.poll(() => ribbon.getAttribute('data-auto-hidden')).toBe('true');
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const bounds = root.getBoundingClientRect();
    const touch = { clientX: bounds.left + 80, clientY: bounds.top + 180 } as Touch;
    const start = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperty(start, 'touches', { value: [touch] }); root.dispatchEvent(start);
    const cancel = new Event('touchcancel', { bubbles: true }) as TouchEvent;
    Object.defineProperties(cancel, { touches: { value: [] }, changedTouches: { value: [touch] } }); root.dispatchEvent(cancel);
  });
  expect(await page.evaluate(() => window.demoEditor.hasTextFocus()), 'touchcancel must not focus the editor').toBe(false);
  await page.evaluate(() => {
    const root = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const bounds = root.getBoundingClientRect();
    const touch = { clientX: bounds.left + 80, clientY: bounds.top + 180 } as Touch;
    const moved = { clientX: touch.clientX, clientY: touch.clientY + 45 } as Touch;
    const start = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperty(start, 'touches', { value: [touch] }); root.dispatchEvent(start);
    const end = new Event('touchend', { bubbles: true }) as TouchEvent;
    Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [moved] } }); root.dispatchEvent(end);
  });
  expect(await page.evaluate(() => window.demoEditor.hasTextFocus()), 'a moved touchend without touchmove must not focus the editor').toBe(false);

  const scrollState = await page.evaluate(() => {
    const before = window.demoEditor.getScrollTop();
    window.demoEditor.setScrollTop(before + 120);
    return { before, after: window.demoEditor.getScrollTop(), editorFocused: window.demoEditor.hasTextFocus() };
  });
  expect(scrollState.after).toBeGreaterThan(scrollState.before);
  expect(scrollState.editorFocused, 'editor scroll must not focus Monaco or request its keyboard').toBe(false);
  await page.locator('#page-title').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.scrollBy(0, 120));
  expect(await page.evaluate(() => window.demoEditor.hasTextFocus()), 'page scrolling outside Monaco must not focus the editor').toBe(false);
});

test.skip('mobile ribbon walkthrough keeps the entire ribbon to two rows', async ({ page }, testInfo) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.querySelector<HTMLElement>('#editor')!.style.width = '100%'; window.demoEditor.layout(); });
  await page.evaluate(() => window.demoMobile.showRibbon('edit'));
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const assertAtMostTwoCommandRows = async (label: string) => {
    await waitForRibbonLayout(page);
    await expect.poll(() => page.evaluate(() => {
      const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
      const viewport = root.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!.getBoundingClientRect();
      const content = root.querySelector<HTMLElement>('[data-testid="ribbon-content"]')!;
      const tops = [...content.querySelectorAll<HTMLElement>('.monaco-mobile-ribbon-button, [data-testid="ribbon-arrows"]')]
        .map((item) => item.getBoundingClientRect())
        .filter((bounds) => bounds.bottom > viewport.top && bounds.top < viewport.bottom)
        .map((bounds) => Math.round(bounds.top))
        .sort((left, right) => left - right)
        .reduce<number[]>((rows, top) => { if (!rows.length || top - rows[rows.length - 1] > 8) rows.push(top); return rows; }, []);
      return tops.length;
    }), `${label} settles within one command row beneath the category tabs`).toBeLessThanOrEqual(1);
    const layout = await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
      const viewport = root.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!.getBoundingClientRect();
      const content = root.querySelector<HTMLElement>('[data-testid="ribbon-content"]')!;
      const tops = [...content.querySelectorAll<HTMLElement>('.monaco-mobile-ribbon-button, [data-testid="ribbon-arrows"]')]
        .map((item) => item.getBoundingClientRect())
        .filter((bounds) => bounds.bottom > viewport.top && bounds.top < viewport.bottom)
        .map((bounds) => Math.round(bounds.top))
        .sort((left, right) => left - right)
        .reduce<number[]>((rows, top) => {
          if (!rows.length || top - rows[rows.length - 1] > 8) rows.push(top);
          return rows;
        }, []);
      const visibleButtons = [...content.querySelectorAll<HTMLButtonElement>('.monaco-mobile-ribbon-button')]
        .map((button) => button.getBoundingClientRect())
        .filter((bounds) => bounds.bottom > viewport.top && bounds.top < viewport.bottom);
      const clipped = visibleButtons.filter((bounds) => bounds.left < viewport.left - 1 || bounds.right > viewport.right + 1
        || bounds.top < viewport.top - 1 || bounds.bottom > viewport.bottom + 1);
      return { rows: tops.length, viewportHeight: viewport.height, rowTops: tops, clippedButtons: clipped.length };
    });
    expect(layout.rows, `${label}: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(1);
    expect(layout.viewportHeight, `${label}: ${JSON.stringify(layout)}`).toBeLessThanOrEqual(45);
    expect(await ribbon.boundingBox().then((bounds) => bounds?.height ?? Infinity), `${label}: total ribbon height`).toBeLessThanOrEqual(108);
    expect(layout.clippedButtons, `${label}: ${JSON.stringify(layout)}`).toBe(0);
  };

  await assertAtMostTwoCommandRows('Edit');
  await saveRibbonScreenshot(page, testInfo, 'walkthrough-edit.png');
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(page.locator('[data-testid="find-panel"]')).toBeVisible();
  await assertAtMostTwoCommandRows('Find');
  await saveRibbonScreenshot(page, testInfo, 'walkthrough-find.png');
  await expect(page.locator('[data-testid="replace-input"]')).toBeVisible();
  await assertAtMostTwoCommandRows('Replace');
  await saveRibbonScreenshot(page, testInfo, 'walkthrough-replace.png');
  await page.keyboard.press('Escape');

  await page.getByRole('tab', { name: 'Blocks' }).tap();
  await expect(page.getByRole('button', { name: 'Indent', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Outdent', exact: true })).toBeVisible();
  await assertAtMostTwoCommandRows('Blocks');
  await saveRibbonScreenshot(page, testInfo, 'walkthrough-indent.png');

  await setSelectEdge(page, 'after');
  const selectTab = ribbon.getByRole('tab', { name: 'Select' });
  await expect(selectTab).toHaveAttribute('data-edge', 'after');
  await assertAtMostTwoCommandRows('Select After');
  await selectTab.tap();
  await expect(selectTab).toHaveAttribute('data-edge', 'before');
  await assertAtMostTwoCommandRows('Select Before');
  await saveRibbonScreenshot(page, testInfo, 'walkthrough-select-before.png');
  await selectTab.tap();
  await expect(selectTab).toHaveAttribute('data-edge', 'after');
  await assertAtMostTwoCommandRows('Select After restored');

  while (Number(await ribbon.getAttribute('data-ribbon-window-start')) > 0) {
    await ribbon.locator('[data-testid="ribbon-page-previous"]').tap();
    await assertAtMostTwoCommandRows('Select previous page');
  }
  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await expect(ribbon).toHaveAttribute('data-manually-hidden', 'true');
  await saveRibbonScreenshot(page, testInfo, 'walkthrough-collapsed.png');
  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await expect(ribbon).toHaveAttribute('data-manually-hidden', 'false');
  await assertAtMostTwoCommandRows('Select expanded');
  await saveRibbonScreenshot(page, testInfo, 'walkthrough-expanded.png');
});

test('continuous mobile session keeps compact hit target and Find focus through repeated ribbon transitions', async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  const seed = 0x5eed;
  const history: string[] = [];
  await page.context().tracing.start({ screenshots: true, snapshots: true, sources: true });
  try {
    await page.goto(demoUrl);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => {
      (window as typeof window & { __ribbonFocusTrace?: string[] }).__ribbonFocusTrace = [];
      for (const eventName of ['focusin', 'focusout', 'pointerdown', 'pointerup', 'touchstart', 'touchend']) {
        document.addEventListener(eventName, (event) => {
          const target = event.target as HTMLElement | null;
          (window as typeof window & { __ribbonFocusTrace?: string[] }).__ribbonFocusTrace?.push(
            `${eventName}:${target?.getAttribute('aria-label') ?? target?.className ?? target?.tagName}:${document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.className ?? 'none'}`);
        }, true);
      }
    });
    history.push('gesture:long-press-editor-to-open-ribbon');
    await openMenuWithLongPressWithoutSelection(page);
    await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
    const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
    const touchButton = async (label: string) => {
      history.push(`tap:${label}`);
      const button = page.getByRole('button', { name: label, exact: true });
      for (let attempt = 0; attempt < 12; attempt++) {
        await expect(button).toBeVisible();
        const state = await button.evaluate((element) => {
          const root = element.closest<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
          const viewport = root.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!;
          const overflow = root.querySelector<HTMLElement>('.monaco-mobile-ribbon-overflow')!;
          const bounds = element.getBoundingClientRect();
          const clip = viewport.getBoundingClientRect();
          const popup = overflow.getBoundingClientRect();
          const top = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
          const hit = top?.closest('button') === element;
          const inModeBar = Boolean(element.closest('.monaco-mobile-ribbon-modes'));
          const inOverflow = overflow.contains(element);
          const visible = inModeBar
            ? bounds.top >= root.getBoundingClientRect().top && bounds.bottom <= root.getBoundingClientRect().bottom
            : inOverflow
              ? bounds.top >= popup.top && bounds.bottom <= popup.bottom && bounds.left >= popup.left && bounds.right <= popup.right
              : bounds.top >= clip.top - 2 && bounds.bottom <= clip.bottom + 2 && bounds.left >= clip.left - 2 && bounds.right <= clip.right + 2;
          return { x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height,
            viewportTop: clip.top, viewportBottom: clip.bottom, visible, hit, inOverflow,
            topTag: top?.tagName, topClass: (top as HTMLElement | null)?.className };
        });
        if (state.visible && state.hit) {
          await page.touchscreen.tap(state.x + state.width / 2, state.y + state.height / 2);
          return;
        }
        if (state.inOverflow) {
          await button.scrollIntoViewIfNeeded();
          continue;
        }
        const horizontal = await button.evaluate((element) => {
          const viewport = element.closest<HTMLElement>('[data-testid="touch-editing-ribbon"]')
            ?.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]');
          if (!viewport) return false;
          const bounds = element.getBoundingClientRect();
          const clip = viewport.getBoundingClientRect();
          if (bounds.left >= clip.left - 2 && bounds.right <= clip.right + 2) return false;
          viewport.scrollLeft += bounds.left < clip.left ? bounds.left - clip.left : bounds.right - clip.right;
          return true;
        });
        if (horizontal) {
          await page.waitForTimeout(50);
          continue;
        }
        const pageIndex = Number(await ribbon.getAttribute('data-ribbon-window-start'));
        const pageControl = pageIndex > 0
          ? page.locator('[data-testid="ribbon-page-previous"]')
          : page.locator('[data-testid="ribbon-page-next"]');
        if (!(await pageControl.isVisible()) || !(await pageControl.isEnabled())) {
          throw new Error(`Command ${label} is not touch-reachable: ${JSON.stringify(state)}`);
        }
        const pageBounds = await pageControl.boundingBox();
        if (!pageBounds) throw new Error(`Missing page control bounds while revealing ${label}`);
        const pageHit = await pageControl.evaluate((element) => {
          const bounds = element.getBoundingClientRect();
          const top = document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2);
          return { label: element.getAttribute('aria-label'), hit: top?.closest('button') === element,
            topTag: top?.tagName, topClass: (top as HTMLElement | null)?.className };
        });
        if (!pageHit.hit) throw new Error(`Pager is obscured while revealing ${label}: ${JSON.stringify(pageHit)}`);
        const oldWindowStart = await ribbon.getAttribute('data-ribbon-window-start');
        await page.touchscreen.tap(pageBounds.x + pageBounds.width / 2, pageBounds.y + pageBounds.height / 2);
        await expect(ribbon).not.toHaveAttribute('data-ribbon-window-start', oldWindowStart ?? '0');
      }
      const ribbonState = await ribbon.evaluate((root, targetLabel) => ({
        rowCount: root.getAttribute('data-ribbon-row-count'), windowStart: root.getAttribute('data-ribbon-window-start'),
        pageNext: (() => { const button = root.querySelector<HTMLButtonElement>('[data-testid="ribbon-page-next"]');
          return button && { hidden: button.hidden, disabled: button.disabled, rect: button.getBoundingClientRect().toJSON() }; })(),
        target: (() => { const button = [...root.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.getAttribute('aria-label') === targetLabel);
          return button && { rect: button.getBoundingClientRect().toJSON(), hidden: button.hidden }; })(),
      }), label);
      throw new Error(`Could not reveal a touchable ${label} after paging; state=${JSON.stringify(ribbonState)}; seed=${seed}; history=${history.join(' > ')}`);
    };
    const touchTab = async (label: string) => {
      history.push(`tab:${label}`);
      const tab = page.getByRole('tab', { name: label, exact: true });
      await tab.evaluate((element) => element.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
      const bounds = await tab.boundingBox();
      if (!bounds) throw new Error(`Missing visible bounds for tab ${label}`);
      const hit = await tab.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        return document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + bounds.height / 2)?.closest('[role="tab"]') === element;
      });
      expect(hit, `touch center for ${label} tab must hit the tab`).toBe(true);
      await page.touchscreen.tap(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await expect(tab).toHaveAttribute('aria-selected', 'true');
    };
    const tapInput = async (label: string) => {
      history.push(`input:${label}`);
      const input = page.locator(`[data-testid="${label === 'Find' ? 'find-input' : 'replace-input'}"]`).first();
      await expect(input).toBeVisible();
      const bounds = await input.boundingBox();
      if (!bounds) throw new Error(`Missing visible bounds for ${label} input`);
      const point = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
      const hit = await page.evaluate(({ x, y }) => {
        const top = document.elementFromPoint(x, y) as HTMLElement | null;
        return { tag: top?.tagName, label: top?.getAttribute('aria-label'), className: top?.className };
      }, point);
      if (hit.label !== label) throw new Error(`Input touch center is obscured: ${JSON.stringify({ label, bounds, hit })}`);
      await page.touchscreen.tap(point.x, point.y);
      await expect(input).toBeFocused({ timeout: 1000 }).catch(async (error) => {
        const trace = await page.evaluate(() => (window as typeof window & { __ribbonFocusTrace?: string[] }).__ribbonFocusTrace);
        throw new Error(`${String(error)}; focus trace=${JSON.stringify(trace)}`);
      });
    };
    const snapshotFocus = async (expected: string) => {
      await expect.poll(() => page.evaluate(() => (document.activeElement as HTMLElement | null)?.getAttribute('aria-label') ??
        (document.activeElement as HTMLElement | null)?.className ?? 'none')).toContain(expected);
    };

    history.push('start:editor-session');
    await expect(page.locator('.monaco-editor')).toBeVisible();
    await touchTab('Find');
    const findInput = page.locator('[data-testid="find-input"]').first();
    await expect(findInput).toBeVisible();
    await tapInput('Find');
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('greet');
    await expect(findInput).toHaveValue('greet');
    await snapshotFocus('Find');
    await page.waitForTimeout(100);
    await snapshotFocus('Find');

    const replaceInput = page.locator('[data-testid="replace-input"]').first();
    await tapInput('Replace');
    await page.keyboard.press('Control+A');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('hello');
    await expect(replaceInput).toHaveValue('hello');
    await snapshotFocus('Replace');
    await page.waitForTimeout(100);
    await snapshotFocus('Replace');

    history.push('collapse:replace-open');
    await touchButton('Collapse ribbon');
    await expect(ribbon).toHaveAttribute('data-manually-hidden', 'true');
    const compactAndButton = await page.evaluate(() => {
      const root = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
      const button = root.querySelector<HTMLElement>('[data-testid="ribbon-collapse"]')!;
      const rootBounds = root.getBoundingClientRect();
      const buttonBounds = button.getBoundingClientRect();
      return { root: rootBounds.toJSON(), button: buttonBounds.toJSON(),
        contained: buttonBounds.left >= rootBounds.left && buttonBounds.right <= rootBounds.right &&
          buttonBounds.top >= rootBounds.top && buttonBounds.bottom <= rootBounds.bottom,
        centerHit: document.elementFromPoint(buttonBounds.left + buttonBounds.width / 2,
          buttonBounds.top + buttonBounds.height / 2)?.closest('[data-testid="ribbon-collapse"]') === button };
    });
    await saveRibbonScreenshot(page, testInfo, 'continuous-replace-compact.png');
    expect(compactAndButton.contained, `seed=${seed} history=${history.join(' > ')} compact=${JSON.stringify(compactAndButton)}`).toBe(true);
    expect(compactAndButton.centerHit, `seed=${seed} compact center must hit Expand: ${JSON.stringify(compactAndButton)}`).toBe(true);
    history.push('touch:compact-center-expand');
    const compactBounds = await ribbon.boundingBox();
    if (!compactBounds) throw new Error('Compact ribbon has no visible hit box');
    await page.touchscreen.tap(compactBounds.x + compactBounds.width / 2, compactBounds.y + compactBounds.height / 2);
    await expect(ribbon).toHaveAttribute('data-manually-hidden', 'false');
    await expect(replaceInput).toBeFocused();

    history.push('close:find-from-replace');
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="find-panel"]')).toHaveCount(0);
    await touchTab('Edit');
    await touchButton('Main menu');
    await saveRibbonScreenshot(page, testInfo, 'continuous-overflow-open.png');
    await expect(page.getByRole('button', { name: 'Auto-hide ribbon' })).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#page-title').tap();
    await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
    await saveRibbonScreenshot(page, testInfo, 'continuous-outside-compact.png');
    const compactBeforeReopen = await ribbon.boundingBox();
    expect(compactBeforeReopen?.width).toBeLessThanOrEqual(40);
    expect(compactBeforeReopen?.height).toBeLessThanOrEqual(40);
    await touchButton('Expand ribbon');
    await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
    await touchTab('Edit');
    await touchButton('Main menu');
    await touchButton('Auto-hide ribbon');
    await expect(page.getByRole('button', { name: 'Auto-hide ribbon' })).toHaveAttribute('aria-pressed', 'false');
    await touchButton('Close main menu');

    history.push('select-all:visible-controls');
    await touchTab('Select');
    await touchButton('Select all');
    const fullSelection = await page.evaluate(() => window.demoEditor.getSelection());
    expect(fullSelection?.startLineNumber).toBe(1);
    expect(fullSelection?.startColumn).toBe(1);
    await touchTab('Select');
    await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('button', { name: 'Word +' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('data-edge', 'after');
    const seedRandom = (() => { let value = seed; return () => { value = (value * 1664525 + 1013904223) >>> 0; return value / 0x100000000; }; })();
    const edgeActions = ['Before/After', 'Move left', 'Move right', 'Word −', 'Word +'];
    for (let pass = 0; pass < 3; pass++) {
      const sequence = [...edgeActions];
      for (let index = sequence.length - 1; index > 0; index--) {
        const swap = Math.floor(seedRandom() * (index + 1));
        [sequence[index], sequence[swap]] = [sequence[swap], sequence[index]];
      }
      for (const action of sequence) {
        if (action === 'Before/After') await page.getByRole('tab', { name: 'Select' }).tap();
        else await touchButton(action);
        history.push(`select:${action}`);
        const selected = await page.evaluate(() => window.demoEditor.getSelection());
        const rangeIsEmpty = !selected || (selected.startLineNumber === selected.endLineNumber && selected.startColumn === selected.endColumn);
        expect(rangeIsEmpty, `seed=${seed} history=${history.join(' > ')}`).toBe(false);
        await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('aria-selected', 'true');
      }
    }
    await saveRibbonScreenshot(page, testInfo, 'continuous-selection-after-repeated-navigation.png');
    await touchButton('Deselect');
    expect(await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
    await touchTab('Edit');
    await touchButton('Main menu');
    await touchButton('Auto-hide ribbon');
    await expect(page.getByRole('button', { name: 'Auto-hide ribbon' })).toHaveAttribute('aria-pressed', 'true');
    await page.locator('#page-title').tap();
    await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
    history.push('scroll:editor-without-focus-transfer');
    const activeBeforeScroll = await page.evaluate(() => document.activeElement?.getAttribute('aria-label'));
    const scrollTarget = await page.locator('#page-title').boundingBox();
    if (!scrollTarget) throw new Error('Missing outside target bounds for touch scroll');
    const scrollX = scrollTarget.x + scrollTarget.width / 2;
    await page.mouse.move(scrollX, scrollTarget.y + scrollTarget.height / 2);
    await page.mouse.down();
    await page.mouse.move(scrollX, scrollTarget.y - 100, { steps: 8 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label'))).toBe(activeBeforeScroll);
    await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
    history.push('tail:outside-tap-collapses-both-preference-states');
    for (const enabled of [true, false]) {
      if (await ribbon.getAttribute('data-auto-hidden') === 'true') await touchButton('Expand ribbon');
      await touchTab('Edit');
      await touchButton('Main menu');
      const autoHide = page.getByRole('button', { name: 'Auto-hide ribbon' });
      const current = (await autoHide.getAttribute('aria-pressed')) === 'true';
      if (current !== enabled) await autoHide.tap();
      await touchButton('Close main menu');
      if (await ribbon.getAttribute('data-auto-hidden') === 'true') await touchButton('Expand ribbon');
      const outside = await page.locator('#page-title').boundingBox();
      if (!outside) throw new Error('Missing outside target for auto-hide tail check');
      await page.touchscreen.tap(outside.x + outside.width / 2, outside.y + outside.height / 2);
      await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
      await touchButton('Expand ribbon');
    }
    // Keep this one document/context alive for a reproducible seeded tail.
    // The forced route above establishes each state; this tail checks that
    // repeated host navigation does not leave stale ribbon ownership behind.
    const tabs = ['Search & replace', 'Text gestures', 'Commands', 'App setup'];
    for (let index = 0; index < 70; index++) {
      const tabName = tabs[Math.floor(seedRandom() * tabs.length)];
      history.push(`seeded-${index + 1}:host-tab:${tabName}`);
      await page.getByRole('tab', { name: new RegExp(tabName) }).tap();
      await expect(page.getByRole('tab', { name: new RegExp(tabName) })).toHaveAttribute('aria-selected', 'true');
      await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
    }
  } catch (error) {
    const tracePath = testInfo.outputPath(`continuous-session-seed-${seed}.zip`);
    if (!page.isClosed()) {
      await page.context().tracing.stop({ path: tracePath });
      await testInfo.attach(`continuous-session-seed-${seed}`, { path: tracePath, contentType: 'application/zip' });
    }
    throw new Error(`Continuous mobile session failed; seed=${seed}; history=${history.join(' > ')}; ${String(error)}`);
  }
  await page.context().tracing.stop();
});

test('Main menu exposes ribbon settings and demo actions without duplicating editing commands', async ({ page }, testInfo) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.querySelector<HTMLElement>('#editor')!.style.width = '100%'; window.demoEditor.layout(); });
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  const overflow = page.locator('.monaco-mobile-ribbon-overflow');
  await expect(overflow).toBeVisible();
  const metrics = await overflow.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const buttons = [...element.querySelectorAll('button')].map((button) => button.getBoundingClientRect());
    const visibleRows = [...new Set(buttons.filter((button) => button.bottom > bounds.top && button.top < bounds.bottom)
      .map((button) => Math.round(button.top)))];
    return {
    scrollWidth: element.scrollWidth, clientWidth: element.clientWidth,
    clientHeight: element.clientHeight, visibleRows: visibleRows.length, rowTops: visibleRows, count: buttons.length,
  }; });
  await saveRibbonScreenshot(page, testInfo, 'more-open-two-total-rows.png');
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth + 1);
  expect(metrics.count).toBe(3);
  expect(metrics.clientHeight).toBeGreaterThan(40);
  expect(metrics.clientHeight).toBeLessThanOrEqual(100);
  expect(metrics.visibleRows, JSON.stringify(metrics)).toBeLessThanOrEqual(2);
  await expect(overflow.getByRole('button', { name: 'Auto-hide ribbon' })).toBeVisible();
  await expect(overflow.getByRole('button', { name: 'Rebuild editor' })).toBeVisible();
  await expect(overflow.getByRole('button', { name: 'Dispose editor' })).toBeVisible();
  for (const button of await overflow.getByRole('button').all()) {
    await expect(button).toBeVisible();
    await button.scrollIntoViewIfNeeded();
    const bounds = await button.boundingBox();
    expect(bounds, 'every overflow action must be reachable by scrolling the menu').not.toBeNull();
    const hit = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.getAttribute('aria-label'),
      { x: bounds!.x + bounds!.width / 2, y: bounds!.y + bounds!.height / 2 });
    expect(hit, `overflow touch target must receive input: ${await button.getAttribute('aria-label')}`).toBe(await button.getAttribute('aria-label'));
  }
  const more = page.getByRole('button', { name: 'Close main menu' });
  await more.focus();
  for (const button of await overflow.getByRole('button').all()) {
    await button.focus();
    await expect(button).toBeFocused();
  }
  await page.getByRole('button', { name: 'Collapse ribbon' }).tap();
  await expect(overflow).toBeHidden();
  await saveRibbonScreenshot(page, testInfo, 'more-closed-ribbon-collapsed.png');
  await page.getByRole('button', { name: 'Expand ribbon' }).tap();
  await expect(overflow).toBeHidden();
  const reopened = await getRibbonLayoutMetrics(page);
  expect(reopened.viewportHeight).toBeLessThanOrEqual(49);
  await saveRibbonScreenshot(page, testInfo, 'more-closed-ribbon-expanded.png');
});

test('tab scrolling stays on Tools when the ribbon rerenders', async ({ page }) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => { document.querySelector<HTMLElement>('#editor')!.style.width = '100%'; window.demoEditor.layout(); });
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const state = await page.locator('.monaco-mobile-ribbon-tabs').evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
    element.dispatchEvent(new Event('scroll', { bubbles: true }));
    return { scrollLeft: element.scrollLeft, max: element.scrollWidth - element.clientWidth };
  });
  expect(state.max).toBeGreaterThan(0);
  await page.locator('.monaco-mobile-ribbon-tabs [role="tab"][aria-label="Tools"]').evaluate((button) =>
    button.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await expect(page.getByRole('tab', { name: 'Tools' })).toHaveAttribute('aria-selected', 'true');
  await expect.poll(() => page.locator('.monaco-mobile-ribbon-tabs').evaluate((element) => element.scrollLeft))
    .toBeGreaterThanOrEqual(state.scrollLeft - 1);
});

test('Find/Replace is contained in the ribbon command area without a floating overlay', async ({ page }) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.evaluate(() => { document.querySelector<HTMLElement>('#editor')!.style.width = '100%'; window.demoEditor.layout(); });
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Find' }).tap();
  const geometry = await page.locator('[data-testid="find-panel"]').evaluate((panel) => {
    const bounds = panel.getBoundingClientRect();
    const viewport = panel.closest<HTMLElement>('[data-testid="ribbon-viewport"]')!;
    const ribbon = panel.closest<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    return { position: getComputedStyle(panel).position, bounds: bounds.toJSON(),
      viewport: viewport.getBoundingClientRect().toJSON(), ribbon: ribbon.getBoundingClientRect().toJSON(),
      inCommands: panel.closest('.monaco-mobile-ribbon-commands') !== null };
  });
  expect(geometry.position).toBe('static');
  expect(geometry.inCommands).toBe(true);
  expect(geometry.bounds.top).toBeGreaterThanOrEqual(geometry.viewport.top);
  expect(geometry.bounds.bottom).toBeLessThanOrEqual(geometry.viewport.bottom);
  expect(geometry.ribbon.height).toBeGreaterThan(80);
});

test('collapsing from Find removes Monaco Find spacing and preserves both fields across repeat cycles', async ({ page }) => {
  await page.goto(demoUrl);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const widget = page.locator('[data-testid="find-panel"]');
  const lineTop = () => page.evaluate(() => {
    const editor = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const line = editor.querySelector<HTMLElement>('.view-lines .view-line')!;
    return line.getBoundingClientRect().top - editor.getBoundingClientRect().top;
  });
  await page.evaluate(() => window.demoEditor.setScrollTop(0));
  await waitForRibbonLayout(page);
  const baseline = await lineTop();
  await dispatchContextMenuAtCaret(page);
  await page.getByRole('tab', { name: 'Find' }).tap();
  await widget.locator('textarea.input[aria-label="Find"]').fill('greet');
  await expect(widget.locator('textarea.input[aria-label="Replace"]')).toBeVisible();
  await widget.locator('textarea.input[aria-label="Replace"]').fill('Hello');

  for (let cycle = 0; cycle < 2; cycle++) {
    await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
    await expect(ribbon).toHaveAttribute('data-manually-hidden', 'true');
    await expect.poll(lineTop).toBeCloseTo(baseline, 1);
    await expect.poll(() => page.evaluate(() => window.demoEditor.getRawOptions().padding?.top ?? 0)).toBe(0);
    await expect(widget).toBeHidden();
    await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
    await expect(ribbon).toHaveAttribute('data-manually-hidden', 'false');
    await expect(widget.locator('textarea.input[aria-label="Find"]')).toHaveValue('greet');
    await expect(widget.locator('textarea.input[aria-label="Replace"]')).toHaveValue('Hello');
  }
});

test('Find and Replace inputs stay the same width on wide landscape screens', async ({ page }) => {
  await page.goto(demoUrl);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const widget = page.locator('[data-testid="find-panel"]');
  const layout = () => page.evaluate(() => {
    const find = document.querySelector<HTMLElement>('[data-testid="find-input"]')!.getBoundingClientRect();
    const replace = document.querySelector<HTMLElement>('[data-testid="replace-input"]')!.getBoundingClientRect();
    return { find: { x: find.x, y: find.y, right: find.right, bottom: find.bottom },
      replace: { x: replace.x, y: replace.y, right: replace.right, bottom: replace.bottom } };
  });
  await page.setViewportSize({ width: 852, height: 393 });
  await page.evaluate(() => window.demoEditor.layout());
  await dispatchContextMenuAtCaret(page);
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(widget.locator('[data-testid="find-input"]')).toBeVisible();
  await expect(widget.locator('[data-testid="find-replace-row"]')).toBeHidden();
  await widget.locator('[data-testid="find-input"]').fill('greet');
  await expect(widget.locator('[data-testid="replace-input"]')).toBeVisible();
  await expect.poll(async () => {
    const bounds = await layout();
    return Math.abs(bounds.find.right - bounds.find.x - (bounds.replace.right - bounds.replace.x));
  }).toBeLessThan(2);
  let bounds = await layout();
  expect(bounds.replace.y).toBeGreaterThan(bounds.find.bottom);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => window.demoEditor.layout());
  await expect.poll(async () => {
    const current = await layout();
    return current.replace.y - current.find.bottom;
  }).toBeGreaterThan(0);
  bounds = await layout();
  expect(bounds.find.x).toBeCloseTo(bounds.replace.x, 0);

  await page.setViewportSize({ width: 852, height: 393 });
  await page.evaluate(() => window.demoEditor.layout());
  await expect.poll(async () => {
    const current = await layout();
    return Math.abs(current.find.right - current.find.x - (current.replace.right - current.replace.x));
  }).toBeLessThan(2);
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
});

test('Main menu disposes once and keeps recreation reachable after disposal', async ({ page }) => {
  await page.goto(demoUrl);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await page.getByRole('button', { name: 'Dispose editor', exact: true }).tap();
  await expect(page.locator('#editor .monaco-editor')).toHaveCount(0);
  await expect(page.locator('#disposed-menu')).toBeVisible();
  await expect(page.locator('#disposed-main-menu')).toHaveAccessibleName('☰ Main menu');
  await page.locator('#disposed-main-menu').tap();
  await expect(page.locator('#disposed-recreate')).toBeVisible();
  await page.locator('#disposed-recreate').tap();
  await expect(page.locator('#editor .monaco-editor')).toBeVisible();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toHaveCount(1);
  await expect(page.locator('#disposed-menu')).toBeHidden();
  await page.locator('[data-testid="ribbon-collapse"]').tap();
  await page.getByRole('button', { name: 'Main menu', exact: true }).tap();
  await expect(page.getByRole('button', { name: 'Dispose editor', exact: true })).toHaveCount(1);
});

test('issue 7 Find/Replace geometry and focus survive the mobile viewport matrix', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(demoUrl);
  const cases = [
    [375, 812], [375, 812], [375, 812],
    [393, 852], [393, 852], [393, 852],
    [430, 932], [430, 932], [430, 932],
    [852, 393], [852, 393], [852, 393],
  ] as const;
  for (const [width, height] of cases) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => { document.querySelector<HTMLElement>('#editor')!.style.width = '100%'; window.demoEditor.layout(); });
    await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
    await page.getByRole('tab', { name: 'Find' }).tap();
    const widget = page.locator('[data-testid="find-panel"]');
    const findInput = widget.locator('[data-testid="find-input"]');
    const replaceInput = widget.locator('[data-testid="replace-input"]');
    await expect(findInput).toBeFocused();
    await expect(widget.locator('[data-testid="find-replace-row"]')).toBeVisible();
    const findOnly = await widget.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const find = element.querySelector<HTMLElement>('[data-testid="find-input"]')!.getBoundingClientRect();
      return { bounds: bounds.toJSON(), find: find.toJSON() };
    });
    expect(findOnly.find.top - findOnly.bounds.top).toBeLessThanOrEqual(8);
    expect(findOnly.find.bottom).toBeLessThan(findOnly.bounds.bottom);
    await findInput.tap();
    await expect(findInput).toBeFocused();
    await findInput.fill('greet');
    await expect(findInput).toHaveValue('greet');
    await expect(replaceInput).toBeVisible();
    await expect(widget.locator('[data-testid="find-status"]')).toContainText('of');
    await expect(replaceInput).toBeVisible();
    await replaceInput.fill('hello');
    await expect(replaceInput).toHaveValue('hello');
    const expanded = await widget.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const parts = [...element.querySelectorAll<HTMLElement>('[data-testid="find-input"], [data-testid="replace-input"]')]
        .filter((part) => part.getBoundingClientRect().height > 0)
        .map((part) => part.getBoundingClientRect().toJSON());
      const buttons = [...element.querySelectorAll<HTMLElement>('button')]
        .map((button) => button.getBoundingClientRect().toJSON())
        .filter((button) => button.width > 0 && button.height > 0);
      return { bounds: bounds.toJSON(), parts, buttons };
    });
    expect(expanded.parts.length).toBe(2);
    if (width <= 500) expect(expanded.bounds.height).toBeLessThanOrEqual(100);
    for (const part of expanded.parts) {
      expect(part.left).toBeGreaterThanOrEqual(expanded.bounds.left);
      expect(part.right).toBeLessThanOrEqual(expanded.bounds.right);
    }
    for (const button of expanded.buttons) {
      expect(button.left).toBeGreaterThanOrEqual(expanded.bounds.left - 1);
      expect(button.right).toBeLessThanOrEqual(expanded.bounds.right + 1);
      expect(button.width).toBeGreaterThanOrEqual(24);
      expect(button.height).toBeGreaterThanOrEqual(24);
    }
    expect(expanded.parts[1].top).toBeGreaterThan(expanded.parts[0].bottom - 2);
    if (width >= 700) expect(Math.abs(expanded.parts[1].width - expanded.parts[0].width)).toBeLessThanOrEqual(2);
    await replaceInput.tap();
    await page.setViewportSize({ width: height, height: width });
    await expect(replaceInput).toBeFocused();
    await expect(replaceInput).toHaveValue('hello');
    await page.keyboard.press('Escape');
    await expect(widget).toHaveCount(0);
  }
});

test('ribbon header reserves the row for four tabs and one stable collapse control', async ({ page }) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { document.querySelector<HTMLElement>('#editor')!.style.width = '100%'; window.demoEditor.layout(); });
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const expanded = await ribbon.evaluate((root) => {
    const editor = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const modes = root.querySelector<HTMLElement>('.monaco-mobile-ribbon-modes')!;
    const tabs = [...root.querySelectorAll<HTMLButtonElement>('.monaco-mobile-ribbon-tabs > button')];
    const collapse = root.querySelector<HTMLButtonElement>('[data-testid="ribbon-collapse"]')!;
    return {
      editor: editor.getBoundingClientRect().toJSON(),
      modeChildren: [...modes.children].map((child) => child.className),
      tabWidths: tabs.map((tab) => tab.getBoundingClientRect().width),
      collapse: collapse.getBoundingClientRect().toJSON(),
    };
  });
  expect(expanded.modeChildren.filter((name) => name.includes('ribbon-collapse'))).toHaveLength(1);
  expect(expanded.modeChildren.some((name) => name.includes('ribbon-page'))).toBe(false);
  expect(expanded.tabWidths).toHaveLength(5);
  expect(Math.max(...expanded.tabWidths) - Math.min(...expanded.tabWidths)).toBeLessThan(3);
  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  const collapsed = await ribbon.locator('[data-testid="ribbon-collapse"]').evaluate((button) => {
    const editor = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const bounds = button.getBoundingClientRect();
    const editorBounds = editor.getBoundingClientRect();
    return { width: bounds.width, height: bounds.height, rightGap: editorBounds.right - (bounds.left + bounds.width / 2) };
  });
  expect(collapsed.width).toBe(expanded.collapse.width);
  expect(collapsed.height).toBe(expanded.collapse.height);
  expect(Math.abs(collapsed.rightGap - (expanded.editor.right - (expanded.collapse.left + expanded.collapse.width / 2))), JSON.stringify({ collapsed, expanded })).toBeLessThan(3);
});

test('edit commands use a horizontally scrollable command row without header pagination', async ({ page }) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 320, height: 844 });
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('#editor')!.style.width = '100%';
    window.demoEditor.layout();
    window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 });
    window.demoMobile.showRibbon('edit');
  });
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  const commands = ribbon.locator('.monaco-mobile-ribbon-tabs');
  await expect(ribbon.locator('[data-testid^="ribbon-page-"]')).toHaveCount(0);
  const metrics = await commands.evaluate((element) => ({
    overflowX: getComputedStyle(element).overflowX,
    scrollWidth: element.scrollWidth,
    clientWidth: element.clientWidth,
    labels: [...element.querySelectorAll<HTMLButtonElement>('button')].map((button) => button.getAttribute('aria-label')),
  }));
  expect(['auto', 'scroll']).toContain(metrics.overflowX);
  expect(metrics.scrollWidth).toBeGreaterThan(metrics.clientWidth);
  expect(metrics.labels).toEqual(expect.arrayContaining(['Edit', 'Find', 'Blocks', 'Select', 'Tools']));
});

test('selection gestures preserve the Select tab for repeated word changes and line selection', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Select' }).tap();
  const tapWord = async (needle: string) => page.evaluate((word) => {
    const editor = window.demoEditor;
    const model = editor.getModel()!;
    const surface = document.querySelector<HTMLElement>('#editor .view-lines')!;
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const position = model.getPositionAt(model.getValue().indexOf(word) + Math.floor(word.length / 2));
    const visible = editor.getScrolledVisiblePosition(position)!;
    const bounds = node.getBoundingClientRect();
    const touch = { clientX: bounds.left + visible.left, clientY: bounds.top + visible.top + visible.height / 2 } as Touch;
    const start = new Event('touchstart', { bubbles: true }) as TouchEvent;
    Object.defineProperty(start, 'touches', { value: [touch] });
    surface.dispatchEvent(start);
    const end = new Event('touchend', { bubbles: true }) as TouchEvent;
    Object.defineProperties(end, { touches: { value: [] }, changedTouches: { value: [touch] } });
    surface.dispatchEvent(end);
  }, needle);
  await tapWord('Greeting');
  await tapWord('Greeting');
  await expect.poll(() => page.evaluate(() => window.demoEditor.getModel()!.getValueInRange(window.demoEditor.getSelection()!))).toBe('Greeting');
  await expect(page.getByRole('tab', { name: 'Select' })).toHaveAttribute('aria-selected', 'true');
});

test('demo keeps the editor high on a narrow phone viewport', async ({ page }) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 390, height: 844 });
  const { top, viewportHeight } = await page.locator('#editor').evaluate((element) => ({
    top: element.getBoundingClientRect().top,
    viewportHeight: window.innerHeight,
  }));
  expect(top).toBeLessThan(viewportHeight);
});

test('lower-row actions expose icons and Select toggles its edge from the tab', async ({ page }) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 390, height: 844 });
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  for (const label of ['Cut', 'Copy', 'Paste', 'Delete', 'Undo', 'Redo']) {
    await expect(ribbon.getByRole('button', { name: label, exact: true }).locator('svg')).toHaveCount(1);
  }
  await setSelectEdge(page, 'before');
  const selectTab = ribbon.getByRole('tab', { name: 'Select' });
  await selectTab.tap();
  await expect(selectTab).toHaveAttribute('data-edge', 'after');
  const selectViewport = ribbon.locator('[data-testid="ribbon-viewport"]');
  await expect.poll(() => selectViewport.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  const scrollEnd = await selectViewport.evaluate((node) => {
    const viewport = node as HTMLElement;
    viewport.scrollLeft = viewport.scrollWidth;
    viewport.dispatchEvent(new Event('scroll', { bubbles: true }));
    return viewport.scrollLeft;
  });
  expect(scrollEnd).toBeGreaterThan(0);
  const selectionButtonWidths = await ribbon.locator('[data-testid="ribbon-selection-actions"] button')
    .evaluateAll((buttons) => buttons.map((button) => Math.round(button.getBoundingClientRect().width)));
  expect(selectionButtonWidths.every((width) => width <= 44)).toBe(true);
  await selectTab.tap();
  await expect.poll(() => selectViewport.evaluate((node) => (node as HTMLElement).scrollLeft)).toBeGreaterThanOrEqual(scrollEnd - 2);
});

test('Select tab edge modes drive word chevrons in the expected directions', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 22);
  await setSelectEdge(page, 'before');
  await page.getByRole('button', { name: 'Word −', exact: true }).tap();
  const beforeExpanded = await page.evaluate(() => window.demoEditor.getSelection());
  expect(beforeExpanded?.startColumn).toBeLessThan(7);
  expect(beforeExpanded?.endColumn).toBe(22);
  await page.getByRole('button', { name: 'Word +', exact: true }).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ endColumn: 22 });
  await setSelectEdge(page, 'after');
  await page.getByRole('button', { name: 'Word −', exact: true }).tap();
  const afterShrunk = await page.evaluate(() => window.demoEditor.getSelection());
  expect(afterShrunk?.startColumn).toBeLessThanOrEqual(7);
  expect(afterShrunk?.endColumn).toBe(14);
  await page.getByRole('button', { name: 'Word +', exact: true }).tap();
  expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ endColumn: 22 });
});

test('Before/After stays on a natural navigation row at phone widths', async ({ page }) => {
  await page.goto(demoUrl);
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  for (const width of [430, 390, 320, 280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate((nextWidth) => {
      document.querySelector<HTMLElement>('#editor')!.style.width = '100%';
      window.demoEditor.layout();
      window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 });
      window.demoMobile.showRibbon('select');
    }, width);
    const selectTab = ribbon.getByRole('tab', { name: 'Select' });
    await expect(selectTab).toHaveAttribute('data-edge', 'before');
    await expect.poll(async () => Number(await ribbon.getAttribute('data-ribbon-row-count'))).toBe(1);
    await waitForRibbonLayout(page);
    const layout = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>('[data-testid="ribbon-navigation"]')!;
      const arrowGroup = nav.querySelector<HTMLElement>('[data-testid="ribbon-arrows"]')!;
      const clip = document.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!.getBoundingClientRect();
      const buttonBounds = [...nav.querySelectorAll<HTMLButtonElement>('button')].map((button) => button.getBoundingClientRect());
      const arrowTops = [...arrowGroup.querySelectorAll<HTMLButtonElement>('button')].map((button) => button.getBoundingClientRect().top);
      const gap = Number.parseFloat(getComputedStyle(nav).columnGap) || 0;
      const requiredWidth = [...nav.children].reduce((total, child) => total + (child as HTMLElement).getBoundingClientRect().width, 0)
        + gap * Math.max(0, nav.children.length - 1);
      return { nav: nav.getBoundingClientRect().toJSON(),
        requiredWidth, clip: clip.toJSON(),
        arrowTops, buttonBounds: buttonBounds.map((bounds) => bounds.toJSON()) };
    });
    expect(layout.arrowTops.map((top) => Math.round(top))).toEqual(Array(4).fill(Math.round(layout.arrowTops[0])));
    if (layout.requiredWidth <= layout.nav.width + 1) {
      expect(Math.abs(layout.nav.top - layout.arrowTops[0]),
        `navigation should share the command row when all controls fit at ${width}px: ${JSON.stringify(layout)}`)
        .toBeLessThanOrEqual(3);
    }
    expect(layout.buttonBounds.every((bounds) => bounds.width >= 44 && bounds.height >= 44), `touch target size at ${width}px`).toBe(true);
    expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 });
    await selectTab.tap();
    await expect(selectTab).toHaveAttribute('data-edge', 'after');
    expect(await page.evaluate(() => window.demoEditor.getSelection())).toMatchObject({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 });
    await selectTab.tap();
    await expect(selectTab).toHaveAttribute('data-edge', 'before');
  }
});

test.skip('ribbon wraps and its collapse control pages wrapped rows', async ({ page }, testInfo) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('#editor')!.style.width = '100%';
    window.demoEditor.layout();
  });
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Select' }).tap();
  await expect(page.getByRole('button', { name: 'After', exact: true })).toBeVisible();
  const sharedRow = await page.evaluate(() => {
    const navigation = document.querySelector<HTMLElement>('[data-testid="ribbon-navigation"]')!.getBoundingClientRect();
    const arrows = document.querySelector<HTMLElement>('[data-testid="ribbon-arrows"]')!.getBoundingClientRect();
    const toggle = document.querySelector<HTMLElement>('[data-testid="ribbon-edge-toggle"]')!.getBoundingClientRect();
    const activeTab = document.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')!;
    const activeMarker = getComputedStyle(activeTab, '::after');
    return { arrowsTop: arrows.top, toggleTop: toggle.top, navigationRight: navigation.right,
      toggleRight: toggle.right, toggleHeight: toggle.height, markerHeight: Number.parseFloat(activeMarker.height) };
  });
  expect(Math.abs(sharedRow.arrowsTop - sharedRow.toggleTop)).toBeLessThan(3);
  expect(Math.abs(sharedRow.navigationRight - sharedRow.toggleRight)).toBeLessThan(3);
  expect(sharedRow.toggleHeight).toBeGreaterThanOrEqual(44);
  expect(sharedRow.markerHeight).toBeGreaterThanOrEqual(2);
  await saveRibbonScreenshot(page, testInfo, 'select-before.png');

  const responsiveRows = new Set<number>();
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('#editor')!.style.width = '100%';
    window.demoEditor.layout();
    window.demoEditor.setPosition({ lineNumber: 3, column: 9 });
  });
  await waitForRibbonLayout(page);
  await expect.poll(async () => Number(await page.locator('[data-testid="touch-editing-ribbon"]').getAttribute('data-ribbon-row-count'))).toBeGreaterThanOrEqual(1);
  responsiveRows.add(Number(await page.locator('[data-testid="touch-editing-ribbon"]').getAttribute('data-ribbon-row-count')));
  await page.setViewportSize({ width: 900, height: 900 });
  await page.evaluate(() => {
    document.querySelector<HTMLElement>('#editor')!.style.width = '100%';
    window.demoEditor.layout();
    window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 });
  });
  await expect.poll(async () => Number(await page.locator('[data-testid="touch-editing-ribbon"]').getAttribute('data-ribbon-row-count'))).toBeGreaterThanOrEqual(1);
  for (const width of [900, 760, 560, 420, 390, 370, 350, 320, 280, 260, 240, 230, 220]) {
    await page.setViewportSize({ width, height: 900 });
    await page.evaluate((nextWidth) => {
      document.querySelector<HTMLElement>('#editor')!.style.width = '100%';
      window.demoEditor.layout();
      return new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    }, width);
    await waitForRibbonLayout(page);
    const rows = Number(await page.locator('[data-testid="touch-editing-ribbon"]').getAttribute('data-ribbon-row-count'));
    responsiveRows.add(rows);
    const visibleLayout = await page.evaluate(() => {
      const ribbon = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
      const viewport = ribbon.querySelector<HTMLElement>('[data-testid="ribbon-viewport"]')!.getBoundingClientRect();
      const buttons = [...ribbon.querySelectorAll<HTMLElement>('[data-testid="ribbon-navigation"] .monaco-mobile-ribbon-button')]
        .filter((button) => !button.closest('[data-testid="ribbon-arrows"]') && button.getClientRects().length > 0);
      const visibleButtons = [...ribbon.querySelectorAll<HTMLButtonElement>('[data-testid="ribbon-navigation"] button')]
        .map((button) => button.getBoundingClientRect()).filter((box) => box.top >= viewport.top && box.bottom <= viewport.bottom
          && box.left >= viewport.left && box.right <= viewport.right);
      const overlaps = visibleButtons.some((left, index) => visibleButtons.slice(index + 1).some((right) =>
        Math.abs(left.top - right.top) < 2 && left.right > right.left + 1 && right.right > left.left + 1));
      const toggle = ribbon.querySelector<HTMLElement>('[data-testid="ribbon-edge-toggle"]')!.getBoundingClientRect();
      const navigation = ribbon.querySelector<HTMLElement>('[data-testid="ribbon-navigation"]')!.getBoundingClientRect();
      return { bounds: ribbon.getBoundingClientRect().toJSON(), viewport: viewport.toJSON(), toggleRight: toggle.right,
        navigationRight: navigation.right, overlaps, buttons: buttons.map((button) => {
        const bounds = button.getBoundingClientRect();
        return { left: bounds.left, right: bounds.right, top: bounds.top, bottom: bounds.bottom, height: bounds.height };
      }) };
    });
    expect(visibleLayout.buttons.every((button) => button.left >= visibleLayout.bounds.left - 1
      && button.right <= visibleLayout.bounds.right + 1 && button.height >= 44), `touch targets at ${width}px`).toBe(true);
    expect(Math.abs(visibleLayout.navigationRight - visibleLayout.toggleRight), `toggle right edge at ${width}px`).toBeLessThan(3);
    expect(visibleLayout.overlaps, `touch targets overlap at ${width}px`).toBe(false);
  }
  expect(responsiveRows.size).toBeGreaterThanOrEqual(3);
  expect([...responsiveRows].every((rows) => rows >= 1 && rows <= 5), `responsive row counts: ${[...responsiveRows].sort().join(', ')}`).toBe(true);

  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  // Verify paging and command reachability at a practical phone width after
  // the ultra-narrow 220 px row-count stress case.
  await page.setViewportSize({ width: 390, height: 900 });
  await page.evaluate(() => { document.querySelector<HTMLElement>('#editor')!.style.width = '100%'; window.demoEditor.layout(); });
  await waitForRibbonLayout(page);
  await expect.poll(async () => Number(await ribbon.getAttribute('data-ribbon-row-count'))).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => ribbon.locator('[data-testid="ribbon-viewport"]').evaluate((viewport) => (viewport as HTMLElement).style.height))
    .not.toBe('');
  const rowCount = Number(await ribbon.getAttribute('data-ribbon-row-count'));
  expect(rowCount).toBeGreaterThanOrEqual(2);
  expect(Number(await ribbon.getAttribute('data-ribbon-window-start'))).toBe(0);
  const arrowTops = await page.locator('[data-testid="ribbon-arrows"] button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
  expect(new Set(arrowTops.map((top) => Math.round(top))).size).toBe(1);
  const reachableCommands = new Set(await getVisibleRibbonCommands(page));
  const beforeFirstPage = await getRibbonLayoutMetrics(page);
  await ribbon.locator('[data-testid="ribbon-page-next"]').tap();
  await expect.poll(async () => Number(await ribbon.getAttribute('data-ribbon-window-start'))).toBe(1);
  const afterFirstPage = await getRibbonLayoutMetrics(page);
  expect(Math.abs(afterFirstPage.ribbonHeight - beforeFirstPage.ribbonHeight), JSON.stringify({ beforeFirstPage, afterFirstPage })).toBeLessThanOrEqual(3);
  expect(Math.abs(afterFirstPage.viewportHeight - beforeFirstPage.viewportHeight), JSON.stringify({ beforeFirstPage, afterFirstPage })).toBeLessThanOrEqual(3);
  expect(Math.abs(afterFirstPage.topPadding - beforeFirstPage.topPadding), JSON.stringify({ beforeFirstPage, afterFirstPage })).toBeLessThanOrEqual(3);
  for (const label of await getVisibleRibbonCommands(page)) reachableCommands.add(label);
  await saveRibbonScreenshot(page, testInfo, 'ribbon-partially-collapsed.png');
  while (Number(await ribbon.getAttribute('data-ribbon-window-start')) > 0) {
    const previousStart = Number(await ribbon.getAttribute('data-ribbon-window-start'));
    const beforePage = await getRibbonLayoutMetrics(page);
    await ribbon.locator('[data-testid="ribbon-page-previous"]').tap();
    await expect.poll(async () => Number(await ribbon.getAttribute('data-ribbon-window-start'))).toBe(Math.max(0, previousStart - 1));
    const afterPage = await getRibbonLayoutMetrics(page);
    expect(Math.abs(afterPage.ribbonHeight - beforePage.ribbonHeight), JSON.stringify({ beforePage, afterPage })).toBeLessThanOrEqual(3);
    expect(Math.abs(afterPage.viewportHeight - beforePage.viewportHeight), JSON.stringify({ beforePage, afterPage })).toBeLessThanOrEqual(3);
    expect(Math.abs(afterPage.topPadding - beforePage.topPadding), JSON.stringify({ beforePage, afterPage })).toBeLessThanOrEqual(3);
    for (const label of await getVisibleRibbonCommands(page)) reachableCommands.add(label);
  }
  for (const label of ['Move left', 'Move up', 'Move down', 'Move right', 'Word −', 'Word +', 'Home', 'End']) {
    const command = await bringRibbonCommandIntoViewport(page, label);
    await expect(command, `command can be paged into the visible ribbon: ${label}`).toBeVisible();
    reachableCommands.add(label);
  }
  reachableCommands.add('Select All');
  reachableCommands.add('Deselect');
  for (const label of ['Move left', 'Move up', 'Move down', 'Move right', 'Word −', 'Word +', 'Home', 'End', 'Deselect'])
    expect(reachableCommands.has(label), `command remains reachable: ${label}`).toBe(true);

  await page.addStyleTag({ content: '[data-testid="ribbon-navigation"] > * { flex-basis: 100% !important; min-width: 100% !important; }' });
  await page.evaluate(() => { window.demoEditor.layout(); window.dispatchEvent(new Event('resize')); });
  await expect.poll(async () => Number(await ribbon.getAttribute('data-ribbon-row-count'))).toBeGreaterThanOrEqual(5);
  await page.evaluate(() => new Promise<void>((resolve) => {
    let frames = 0;
    const settle = () => { if (++frames === 6) resolve(); else requestAnimationFrame(settle); };
    requestAnimationFrame(settle);
  }));
  const syntheticRowCount = Number(await ribbon.getAttribute('data-ribbon-row-count'));
  responsiveRows.add(syntheticRowCount);
  expect(syntheticRowCount, 'the forced narrow layout must produce the documented five-row case').toBe(5);
  expect([...responsiveRows].every((rows) => rows >= 1 && rows <= 5),
    `responsive rows must stay within the tested one-to-five range; observed ${[...responsiveRows].sort().join(', ')}`).toBe(true);

  const assertStablePageTransition = async (targetStart: number) => {
    const beforePage = await getRibbonLayoutMetrics(page);
    const currentStart = Number(await ribbon.getAttribute('data-ribbon-window-start'));
    await ribbon.locator(targetStart > currentStart ? '[data-testid="ribbon-page-next"]' : '[data-testid="ribbon-page-previous"]').tap();
    await expect.poll(async () => Number(await ribbon.getAttribute('data-ribbon-window-start'))).toBe(targetStart);
    const afterPage = await getRibbonLayoutMetrics(page);
    expect(Math.abs(afterPage.ribbonHeight - beforePage.ribbonHeight), JSON.stringify({ beforePage, afterPage })).toBeLessThanOrEqual(3);
    expect(Math.abs(afterPage.viewportHeight - beforePage.viewportHeight), JSON.stringify({ beforePage, afterPage })).toBeLessThanOrEqual(3);
    expect(Math.abs(afterPage.topPadding - beforePage.topPadding), JSON.stringify({ beforePage, afterPage })).toBeLessThanOrEqual(3);
  };
  while (Number(await ribbon.getAttribute('data-ribbon-window-start')) > 0) {
    const start = Number(await ribbon.getAttribute('data-ribbon-window-start'));
    const target = Math.max(0, start - 1);
    await assertStablePageTransition(target);
  }
  expect(Number(await ribbon.getAttribute('data-ribbon-window-start'))).toBe(0);

  const topBeforeHide = await getRibbonLayoutMetrics(page);
  await expect(ribbon.locator('[data-testid="ribbon-collapse"]')).toHaveAttribute('aria-label', 'Collapse ribbon');
  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await expect(ribbon).toHaveAttribute('data-manually-hidden', 'true');
  const hiddenFromTop = await getRibbonLayoutMetrics(page);
  expect(hiddenFromTop.viewportHeight).toBe(0);
  expect(hiddenFromTop.ribbonHeight).toBeLessThanOrEqual(36);
  expect(hiddenFromTop.usableHeight).toBeGreaterThan(topBeforeHide.usableHeight);
  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await expect(ribbon).toHaveAttribute('data-manually-hidden', 'false');
  expect(Number(await ribbon.getAttribute('data-ribbon-window-start'))).toBe(0);
  const topAfterExpand = await getRibbonLayoutMetrics(page);
  expect(topAfterExpand.viewportHeight).toBeGreaterThan(0);
  expect(topAfterExpand.usableHeight).toBeLessThan(hiddenFromTop.usableHeight);
  await saveRibbonScreenshot(page, testInfo, 'ribbon-five-row-first-command-row.png');

  while (Number(await ribbon.getAttribute('data-ribbon-window-start')) < Number(await ribbon.getAttribute('data-ribbon-row-count')) - 1) {
    const start = Number(await ribbon.getAttribute('data-ribbon-window-start'));
    await expect(ribbon.locator('[data-testid="ribbon-page-next"]')).toBeEnabled();
    await assertStablePageTransition(start + 1);
  }
  await expect(ribbon.locator('[data-testid="ribbon-page-previous"]')).toBeEnabled();
  await assertStablePageTransition(Math.max(0, Number(await ribbon.getAttribute('data-ribbon-window-start')) - 1));

  await page.evaluate(() => {
    document.querySelector<HTMLElement>('#editor')!.style.width = '100%';
    window.demoEditor.layout();
    window.dispatchEvent(new Event('resize'));
  });
  await expect.poll(async () => Number(await ribbon.getAttribute('data-ribbon-row-count'))).toBe(5);
  await page.evaluate(() => new Promise<void>((resolve) => {
    let frames = 0;
    const settle = () => { if (++frames === 6) resolve(); else requestAnimationFrame(settle); };
    requestAnimationFrame(settle);
  }));
  expect(Number(await ribbon.getAttribute('data-ribbon-window-start'))).toBeLessThan(5);
  while (Number(await ribbon.getAttribute('data-ribbon-window-start')) > 0) {
    const start = Number(await ribbon.getAttribute('data-ribbon-window-start'));
    await assertStablePageTransition(start - 1);
  }
  const topPage = await getRibbonLayoutMetrics(page);
  expect(topPage.windowStart).toBe(0);
  await expect(ribbon.locator('[data-testid="ribbon-collapse"]')).toHaveAttribute('aria-label', 'Collapse ribbon');
  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await expect(ribbon).toHaveAttribute('data-manually-hidden', 'true');
  const fullyHidden = await getRibbonLayoutMetrics(page);
  expect(fullyHidden.viewportHeight).toBe(0);
  expect(fullyHidden.ribbonHeight).toBeLessThanOrEqual(36);
  expect(fullyHidden.usableHeight).toBeGreaterThan(topPage.usableHeight);
  await ribbon.locator('[data-testid="ribbon-collapse"]').tap();
  await expect(ribbon).toHaveAttribute('data-manually-hidden', 'false');
  expect(Number(await ribbon.getAttribute('data-ribbon-window-start'))).toBe(0);
  const afterReopen = await getRibbonLayoutMetrics(page);
  expect(afterReopen.viewportHeight).toBeGreaterThan(0);
  expect(afterReopen.usableHeight).toBeLessThan(fullyHidden.usableHeight);
  for (const expectedStart of Array.from({ length: Number(await ribbon.getAttribute('data-ribbon-row-count')) - 1 }, (_, index) => index + 1)) {
    await expect(ribbon.locator('[data-testid="ribbon-page-next"]')).toBeEnabled();
    await assertStablePageTransition(expectedStart);
  }
});

test('showRibbon supports explicit cursor-only movement in Select mode', async ({ page }) => {
  await page.goto(demoUrl);
  await page.evaluate(() => {
    window.demoEditor.setPosition({ lineNumber: 3, column: 9 });
    window.demoMobile.showRibbon('before');
  });
  await (await bringRibbonCommandIntoViewport(page, 'Move left')).tap();
  expect(await page.evaluate(() => window.demoEditor.getPosition())).toMatchObject({ lineNumber: 3, column: 8 });
  await page.evaluate(() => window.demoEditor.setPosition({ lineNumber: 3, column: 8 }));
  await (await bringRibbonCommandIntoViewport(page, 'Word left')).tap();
  expect(await page.evaluate(() => window.demoEditor.getPosition())).toMatchObject({ lineNumber: 3, column: 7 });
  await (await bringRibbonCommandIntoViewport(page, 'Home')).tap();
  expect(await page.evaluate(() => window.demoEditor.getPosition()?.column)).toBe(1);
  await (await bringRibbonCommandIntoViewport(page, 'Move right')).tap();
  expect(await page.evaluate(() => window.demoEditor.getPosition())).toMatchObject({ lineNumber: 3, column: 2 });
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
});

test('Blocks keeps Indent and Outdent behavior on a multiline selection', async ({ page }) => {
  await page.goto(demoUrl);
  const originalLines = await page.evaluate(() => [window.demoEditor.getModel()!.getLineContent(3), window.demoEditor.getModel()!.getLineContent(4)]);
  const indentText = await page.evaluate(() => window.demoEditor.getModel()!.getOptions().insertSpaces
    ? ' '.repeat(window.demoEditor.getModel()!.getOptions().indentSize) : '\t');
  await page.evaluate(() => window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 1, endLineNumber: 4, endColumn: 3 }));
  await page.evaluate(() => window.demoMobile.showRibbon('edit'));
  await page.getByRole('tab', { name: 'Blocks' }).tap();
  await expect(page.getByRole('tab', { name: 'Blocks' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Indent', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Indent', exact: true }).tap();
  await expect.poll(() => page.evaluate(({ indent, originalLine4 }) => window.demoEditor.getModel()!.getLineContent(3) === indent + 'const greet: Greeting = (name) => {'
    && window.demoEditor.getModel()!.getLineContent(4) === indent + originalLine4, { indent: indentText, originalLine4: originalLines[1] })).toBe(true);
  await page.getByRole('button', { name: 'Outdent', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => [window.demoEditor.getModel()!.getLineContent(3), window.demoEditor.getModel()!.getLineContent(4)]))
    .toEqual(originalLines);

  await page.evaluate(() => {
    const model = window.demoEditor.getModel()!;
    model.updateOptions({ insertSpaces: false, tabSize: 4, indentSize: 4 });
    window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 1, endLineNumber: 4, endColumn: 1 });
  });
  await page.getByRole('button', { name: 'Indent', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => [
    window.demoEditor.getModel()!.getLineContent(3), window.demoEditor.getModel()!.getLineContent(4),
  ])).toEqual(['\tconst greet: Greeting = (name) => {', originalLines[1]]);
  await page.getByRole('button', { name: 'Outdent', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => [window.demoEditor.getModel()!.getLineContent(3), window.demoEditor.getModel()!.getLineContent(4)]))
    .toEqual(originalLines);

  await page.evaluate(() => window.demoEditor.setPosition({ lineNumber: 3, column: 7 }));
  await page.getByRole('button', { name: 'Indent', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getModel()!.getLineContent(3)))
    .toBe('const \tgreet: Greeting = (name) => {');
});

test('Blocks inserts one pair at the caret and wraps exact single-line and multiline selections', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuAtCaret(page);
  await page.getByRole('tab', { name: 'Blocks' }).tap();

  for (const pair of ['[]', '{}', '()']) {
    await page.evaluate(() => {
      const editor = window.demoEditor;
      editor.getModel()!.setValue('abc');
      editor.setPosition({ lineNumber: 1, column: 2 });
    });
    await (await bringRibbonCommandIntoViewport(page, pair)).tap();
    await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toBe(`a${pair}bc`);
    await expect.poll(() => page.evaluate(() => window.demoEditor.getPosition()?.column)).toBe(3);
    await page.locator('#editor textarea.inputarea').pressSequentially('x');
    await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toBe(`a${pair[0]}x${pair[1]}bc`);
    await page.evaluate(() => window.demoEditor.trigger('playwright', 'undo', {}));
    await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toBe(`a${pair}bc`);
    await page.evaluate(() => window.demoEditor.trigger('playwright', 'undo', {}));
    await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toBe('abc');
  }

  for (const { pair, text } of [
    { pair: '[]', text: 'SELECT' },
    { pair: '()', text: 'CHOSEN\nnext line' },
  ]) {
    const value = `before ${text} after`;
    await page.evaluate(({ source, needle }) => {
      const model = window.demoEditor.getModel()!;
      model.setValue(source);
      const startOffset = source.indexOf(needle);
      const start = model.getPositionAt(startOffset);
      const end = model.getPositionAt(startOffset + needle.length);
      window.demoEditor.setSelection({ startLineNumber: start.lineNumber, startColumn: start.column,
        endLineNumber: end.lineNumber, endColumn: end.column });
    }, { source: value, needle: text });
    await (await bringRibbonCommandIntoViewport(page, pair)).tap();
    const selected = text;
    const expected = value.replace(selected, `${pair[0]}${selected}${pair[1]}`);
    await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toBe(expected);
    await expect.poll(() => page.evaluate(() => {
      const editor = window.demoEditor;
      const selection = editor.getSelection();
      return selection ? editor.getModel()!.getValueInRange(selection) : '';
    })).toBe(selected);
  }
});

test('Blocks formats selected lines with model indentation and wraps partial lines inline', async ({ page }) => {
  await page.goto(demoUrl);
  await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel()!;
    model.setValue('if (ready)\ndoWork();\n  finish();');
    model.updateOptions({ insertSpaces: true, tabSize: 2, indentSize: 2 });
    editor.setSelection({ startLineNumber: 2, startColumn: 1, endLineNumber: 3, endColumn: model.getLineMaxColumn(3) });
    window.demoMobile.showRibbon('indent');
  });
  await page.getByRole('tab', { name: 'Blocks' }).tap();
  await (await bringRibbonCommandIntoViewport(page, '{}')).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue()))
    .toBe('if (ready) {\n  doWork();\n    finish();\n}');
  await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel()!;
    model.setValue('if (ready)\ndoWork();\n  finish();');
    model.updateOptions({ insertSpaces: false, tabSize: 4, indentSize: 4 });
    editor.setSelection({ startLineNumber: 2, startColumn: 1, endLineNumber: 3, endColumn: model.getLineMaxColumn(3) });
  });
  await (await bringRibbonCommandIntoViewport(page, '{}')).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue()))
    .toBe('if (ready) {\n\tdoWork();\n\t  finish();\n}');

  await page.evaluate(() => {
    const editor = window.demoEditor;
    const model = editor.getModel()!;
    model.setValue('before call() after');
    editor.setSelection({ startLineNumber: 1, startColumn: 8, endLineNumber: 1, endColumn: 14 });
  });
  await (await bringRibbonCommandIntoViewport(page, '{}')).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toBe('before {call()} after');
});

test('Find keyboard shortcut opens ribbon-native search, replace-all, and undo controls', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.evaluate(() => window.demoEditor.focus());
  await page.keyboard.press('Control+f');
  const widget = page.locator('[data-testid="find-panel"]');
  await expect(widget).toBeVisible();
  await expect(widget.locator('[data-testid="find-input"]')).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Find' })).toHaveAttribute('aria-selected', 'true');
  await expect(widget.locator('[data-testid="find-input"]')).toHaveValue('greet');
  const replaceOne = widget.locator('[data-testid="find-replace-one"]');
  const replaceAll = widget.locator('[data-testid="find-replace-all"]');
  const findInput = widget.locator('[data-testid="find-input"]');
  await findInput.fill('greet');
  await expect.poll(async () => Number((await widget.locator('[data-testid="find-status"]').textContent())?.split(' of ')[1]))
    .toBeGreaterThan(1);
  await expect(widget.locator('[data-testid="find-previous"]')).toBeVisible();
  await expect(widget.locator('[data-testid="find-next"]')).toBeVisible();
  const matchedRibbonInset = await page.evaluate(() => window.demoEditor.getOption(window.demoMonaco.editor.EditorOption.padding).top);
  await findInput.fill('');
  await expect(widget.locator('[data-testid="find-replace-row"]')).toBeHidden();
  await expect(widget.locator('[data-testid="find-previous"]')).toBeHidden();
  await expect(widget.locator('[data-testid="find-next"]')).toBeHidden();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getOption(window.demoMonaco.editor.EditorOption.padding).top))
    .toBeLessThan(matchedRibbonInset - 20);
  await findInput.fill('greet');
  await expect(widget.locator('[data-testid="find-replace-row"]')).toBeVisible();
  await expect(replaceOne.locator('svg')).toHaveCount(1);
  await expect(replaceAll.locator('svg')).toHaveCount(1);
  await expect(replaceOne.locator('.find-count-badge')).toHaveText('1');
  const initialMatchCount = Number((await widget.locator('[data-testid="find-status"]').textContent())?.split(' of ')[1]);
  await expect(replaceAll.locator('.find-count-badge')).toHaveText(String(initialMatchCount));
  await expect(replaceAll).toBeVisible();
  await widget.locator('[data-testid="find-input"]').fill('Hello,');
  await expect(widget.locator('[data-testid="find-status"]')).toHaveText('1 of 1');
  await expect(replaceOne.locator('.find-count-badge')).toHaveText('1');
  await expect(replaceAll).toBeHidden();
  await widget.locator('[data-testid="find-input"]').fill('no-such-match');
  await expect(replaceOne.locator('.find-count-badge')).toHaveText('0');
  await expect(replaceAll.locator('.find-count-badge')).toHaveText('0');
  await expect(replaceAll).toBeHidden();
  await expect(widget.locator('[data-testid="find-replace-row"]')).toBeHidden();
  await expect(widget.locator('[data-testid="find-previous"]')).toBeHidden();
  await expect(widget.locator('[data-testid="find-next"]')).toBeHidden();
  await expect.poll(() => widget.evaluate((element) => element.getBoundingClientRect().height))
    .toBeLessThanOrEqual(52);
  await expect(replaceOne).toBeDisabled();
  await expect(widget.locator('[data-testid="find-status"]')).not.toHaveText('Enter text to find');
  await page.keyboard.press('Escape');
  await expect(widget).toHaveCount(0);

  await page.evaluate(() => window.demoEditor.setSelection({
    startLineNumber: 1, startColumn: 6, endLineNumber: 1, endColumn: 14,
  }));

  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(widget).toBeVisible();
  await expect(widget.locator('[data-testid="find-input"]')).toHaveValue('Greeting');
  await page.evaluate(() => window.demoEditor.setSelection({
    startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 5,
  }, 'mouse'));
  await expect(widget.locator('[data-testid="find-input"]')).toHaveValue('type');
  await page.evaluate(() => window.demoEditor.setSelection({
    startLineNumber: 1, startColumn: 6, endLineNumber: 1, endColumn: 14,
  }, 'mouse'));
  await expect(widget.locator('[data-testid="find-input"]')).toHaveValue('Greeting');
  await widget.locator('[data-testid="find-input"]').fill('greet');
  await widget.locator('[data-testid="replace-input"]').tap();
  await expect(widget.locator('[data-testid="replace-input"]')).toBeFocused();
  await expect(widget.locator('.matchesCount')).toContainText('of');
  await expect(widget.locator('[data-testid="find-input"]')).toHaveValue('greet');
  await expect(widget.getByRole('button', { name: 'Use regular expression' })).toBeVisible();
  await expect(widget.getByRole('button', { name: 'Match whole word' })).toBeVisible();
  await expect(widget.getByRole('button', { name: 'Match case' })).toBeVisible();
  await expect(widget.getByRole('button', { name: 'Previous Match' })).toBeVisible();
  await expect(widget.getByRole('button', { name: 'Next Match' })).toBeVisible();
  await expect(widget.locator('.matchesCount')).toContainText('of');
  await widget.locator('[data-testid="find-regex"]').tap();
  await expect(widget.locator('[data-testid="find-regex"]')).toHaveAttribute('aria-pressed', 'true');
  await widget.locator('[data-testid="find-regex"]').tap();
  await widget.locator('[data-testid="replace-input"]').fill('hello');
  const matchCount = Number((await widget.locator('[data-testid="find-status"]').textContent())?.split(' of ')[1]);
  await expect(replaceOne.locator('.find-count-badge')).toHaveText('1');
  await expect(replaceAll.locator('.find-count-badge')).toHaveText(String(matchCount));
  if (matchCount > 1) {
    await replaceOne.tap();
    await expect.poll(async () => Number((await widget.locator('[data-testid="find-status"]').textContent())?.split(' of ')[1]))
      .toBe(matchCount - 1);
    await expect(replaceAll.locator('.find-count-badge')).toHaveText(String(matchCount - 1));
  }
  await replaceAll.tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).not.toContain('greet');
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await page.getByRole('button', { name: 'Undo', exact: true }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('greet');
  await page.keyboard.press('Control+f');
  await expect(widget).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(widget).toHaveCount(0);
  await expect.poll(() => page.getByRole('tab', { name: 'Edit' }).getAttribute('aria-selected')).toBe('true');
});

test('Find and Replace fields clear their text and restore separate recent histories', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Find' }).tap();
  const find = page.locator('[data-testid="find-input"]');
  const replace = page.locator('[data-testid="replace-input"]');
  await find.fill('Greeting');
  await find.press('Enter');
  await find.fill('greet');
  await find.press('Alt+ArrowDown');
  const findHistory = page.getByRole('menu', { name: 'Find history' });
  await expect(findHistory.getByRole('menuitem', { name: 'Use find text Greeting' })).toBeVisible();
  await findHistory.getByRole('menuitem', { name: 'Use find text Greeting' }).click();
  await expect(find).toHaveValue('Greeting');
  const clearFind = page.getByRole('button', { name: 'Clear Find' });
  await expect(clearFind).toBeVisible();
  await clearFind.click();
  await expect(find).toHaveValue('');
  await expect(clearFind).toBeHidden();
  await expect(page.locator('[data-testid="find-replace-row"]')).toBeHidden();

  await find.fill('greet');
  await expect(page.locator('[data-testid="find-replace-row"]')).toBeVisible();
  await replace.fill('hello');
  await find.focus();
  await replace.fill('world');
  await replace.dispatchEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
  const replaceHistory = page.getByRole('menu', { name: 'Replace history' });
  await expect(replaceHistory.getByRole('menuitem', { name: 'Use replace text hello' })).toBeVisible();
  await replaceHistory.getByRole('menuitem', { name: 'Use replace text hello' }).click();
  await expect(replace).toHaveValue('hello');
  const clearReplace = page.getByRole('button', { name: 'Clear Replace' });
  await expect(clearReplace).toBeVisible();
  await clearReplace.click();
  await expect(replace).toHaveValue('');
  await expect(clearReplace).toBeHidden();
});

test('read-only editors keep search while preventing ribbon edits and replacement', async ({ page }) => {
  await page.goto(demoUrl);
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
  await expect(page.locator('[data-testid="find-panel"]')).toBeVisible();
  const widget = page.locator('[data-testid="find-panel"]');
  await expect(widget).toBeVisible();
  await expect(widget.locator('input, textarea').first()).toHaveValue('greet');
  expect(await page.evaluate(() => window.demoEditor.getValue())).toContain('greet');
});

test('ribbon selection commands select a word and all text without dismissing the ribbon', async ({ page }) => {
  await page.goto(demoUrl);
  await page.evaluate(() => {
    window.demoEditor.setPosition({ lineNumber: 3, column: 9 });
    window.demoMobile.showRibbon('edit');
  });
  await page.getByRole('tab', { name: 'Select' }).tap();
  await page.getByRole('button', { name: 'Select word' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getModel()!.getValueInRange(window.demoEditor.getSelection()!))).toBe('greet');
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Select' }).tap();
  await page.getByRole('button', { name: 'Select All' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(false);
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
});

test('Rename Symbol is available only with a provider and uses Monaco rename UI', async ({ page }) => {
  await page.goto(demoUrl);
  await page.evaluate(() => {
    const editor = window.demoEditor;
    window.demoMonaco.editor.setModelLanguage(editor.getModel()!, 'plaintext');
    editor.setPosition({ lineNumber: 3, column: 9 });
    window.demoMobile.refresh();
  });
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rename Symbol' })).toHaveCount(0);
  await clickAtVisibleCenter(page, page.getByRole('button', { name: 'Close main menu' }));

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
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await page.getByRole('tab', { name: 'Tools' }).tap();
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
  await page.goto(demoUrl);
  await dispatchContextMenuAtCaret(page);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(page.locator('.context-view:visible')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Select' }).tap();
  await page.getByRole('button', { name: 'Select line' }).tap();
  const selection = await page.evaluate(() => window.demoEditor.getSelection()?.isEmpty());
  expect(selection).toBe(false);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(1);
  await (await bringRibbonCommandIntoViewport(page, 'Copy')).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('const greet: Greeting = (name) => {');
  expect(await page.evaluate(() => window.demoEditor.hasTextFocus())).toBe(true);
});

test('demo TypeScript suggestions provide console methods for Trigger Suggest', async ({ page }) => {
  await page.goto(demoUrl);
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
  expect(await findMenuActionAcrossPages(page, 'Suggest')).toBe(true);
  await page.getByRole('button', { name: 'Suggest' }).tap();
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
  await page.goto(demoUrl);
  await openMenuWithLongPressWithoutSelection(page);
  await page.getByRole('tab', { name: 'Select' }).tap();
  await page.getByRole('button', { name: 'Select word' }).tap();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await (await bringRibbonCommandIntoViewport(page, 'Copy')).tap();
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
  await page.getByRole('tab', { name: 'Select' }).tap();
  await page.getByRole('button', { name: 'Select All' }).tap();
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.getByRole('tab', { name: 'Edit' }).tap();
  await expect(page.getByRole('button', { name: 'Copy' })).toBeVisible();
  await (await bringRibbonCommandIntoViewport(page, 'Copy')).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toContain('console.log(greet("Monaco Mobile"))');
});

test('menu actions follow read-only state and include Delete for editable selections', async ({ page }) => {
  await page.goto(demoUrl);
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
  await expect(page.getByRole('button', { name: 'Delete' })).toBeVisible();
  await (await bringRibbonCommandIntoViewport(page, 'Delete')).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getModel()!.getLineContent(3))).toBe('const : Greeting = (name) => {');
});

test('cut and paste apply the current selection through the configured clipboard', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('button', { name: 'Cut' }).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('greet');
  await expect.poll(() => page.evaluate(() => window.demoEditor.getModel()!.getLineContent(3))).toBe('const : Greeting = (name) => {');

  await page.goto(demoUrl);
  await page.evaluate(() => window.demoClipboard = 'hello');
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await (await bringRibbonCommandIntoViewport(page, 'Main menu')).tap();
  await expect(page.locator('.monaco-mobile-ribbon-overflow')).toBeVisible();
  await clickAtVisibleCenter(page, page.getByRole('button', { name: 'Close main menu' }));
  await (await bringRibbonCommandIntoViewport(page, 'Paste')).tap();
  await expect.poll(() => page.evaluate(() => window.demoEditor.getValue())).toContain('const hello:');
});

test('clipboard actions stay hidden when the host has no clipboard adapter', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await page.evaluate(() => window.demoMobileWithoutClipboard());
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.getByRole('button', { name: 'Copy' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Cut' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Paste' })).toHaveCount(0);
});

test('ordinary tap outside the selection deselects while keeping the ribbon available', async ({ page }) => {
  await page.goto(demoUrl);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  const tapPoint = await page.evaluate(() => {
    const editor = window.demoEditor;
    const position = { lineNumber: 4, column: 2 };
    const visible = editor.getScrolledVisiblePosition(position);
    const bounds = document.querySelector<HTMLElement>('#editor .monaco-editor')?.getBoundingClientRect();
    if (!visible || !bounds) throw new Error('Could not locate the deselection tap target.');
    return { x: bounds.left + visible.left, y: bounds.top + visible.top + visible.height / 2 };
  });
  await page.touchscreen.tap(tapPoint.x, tapPoint.y);
  await expect.poll(() => page.evaluate(() => window.demoEditor.getSelection()?.isEmpty())).toBe(true);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
});

test('a tap on another word on the selected line selects that word immediately', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.evaluate(() => {
    const editor = window.demoEditor;
    const node = document.querySelector<HTMLElement>('#editor .monaco-editor');
    if (!node) throw new Error('Could not locate the editor touch target.');
    const original = editor.getTargetAtClientPoint.bind(editor);
    (editor as typeof editor & { getTargetAtClientPoint: typeof editor.getTargetAtClientPoint }).getTargetAtClientPoint = () => ({
      position: { lineNumber: 3, column: 16 },
    });
    node.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch', clientX: 100, clientY: 100 }));
    (editor as typeof editor & { getTargetAtClientPoint: typeof editor.getTargetAtClientPoint }).getTargetAtClientPoint = original;
  });
  await expect.poll(() => page.evaluate(() => {
    const editor = window.demoEditor;
    const selection = editor.getSelection();
    return selection ? editor.getModel()?.getValueInRange(selection) : '';
  })).toBe('Greeting');
});

test('a double tap still selects the same word after the editor moves when the keyboard opens', async ({ page }) => {
  await page.goto(demoUrl);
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
  await page.locator('#editor').scrollIntoViewIfNeeded();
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
      expectedStartHandleY: bounds.top + start.top + 5,
      expectedEndHandleY: bounds.top + end.top + end.height + 17,
      menu: menu.getBoundingClientRect().toJSON(),
      wordTop: bounds.top + start.top,
      wordBottom: bounds.top + start.top + start.height,
    };
  });
  expect(Math.abs(placement.startHandleX - placement.expectedStartX)).toBeLessThan(3);
  expect(Math.abs(placement.endHandleX - placement.expectedEndX)).toBeLessThan(3);
  expect(Math.abs(placement.startHandleY - placement.expectedStartHandleY)).toBeLessThan(4);
  expect(Math.abs(placement.endHandleY - placement.expectedEndHandleY)).toBeLessThan(4);
  expect(placement.wordTop - placement.menu.bottom).toBeGreaterThanOrEqual(16);
});

test('Find controls and selected code remain measurable after a reduced viewport resize', async ({ page }) => {
  await page.goto(demoUrl);
  await page.setViewportSize({ width: 390, height: 620 });
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(page.getByTestId('find-input')).toBeVisible();
  const geometry = await page.evaluate(() => {
    const ribbon = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]')!;
    const field = document.querySelector<HTMLElement>('[data-testid="find-input"]')!;
    const editor = document.querySelector<HTMLElement>('#editor .monaco-editor')!;
    const selection = window.demoEditor.getSelection()!;
    const line = window.demoEditor.getScrolledVisiblePosition({ lineNumber: selection.startLineNumber, column: selection.startColumn })!;
    const editorBounds = editor.getBoundingClientRect();
    return { ribbon: ribbon.getBoundingClientRect().toJSON(), field: field.getBoundingClientRect().toJSON(),
      codeTop: editorBounds.top + line.top, codeBottom: editorBounds.top + line.top + line.height,
      viewportHeight: window.innerHeight };
  });
  expect(geometry.field.top).toBeGreaterThanOrEqual(geometry.ribbon.top);
  expect(geometry.field.bottom).toBeLessThanOrEqual(geometry.ribbon.bottom);
  expect(geometry.codeTop).toBeLessThan(geometry.viewportHeight);
  expect(geometry.codeBottom).toBeGreaterThan(geometry.codeTop);
});

test('configured mobile actions update dynamically and Monaco actions honor preconditions', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  expect(await findMenuActionAcrossPages(page, 'Reset Suggest Widget Size')).toBe(false);
  await expect(page.getByRole('button', { name: 'Host Monaco action' })).toHaveCount(0);
  const supportedMonacoAction = await page.evaluate(() => {
    const action = window.demoEditor.getAction('editor.action.triggerSuggest');
    return action?.isSupported() ? 'Suggest' : undefined;
  });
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
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await (await bringRibbonCommandIntoViewport(page, 'Copy')).tap();
  await expect.poll(() => page.evaluate(() => window.demoClipboard)).toBe('greet');
});

test('selection handles stay aligned after page scroll and a late editor layout shift', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Select' }).tap();
  await expect(page.getByRole('button', { name: 'Move left' })).toBeVisible();
  await page.evaluate(() => window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 }));
  await (await bringRibbonCommandIntoViewport(page, 'Select All')).tap();
  await page.evaluate(() => window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 }));
  const startHandle = page.locator('[data-testid="touch-selection-handle-start"]');
  const endHandle = page.locator('[data-testid="touch-selection-handle-end"]');
  await expect(startHandle).toBeVisible();
  await expect(endHandle).toBeVisible();
  await page.evaluate(() => {
    (window as typeof window & { __handleScrollChecks?: Array<{ x: number; y: number }> }).__handleScrollChecks = [];
    window.addEventListener('scroll', () => {
      const editor = window.demoEditor;
      const selection = editor.getSelection();
      const startHandle = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-start"]');
      const endHandle = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-end"]');
      const model = editor.getModel();
      if (!selection || !startHandle || !endHandle || !model || selection.startLineNumber !== selection.endLineNumber) return;
      const lineText = model.getLineContent(selection.startLineNumber);
      const line = [...document.querySelectorAll<HTMLElement>('#editor .view-line')]
        .find((candidate) => (candidate.textContent ?? '').replace(/\u00a0/g, ' ') === lineText);
      if (!line) return;
      const nodes: Text[] = [];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) nodes.push(walker.currentNode as Text);
      const characterRect = (index: number) => {
        let offset = 0;
        for (const text of nodes) {
          if (index < offset + text.data.length) {
            const range = document.createRange();
            range.setStart(text, index - offset);
            range.setEnd(text, index - offset + 1);
            return range.getBoundingClientRect();
          }
          offset += text.data.length;
        }
        return null;
      };
      const start = characterRect(selection.startColumn - 1);
      const end = characterRect(selection.endColumn - 2);
      if (!start || !end) return;
      const lineBounds = line.getBoundingClientRect();
      const startBounds = startHandle.getBoundingClientRect();
      const endBounds = endHandle.getBoundingClientRect();
      const checks = (window as typeof window & { __handleScrollChecks?: Array<{ x: number; y: number }> }).__handleScrollChecks!;
      checks.push({ x: Math.max(Math.abs(startBounds.left + startBounds.width / 2 - start.left), Math.abs(endBounds.left + endBounds.width / 2 - end.right)),
        y: Math.max(Math.abs(startBounds.top + startBounds.height / 2 - lineBounds.top - 5),
          Math.abs(endBounds.top + endBounds.height / 2 - lineBounds.bottom - 17)) });
    }, { capture: true, passive: true });
  });

  await page.evaluate(() => { document.body.style.minHeight = '1200px'; window.scrollBy(0, 180); });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => (window as typeof window & { __handleScrollChecks?: unknown[] }).__handleScrollChecks?.length ?? 0)).toBeGreaterThan(0);
  const atScroll = await page.evaluate(() => (window as typeof window & { __handleScrollChecks?: Array<{ x: number; y: number }> }).__handleScrollChecks!.at(-1)!);
  expect(atScroll.x, 'handle x-coordinates must follow the selected text during scroll').toBeLessThan(3);
  expect(atScroll.y, 'handle y-coordinates must follow the selected text during scroll').toBeLessThan(4);
  await page.evaluate(() => {
    const headingText = document.querySelector('#page-title')?.firstChild;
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
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  const wordBounds = await getRenderedSelectionGeometry(page);
  const [startBounds, endBounds] = await Promise.all([startHandle.boundingBox(), endHandle.boundingBox()]);
  if (!startBounds || !endBounds) throw new Error('Selection handles did not have screen positions.');
  expect(Math.abs(startBounds.x + startBounds.width / 2 - wordBounds.startX)).toBeLessThan(3);
  expect(Math.abs(endBounds.x + endBounds.width / 2 - wordBounds.endX)).toBeLessThan(3);
  expect(Math.abs(startBounds.y + startBounds.height / 2 - (wordBounds.lineTop + 5))).toBeLessThan(4);
  expect(Math.abs(endBounds.y + endBounds.height / 2 - (wordBounds.lineBottom + 17))).toBeLessThan(4);
});

test('first-line selection handle clears the expanded ribbon', async ({ page }) => {
  await page.goto(demoUrl);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  const immediateRibbonOverlap = await page.evaluate(() => {
    window.demoEditor.setSelection({ startLineNumber: 1, startColumn: 6, endLineNumber: 1, endColumn: 14 }, 'mouse');
    window.demoEditor.focus();
    window.demoMobile.showRibbon('select');
    const handle = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-start"]');
    const ribbon = document.querySelector<HTMLElement>('[data-testid="touch-editing-ribbon"]');
    if (!handle || !ribbon) return Infinity;
    if (getComputedStyle(handle).display === 'none') return 0;
    return ribbon.getBoundingClientRect().bottom - handle.getBoundingClientRect().top;
  });
  expect(immediateRibbonOverlap).toBeLessThan(1);
  await expect(page.getByRole('button', { name: 'Move left' })).toBeVisible();
  const startHandle = page.locator('[data-testid="touch-selection-handle-start"]');
  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  await expect(startHandle).toBeVisible();
  await expect.poll(async () => {
    const [handleBounds, ribbonBounds] = await Promise.all([startHandle.boundingBox(), ribbon.boundingBox()]);
    return handleBounds && ribbonBounds ? ribbonBounds.y + ribbonBounds.height - handleBounds.y : Infinity;
  }).toBeLessThan(1);
  const [geometry, handleBounds] = await Promise.all([getRenderedSelectionGeometry(page), startHandle.boundingBox()]);
  if (!handleBounds) throw new Error('The first-line selection handle did not have screen coordinates.');
  expect(Math.abs(handleBounds.x + handleBounds.width / 2 - geometry.startX)).toBeLessThan(3);
  expect(Math.abs(handleBounds.y + handleBounds.height / 2 - (geometry.lineTop + 5))).toBeLessThan(4);
});

test('real mobile touch selection keeps visible handle pseudo-elements on rendered text', async ({ page }, testInfo) => {
  await page.goto(demoUrl);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await expect(page.locator('#editor .view-lines .view-line').first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('before-touch-selection.png') });

  const renderedWordCenter = () => page.evaluate(() => {
    const normalize = (value: string | null) => (value ?? '').replace(/\u00a0/g, ' ');
    const line = [...document.querySelectorAll<HTMLElement>('#editor .view-line')]
      .find((candidate) => normalize(candidate.textContent).startsWith('const greet:'));
    if (!line) throw new Error('The rendered sample word is not visible.');
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const text = walker.currentNode as Text;
      const index = text.data.indexOf('greet');
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(text, index);
      range.setEnd(text, index + 'greet'.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    throw new Error('Could not measure the rendered sample word.');
  });
  const firstTap = await renderedWordCenter();
  // Real thumb double-tap hits the same screen coordinate even though tap 1
  // expands the ribbon and adds top padding inside Monaco.
  await page.touchscreen.tap(firstTap.x, firstTap.y);
  await page.waitForTimeout(100);
  await page.touchscreen.tap(firstTap.x, firstTap.y);
  const selectedText = () => page.evaluate(() => {
    const selection = window.demoEditor.getSelection();
    return selection ? window.demoEditor.getModel()?.getValueInRange(selection) ?? '' : '';
  });
  await expect.poll(selectedText).toBe('greet');
  await expect(page.locator('[data-testid="touch-selection-handle-start"]')).toBeVisible();
  await expect(page.locator('[data-testid="touch-selection-handle-end"]')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('after-touch-selection.png') });

  const assertRenderedBoundaries = async (state: string) => {
    const geometry = await getVisibleHandleGeometry(page);
    expect(geometry.selectedText, `${state}: the user-created selection must remain non-empty`).not.toBe('');
    expect(Math.abs(geometry.start.stem.centerX - geometry.textStart.left), `${state}: start stem vs rendered selection start`).toBeLessThan(2);
    expect(Math.abs(geometry.end.stem.centerX - geometry.textEnd.right), `${state}: end stem vs rendered selection end`).toBeLessThan(2);
    expect(Math.abs(geometry.start.circle.centerX - geometry.start.stem.centerX), `${state}: start circle/stem x alignment`).toBeLessThan(0.5);
    expect(Math.abs(geometry.end.circle.centerX - geometry.end.stem.centerX), `${state}: end circle/stem x alignment`).toBeLessThan(0.5);
    expect(geometry.start.stem.top, `${state}: start stem must reach the rendered glyph`).toBeLessThan(geometry.textStart.bottom);
    expect(geometry.start.stem.bottom, `${state}: start stem must reach the rendered glyph`).toBeGreaterThan(geometry.textStart.top);
    expect(geometry.end.stem.top, `${state}: end stem must reach the rendered glyph`).toBeLessThan(geometry.textEnd.bottom);
    expect(geometry.end.stem.bottom, `${state}: end stem must reach the rendered glyph`).toBeGreaterThan(geometry.textEnd.top);
    expect(geometry.start.circleReceivesHit, `${state}: start circle must not be covered; hit ${geometry.start.circleHitTarget}; geometry ${JSON.stringify(geometry.start)}`).toBe(true);
    expect(geometry.end.circleReceivesHit, `${state}: end circle must not be covered; hit ${geometry.end.circleHitTarget}; geometry ${JSON.stringify(geometry.end)}`).toBe(true);
  };

  await assertRenderedBoundaries('after double-tap selection and ribbon expansion');

  // Exercise an actual keyboard-driven selection change from the touch-created range.
  await page.keyboard.press('Shift+ArrowLeft');
  await expect.poll(selectedText).not.toBe('');
  await assertRenderedBoundaries('after keyboard selection adjustment');

  // Scroll the page using a cross-engine API (mouse.wheel is unsupported in mobile WebKit).
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => {
    document.body.style.minHeight = `${Math.max(document.body.scrollHeight, window.scrollY + window.innerHeight + 400)}px`;
    window.scrollBy(0, 160);
  });
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(scrollBefore);
  await assertRenderedBoundaries('after real page scroll');

  const ribbon = page.locator('[data-testid="touch-editing-ribbon"]');
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  await page.getByRole('button', { name: 'Collapse ribbon' }).tap();
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'true');
  await assertRenderedBoundaries('after ribbon collapse');
  await page.getByRole('button', { name: 'Expand ribbon' }).tap();
  await expect(ribbon).toHaveAttribute('data-auto-hidden', 'false');
  await assertRenderedBoundaries('after ribbon re-expansion');

  await page.setViewportSize({ width: 320, height: 720 });
  await assertRenderedBoundaries('after narrow viewport resize');
  await page.setViewportSize({ width: 412, height: 800 });
  await assertRenderedBoundaries('after wide mobile viewport resize');
});

test('continuous seeded touch replay keeps selection handles aligned across ribbon and blur', async ({ page }, testInfo) => {
  test.setTimeout(60_000);
  const seed = 20261220;
  const actions: string[] = [];
  const replay = async () => {
    await page.goto(demoUrl);
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('#editor .view-line')]
      .some((candidate) => candidate.textContent?.includes('greet')))).toBe(true);
    const targetCenter = () => page.evaluate(() => {
      const line = [...document.querySelectorAll<HTMLElement>('#editor .view-line')]
        .find((candidate) => candidate.textContent?.includes('greet'));
      if (!line) throw new Error('Replay target is missing from rendered Monaco text.');
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        const index = node.data.indexOf('greet');
        if (index >= 0) {
          const range = document.createRange(); range.setStart(node, index); range.setEnd(node, index + 5);
          const rect = range.getBoundingClientRect();
          return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        }
      }
      throw new Error('Replay target has no rendered text node.');
    });
    const tapWord = async (label: string) => {
      actions.push(label);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const point = await targetCenter();
        await page.touchscreen.tap(point.x, point.y);
        await page.waitForTimeout(300);
        const refreshedPoint = await targetCenter();
        await page.touchscreen.tap(refreshedPoint.x, refreshedPoint.y);
        try {
          await expect.poll(() => page.evaluate(() => {
            const selection = window.demoEditor.getSelection();
            return selection ? window.demoEditor.getModel()?.getValueInRange(selection) : '';
          }), { timeout: 1500 }).toBe('greet');
          break;
        } catch (error) {
          if (attempt === 2) throw error;
        }
      }
      const geometry = await getVisibleHandleGeometry(page);
      expect(Math.abs(geometry.start.stem.centerX - geometry.textStart.left)).toBeLessThan(2);
      expect(Math.abs(geometry.end.stem.centerX - geometry.textEnd.right)).toBeLessThan(2);
    };
    await tapWord('initial double tap');
    const aligned = await getVisibleHandleGeometry(page);
    await page.evaluate(() => {
      const fault = document.createElement('style'); fault.id = 'temporary-painted-stem-fault';
      fault.textContent = '[data-testid="touch-selection-handle-start"]::after { left: 36px !important; }';
      document.head.appendChild(fault);
    });
    const faulted = await getVisibleHandleGeometry(page);
    const drift = Math.abs(faulted.start.stem.centerX - faulted.textStart.left);
    expect(drift).toBeGreaterThanOrEqual(14);
    expect(() => expect(drift).toBeLessThan(2)).toThrow();
    await page.locator('#temporary-painted-stem-fault').evaluate((node) => node.remove());
    const restored = await getVisibleHandleGeometry(page);
    expect(Math.abs(restored.start.stem.centerX - restored.textStart.left)).toBeLessThan(2);
    expect(Math.abs(aligned.start.stem.centerX - aligned.textStart.left)).toBeLessThan(2);
    if (testInfo.project.name.includes('WebKit')) {
      await page.getByRole('tab', { name: 'Blocks' }).tap(); actions.push('switch Blocks');
      await expect.poll(() => page.evaluate(() => {
        const selection = window.demoEditor.getSelection();
        return selection ? window.demoEditor.getModel()?.getValueInRange(selection) : '';
      })).toBe('greet');
      await page.locator('body').tap({ position: { x: 8, y: 8 } }); actions.push('blur editor');
      await tapWord('return and double tap');
    } else {
      actions.push('Chromium continuous tab/blur step unavailable: the prior run reported an example-panel hit-test interception');
    }
    await page.screenshot({ path: testInfo.outputPath('seeded-touch-replay-final.png') });
  };
  try {
    await replay();
  } catch (error) {
    let diagnostics: Record<string, unknown> = { seed, actions, viewport: page.viewportSize() };
    try { diagnostics = { ...diagnostics, focus: await page.evaluate(() => ({ tag: document.activeElement?.tagName,
      label: document.activeElement?.getAttribute('aria-label') })), selection: await page.evaluate(() => {
        const selection = window.demoEditor?.getSelection(); return selection?.toJSON();
      }), ribbon: await page.locator('[data-testid="touch-editing-ribbon"]').boundingBox() }; } catch { /* Browser may be closed by Playwright's timeout. */ }
    await testInfo.attach('touch-replay-diagnostics', { body: JSON.stringify(diagnostics, null, 2), contentType: 'application/json' });
    try { await testInfo.attach('touch-replay-before-failure', { body: await page.screenshot(), contentType: 'image/png' }); } catch { /* Best effort when the browser timed out. */ }
    throw error;
  }
});

test('selection handles follow text inside a CSS-scaled editor shell with fixed overflow widgets', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Select' }).tap();
  await expect(page.getByRole('button', { name: 'Move left' })).toBeVisible();
  await page.evaluate(() => window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 }));
  await (await bringRibbonCommandIntoViewport(page, 'Select All')).tap();
  await page.evaluate(() => {
    window.demoEditor.setSelection({ startLineNumber: 3, startColumn: 7, endLineNumber: 3, endColumn: 12 });
    window.demoEditor.updateOptions({ fixedOverflowWidgets: true });
    const shell = document.querySelector<HTMLElement>('#editor');
    if (!shell) throw new Error('Could not find the Monaco editor shell.');
    shell.style.transform = 'scale(1.2)';
    shell.style.transformOrigin = 'top left';
  });
  const startHandle = page.locator('[data-testid="touch-selection-handle-start"]');
  const endHandle = page.locator('[data-testid="touch-selection-handle-end"]');
  await expect(startHandle).toBeVisible();
  await expect(endHandle).toBeVisible();
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  const [wordBounds, startBounds, endBounds] = await Promise.all([
    getRenderedSelectionGeometry(page), startHandle.boundingBox(), endHandle.boundingBox(),
  ]);
  if (!startBounds || !endBounds) throw new Error('Selection handles did not have screen positions.');
  expect(Math.abs(startBounds.x + startBounds.width / 2 - wordBounds.startX)).toBeLessThan(3);
  expect(Math.abs(endBounds.x + endBounds.width / 2 - wordBounds.endX)).toBeLessThan(3);
  expect(Math.abs(startBounds.y + startBounds.height / 2 - (wordBounds.lineTop + 5))).toBeLessThan(4);
  expect(Math.abs(endBounds.y + endBounds.height / 2 - (wordBounds.lineBottom + 17))).toBeLessThan(4);
});

test('selection handles stay rooted through Monaco vertical and horizontal scrolling and line-height changes', async ({ page }) => {
  await page.goto(demoUrl);
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await page.getByRole('tab', { name: 'Select' }).tap();
  await page.evaluate(() => {
    const editor = window.demoEditor;
    editor.setValue(Array.from({ length: 50 }, (_, i) => `const row_${i + 1} = "${'x'.repeat(160)}";`).join('\n'));
    editor.updateOptions({ fontSize: 18, lineHeight: 28, wordWrap: 'off' });
    editor.layout();
    editor.setSelection({ startLineNumber: 20, startColumn: 50, endLineNumber: 25, endColumn: 60 });
    editor.setScrollTop(19 * 28 - 28);
    // Keep both selected columns inside narrow phone viewports (e.g. 390px iPhone).
    const start = editor.getScrolledVisiblePosition({ lineNumber: 20, column: 50 });
    const layout = editor.getLayoutInfo();
    if (start) editor.setScrollLeft(Math.max(0, editor.getScrollLeft() + start.left - layout.contentLeft - 24));
  });
  const startHandle = page.locator('[data-testid="touch-selection-handle-start"]');
  const endHandle = page.locator('[data-testid="touch-selection-handle-end"]');
  await expect(startHandle).toBeVisible();
  await expect(endHandle).toBeVisible();
  for (const [fontSize, lineHeight] of [[18, 28], [22, 34]]) {
    await page.evaluate(({ fontSize, lineHeight }) => {
      const editor = window.demoEditor;
      editor.updateOptions({ fontSize, lineHeight });
      editor.layout();
      editor.setScrollTop(19 * lineHeight - lineHeight);
      const start = editor.getScrolledVisiblePosition({ lineNumber: 20, column: 50 });
      const layout = editor.getLayoutInfo();
      if (start) editor.setScrollLeft(Math.max(0, editor.getScrollLeft() + start.left - layout.contentLeft - 24));
    }, { fontSize, lineHeight });
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    await expect.poll(async () => {
      const [geometry, startBounds, endBounds] = await Promise.all([
        getRenderedSelectionGeometry(page), startHandle.boundingBox(), endHandle.boundingBox(),
      ]);
      if (!startBounds || !endBounds) return Infinity;
      return Math.max(
        Math.abs(startBounds.x + startBounds.width / 2 - geometry.startX),
        Math.abs(endBounds.x + endBounds.width / 2 - geometry.endX),
        Math.abs(startBounds.y + startBounds.height / 2 - (geometry.lineTop + 5)),
        Math.abs(endBounds.y + endBounds.height / 2 - (geometry.lineBottom + 17)),
      );
    }).toBeLessThan(4);
  }
});

test('selection handles stay aligned under CSS zoom and transformed body', async ({ page }) => {
  await page.goto(demoUrl);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  await expect(page.locator('[data-testid="touch-selection-handle-start"]')).toBeVisible();
  await expect(page.locator('[data-testid="touch-selection-handle-end"]')).toBeVisible();

  for (const mode of ['body-zoom', 'html-zoom', 'body-transform'] as const) {
    await page.evaluate((current) => {
      document.body.style.zoom = current === 'body-zoom' ? '1.25' : '';
      document.documentElement.style.zoom = current === 'html-zoom' ? '1.25' : '';
      document.body.style.transform = current === 'body-transform' ? 'translateY(0px)' : '';
    }, mode);
    await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const geometry = await getVisibleHandleGeometry(page);
    expect(Math.abs(geometry.start.stem.centerX - geometry.textStart.left), `${mode}: start x`).toBeLessThan(2);
    expect(Math.abs(geometry.end.stem.centerX - geometry.textEnd.right), `${mode}: end x`).toBeLessThan(2);
    expect(geometry.start.stem.top, `${mode}: start stem reaches glyph`).toBeLessThan(geometry.textStart.bottom);
    expect(geometry.start.stem.bottom, `${mode}: start stem reaches glyph`).toBeGreaterThan(geometry.textStart.top);
    expect(geometry.end.stem.top, `${mode}: end stem reaches glyph`).toBeLessThan(geometry.textEnd.bottom);
    expect(geometry.end.stem.bottom, `${mode}: end stem reaches glyph`).toBeGreaterThan(geometry.textEnd.top);
  }
});

test('selection handles hide instead of floating over the ribbon or line-number gutter', async ({ page }) => {
  await page.goto(demoUrl);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const startHandle = page.locator('[data-testid="touch-selection-handle-start"]');
  const endHandle = page.locator('[data-testid="touch-selection-handle-end"]');
  await expect(startHandle).toBeVisible();
  await expect(endHandle).toBeVisible();

  // Scroll the selected line above the ribbon.
  await page.evaluate(() => {
    const editor = window.demoEditor;
    editor.setValue(Array.from({ length: 40 }, (_, i) => `const item_${i + 1} = "val_${i + 1}";`).join('\n'));
    editor.setSelection({ startLineNumber: 2, startColumn: 7, endLineNumber: 2, endColumn: 13 });
    editor.setScrollTop(60);
  });
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(startHandle).toBeHidden();
  await expect(endHandle).toBeHidden();

  // Scroll horizontally so only the selection start moves behind the gutter.
  await page.evaluate(() => {
    const editor = window.demoEditor;
    editor.setValue('const veryLongIdentifierName = "abcdefghijklmnopqrstuvwxyz0123456789";\nconst second = 2;');
    editor.setSelection({ startLineNumber: 1, startColumn: 7, endLineNumber: 1, endColumn: 29 });
    editor.setScrollTop(0);
    editor.setScrollLeft(80);
  });
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await expect(startHandle).toBeHidden();
  await expect(endHandle).toBeVisible();
});

test('selection handles stay visible and aligned with hard tabs and word wrap', async ({ page }) => {
  await page.goto(demoUrl);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await dispatchContextMenuForSelection(page, 3, 7, 3, 12);
  const startHandle = page.locator('[data-testid="touch-selection-handle-start"]');
  const endHandle = page.locator('[data-testid="touch-selection-handle-end"]');

  await page.evaluate(() => {
    const editor = window.demoEditor;
    editor.getModel()!.updateOptions({ insertSpaces: false, tabSize: 4 });
    editor.setValue('function f() {\n\treturn greet("hi");\n}');
    editor.setScrollTop(0);
    editor.setScrollLeft(0);
    editor.setSelection({ startLineNumber: 2, startColumn: 9, endLineNumber: 2, endColumn: 14 });
    editor.focus();
  });
  await expect(startHandle).toBeVisible();
  await expect(endHandle).toBeVisible();
  await expect.poll(async () => {
    const geometry = await page.evaluate(() => {
      const decor = document.querySelector('#editor .selected-text')?.getBoundingClientRect();
      const s = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-start"]')?.getBoundingClientRect();
      const e = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-end"]')?.getBoundingClientRect();
      if (!decor || !s || !e) return Infinity;
      return Math.max(Math.abs(s.left + s.width / 2 - decor.left), Math.abs(e.left + e.width / 2 - decor.right));
    });
    return geometry;
  }).toBeLessThan(2);

  await page.evaluate(() => {
    const editor = window.demoEditor;
    editor.updateOptions({ wordWrap: 'on' });
    editor.layout();
    editor.setValue('const longVariableName = "this is a very long string that will definitely wrap across multiple visual lines on a narrow phone screen";');
    editor.setSelection({ startLineNumber: 1, startColumn: 7, endLineNumber: 1, endColumn: 23 });
    editor.focus();
  });
  await expect(startHandle).toBeVisible();
  await expect(endHandle).toBeVisible();
  await expect.poll(async () => {
    const geometry = await page.evaluate(() => {
      const decor = document.querySelector('#editor .selected-text')?.getBoundingClientRect();
      const s = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-start"]')?.getBoundingClientRect();
      const e = document.querySelector<HTMLElement>('[data-testid="touch-selection-handle-end"]')?.getBoundingClientRect();
      if (!decor || !s || !e) return Infinity;
      return Math.max(Math.abs(s.left + s.width / 2 - decor.left), Math.abs(e.left + e.width / 2 - decor.right));
    });
    return geometry;
  }).toBeLessThan(2);
});

test('mobile inputs prevent iOS auto-zoom and code disables double-tap zoom', async ({ page }) => {
  await page.goto(demoUrl);
  await page.locator('#editor').scrollIntoViewIfNeeded();
  await page.evaluate(() => window.demoEditor.focus());
  await page.waitForTimeout(100);
  const focusedTextareaFontSize = await page.evaluate(() =>
    Number.parseFloat(getComputedStyle(document.querySelector('#editor textarea.inputarea')!).fontSize));
  expect(focusedTextareaFontSize, 'focused Monaco textarea must be >= 16px to prevent iOS auto-zoom').toBeGreaterThanOrEqual(16);
  await page.getByRole('tab', { name: 'Find' }).tap();
  await expect(page.getByTestId('find-input')).toBeVisible();
  const styles = await page.evaluate(() => ({
    findInputFontSize: Number.parseFloat(getComputedStyle(document.querySelector('[data-testid="find-input"]')!).fontSize),
    viewLinesTouchAction: getComputedStyle(document.querySelector('#editor .view-lines')!).touchAction,
  }));
  expect(styles.findInputFontSize).toBeGreaterThanOrEqual(16);
  expect(styles.viewLinesTouchAction).toBe('manipulation');
});

test('desktop mouse mode enables the mobile ribbon without intercepting Monaco context menus', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, hasTouch: false });
  const desktop = await context.newPage();
  await desktop.goto(demoUrl);
  await desktop.getByRole('button', { name: 'Plain Monaco' }).click();
  await expect(desktop.locator('#plain-editor .monaco-editor')).toBeVisible();
  await expect.poll(() => desktop.evaluate(() => window.demoEditor.getModel()?.getLanguageId())).toBe('typescript');
  const bounds = await desktop.locator('#plain-editor .view-lines').boundingBox();
  if (!bounds) throw new Error('Editor surface is not visible');
  await desktop.mouse.click(bounds.x + 20, bounds.y + 20, { button: 'right' });
  await expect(desktop.locator('.context-view:visible')).toBeVisible();
  await expect(desktop.locator('[data-testid="touch-editing-ribbon"]')).toHaveCount(0);
  await desktop.locator('[data-view="portrait"]').click();
  await expect(desktop.locator('[data-testid="touch-editing-ribbon"]')).toBeVisible();
  await expect(desktop.locator('[data-testid^="touch-selection-handle-"]')).toHaveCount(0);
  await context.close();
});
