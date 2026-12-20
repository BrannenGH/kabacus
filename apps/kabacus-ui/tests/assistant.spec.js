// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later
import { expect, test } from '@playwright/test';

// A stand-in for an OpenAI-compatible service, which local books call from the browser.
async function fakeService(page) {
  const keys = [];
  const results = [];
  keys.checks = 0;
  keys.results = results;
  await page.route('https://llm.cedar-household.example/v1/chat/completions', async route => {
    keys.push(route.request().headers().authorization);
    const body = route.request().postDataJSON();
    const headers = { 'access-control-allow-origin': '*' };
    if (body.messages[0].content.includes('problems and useful next steps')) {
      keys.checks += 1;
      const content = JSON.stringify({ insights: [{ kind: 'suggestion', message: 'Set money aside for the winter heating bill.', link: { page: 'funds' } }] });
      await route.fulfill({ status: 200, contentType: 'application/json', headers,
        body: JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }) });
      return;
    }
    // The chat streams and uses the books' tools: it reads the head, previews the gift and asks;
    // after "Yes" it saves the gift with the head it reads again.
    const tools = body.messages.filter(message => message.role === 'tool');
    const asked = body.messages.filter(message => message.role === 'user').at(-1).content;
    const saving = asked === 'Yes';
    let delta;
    if (Array.isArray(asked)) {
      keys.attached = asked;
      delta = { content: 'The statement has one row: Fresh Thyme, $48.17.' };
    } else if (tools.length === 0) {
      delta = { tool_calls: [{ index: 0, id: 'call_head', function: { name: 'get_version', arguments: '{}' } }] };
    } else if (tools.length === 1) {
      const gift = { head: JSON.parse(tools[0].content).head, dry_run: !saving, date: '2026-12-05',
        description: 'Grandma Ruth | Birthday gift',
        postings: [{ account: 'expenses:food:groceries', amount: '25.00' }, { account: 'income:gifts' }],
        new_accounts: ['expenses:food:groceries', 'income:gifts'] };
      delta = { tool_calls: [{ index: 0, id: 'call_gift', function: { name: 'add_transaction', arguments: JSON.stringify(gift) } }] };
    } else {
      results.push(JSON.parse(tools[1].content));
      delta = { content: saving ? 'I saved the $25.00 gift.' : 'This records the $25.00 gift from Grandma Ruth. Save it?' };
    }
    await route.fulfill({ status: 200, contentType: 'text/event-stream', headers,
      body: `data: ${JSON.stringify({ choices: [{ delta }] })}\n\ndata: [DONE]\n\n` });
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
  const banner = page.locator('[data-insight="funds"]');
  await expect(banner).toContainText('Set money aside for the winter heating bill.');
  await press(page.getByRole('button', { name: 'Refresh', exact: true }));
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toBeEnabled();
  await expect(banner).toBeVisible();
  expect(keys.checks).toBe(1);
  await press(banner.getByRole('button', { name: 'Dismiss', exact: true }));
  await expect(banner).toHaveCount(0);
  return async () => {
    const send = async text => {
      await page.getByLabel('Ask about your books').fill(text);
      await press(page.getByRole('button', { name: 'Send', exact: true }));
    };
    await send('Grandma Ruth gave us $25 for groceries today');
    await expect(page.locator('.chat > li.assistant')).toHaveText('This records the $25.00 gift from Grandma Ruth. Save it?');
    expect(keys.results[0].dry_run).toBe(true);
    await send('Yes');
    await expect(page.locator('.chat > li.assistant').last()).toHaveText('I saved the $25.00 gift.');
    expect(keys.results[1].dry_run).toBe(false);
    expect(keys.results[1].error).toBeUndefined();
    expect(keys.every(key => key === 'Bearer sk-cedar-2f61')).toBe(true);

    const statement = { name: 'checking-may.csv', mimeType: 'text/csv', buffer: Buffer.from('date,payee,amount\n2026-05-02,Fresh Thyme,-48.17\n') };
    const picker = page.locator('input[name="attachment"]');
    await picker.setInputFiles(statement);
    const attached = page.getByRole('list', { name: 'Attached files' });
    await expect(attached).toContainText('checking-may.csv');
    await press(attached.getByRole('button', { name: 'Remove checking-may.csv' }));
    await expect(attached).toHaveCount(0);
    await picker.setInputFiles(statement);
    await send('What is in this statement?');
    await expect(page.locator('.chat > li.assistant').last()).toHaveText('The statement has one row: Fresh Thyme, $48.17.');
    await expect(page.locator('.chat > li.user').last()).toContainText('checking-may.csv');
    expect(keys.attached[0].text).toContain('Fresh Thyme,-48.17');
  };
}

test('desktop: set up the assistant, open an insight and record a change through the chat', async ({ page }) => {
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
  test('set up the assistant, open an insight and record a change through the chat', async ({ page }) => {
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
