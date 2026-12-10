// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from '@playwright/test';

// A stand-in for an OpenAI-compatible service, which local books call from the browser.
async function fakeService(page) {
  const keys = [];
  await page.route('https://llm.cedar-household.example/v1/chat/completions', async route => {
    keys.push(route.request().headers().authorization);
    const body = route.request().postDataJSON();
    const insights = body.messages[0].content.includes('problems and useful next steps');
    const content = insights
      ? JSON.stringify({ insights: [{ kind: 'suggestion', message: 'Set money aside for the winter heating bill.', link: { page: 'funds' } }] })
      : 'Your checking account holds $0.00.';
    await route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' },
      body: JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }) });
  });
  return keys;
}

async function newBooks(page, press) {
  await page.addInitScript(() => { window.showSaveFilePicker = undefined; window.showOpenFilePicker = undefined; });
  await page.route('**/version', route => route.fulfill({ status: 404, body: 'No server' }));
  await page.goto('/app/');
  await press(page.getByRole('button', { name: 'New Books…', exact: true }));
  await page.getByLabel('Name', { exact: true }).fill('Cedar Household');
  await press(page.getByRole('button', { name: 'Create books', exact: true }));
  await press(page.getByRole('dialog', { name: 'Set up accounts' }).getByRole('button', { name: 'Close', exact: true }));
}

async function setUp(page, press) {
  await page.getByLabel('Service address').fill('https://llm.cedar-household.example/v1');
  await page.getByLabel('Model', { exact: true }).fill('household-small');
  await page.getByLabel('API key').fill('sk-cedar-2f61');
  await press(page.getByRole('button', { name: 'Save', exact: true }));
  await expect(page.getByRole('status').filter({ hasText: 'Uses your own AI service.' })).toBeVisible();
  await expect(page.getByLabel('API key')).toHaveAttribute('placeholder', 'A key is saved');
}

async function useAssistant(page, press, keys) {
  await expect(page.getByText('Set money aside for the winter heating bill.')).toBeVisible();
  await press(page.locator('[data-insight="funds"]').getByRole('button', { name: 'Open', exact: true }));
  await expect(page.getByRole('heading', { name: 'Reserves', exact: true, level: 1 })).toBeVisible();
  return async () => {
    await page.getByLabel('Ask about your books').fill('How much is in checking?');
    await press(page.getByRole('button', { name: 'Send', exact: true }));
    await expect(page.locator('.chat li.assistant')).toHaveText('Your checking account holds $0.00.');
    expect(keys.every(key => key === 'Bearer sk-cedar-2f61')).toBe(true);
  };
}

test('desktop: set up the assistant, open an insight and ask a question', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const keys = await fakeService(page);
  const click = locator => locator.click();
  await newBooks(page, click);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await setUp(page, click);
  await page.locator('[data-destination="Overview"]').click();
  const ask = await useAssistant(page, click, keys);
  await page.locator('[data-destination="Assistant"]').click();
  await ask();
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test('set up the assistant, open an insight and ask a question', async ({ page }) => {
    const keys = await fakeService(page);
    const tap = locator => locator.tap();
    await newBooks(page, tap);
    await page.locator('.phone-tabs [data-destination="More"]').tap();
    await page.locator('.phone-more [data-destination="Settings"]').tap();
    await setUp(page, tap);
    await page.locator('.phone-tabs [data-destination="Overview"]').tap();
    const ask = await useAssistant(page, tap, keys);
    await page.locator('.phone-tabs [data-destination="More"]').tap();
    await page.locator('.phone-more [data-destination="Assistant"]').tap();
    await ask();
  });
});
