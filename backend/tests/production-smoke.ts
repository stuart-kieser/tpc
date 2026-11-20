import { chromium } from '@playwright/test';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { generateVAPIDKeys } from 'web-push';
import assert from 'node:assert/strict';
import path from 'node:path';
import { connectDatabase } from '../src/db';
import { backendRoot, workspaceRoot } from '../src/paths';

// Use an explicitly configured disposable PostgreSQL database.
const smokeDatabaseUrl = process.env.SMOKE_DATABASE_URL;
if (!smokeDatabaseUrl)
  throw new Error('SMOKE_DATABASE_URL is required; use a separate disposable PostgreSQL database.');
process.env.TEST_DATABASE_URL = smokeDatabaseUrl;
const db = await connectDatabase(true);
const base = 'http://localhost:3002';
const vapid = generateVAPIDKeys();
const child = spawn(process.execPath, [path.join(backendRoot, 'dist/index.js')], {
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: '4002',
    APP_URL: base,
    DATABASE_URL: smokeDatabaseUrl,
    BETTER_AUTH_SECRET: randomBytes(32).toString('base64'),
    SEED_ADMIN_PASSWORD: 'SmokeTestAdmin2026!',
    VAPID_SUBJECT: 'mailto:notifications@example.com',
    VAPID_PUBLIC_KEY: vapid.publicKey,
    VAPID_PRIVATE_KEY: vapid.privateKey,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true,
});
const frontend = spawn(
  process.execPath,
  [
    path.join(workspaceRoot, 'frontend/node_modules/vite/bin/vite.js'),
    'preview',
    '--host',
    '127.0.0.1',
    '--port',
    '3002',
    '--strictPort',
  ],
  {
    cwd: path.join(workspaceRoot, 'frontend'),
    env: { ...process.env, API_TARGET: 'http://127.0.0.1:4002' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  },
);
let logs = '';
child.stdout.on('data', (data) => {
  logs += String(data);
});
child.stderr.on('data', (data) => {
  logs += String(data);
});
frontend.stdout.on('data', (data) => {
  logs += String(data);
});
frontend.stderr.on('data', (data) => {
  logs += String(data);
});
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + '/api/health')).ok) {
        ready = true;
        break;
      }
    } catch {}
    if (child.exitCode !== null || frontend.exitCode !== null)
      throw new Error('Production process exited: ' + logs);
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  assert.ok(ready, 'Production server did not become ready: ' + logs);
  const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
  browser = await chromium.launch(existsSync(edge) ? { executablePath: edge } : {});
  const context = await browser.newContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy|Refused to/.test(message.text()))
      errors.push(message.text());
  });
  await page.goto(base);
  await page.getByRole('heading', { name: 'Your people. Your city. Your third place.' }).waitFor();
  await page.evaluate(() => navigator.serviceWorker.ready);
  const manifest = await (await context.request.get(base + '/manifest.webmanifest')).json();
  assert.equal(manifest.display, 'standalone');
  for (const icon of manifest.icons) {
    const response = await context.request.get(base + icon.src);
    assert.equal(response.status(), 200);
    assert.ok(response.headers()['content-type'].includes('image/png'));
  }
  await page.goto(base + '/login?next=/admin');
  await page.getByLabel('Email or username').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('SmokeTestAdmin2026!');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await page.getByRole('heading', { name: 'Keep the good things going.' }).waitFor();
  await context.grantPermissions(['notifications'], { origin: base });
  // Exercise browser controls without subscribing the smoke test to a live push provider.
  const subscription = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/smoke-test',
    keys: { p256dh: generateVAPIDKeys().publicKey, auth: randomBytes(16).toString('base64url') },
  };
  await context.addInitScript({
    content: `(() => {
      const subscription = ${JSON.stringify(subscription)};
      let enabled = false;
      PushManager.prototype.getSubscription = async () => enabled ? {
        ...subscription,
        toJSON: () => subscription,
        unsubscribe: async () => {
          enabled = false;
          return true;
        },
      } : null;
      PushManager.prototype.subscribe = async () => {
        enabled = true;
        return PushManager.prototype.getSubscription();
      };
    })();`,
  });
  await page.goto(base + '/my?tab=profile');
  await page.getByRole('button', { name: 'Enable notifications' }).click();
  const enabled = page.getByText('Notifications are enabled on this device.');
  await enabled
    .or(page.getByRole('alert'))
    .first()
    .waitFor({ timeout: 10000 })
    .catch(async () => {
      const controls = page.getByRole('heading', { name: 'Gathering notifications' }).locator('..');
      throw new Error(await controls.innerText());
    });
  if (!(await enabled.isVisible())) {
    const errors = await page.getByRole('alert').allTextContents();
    throw new Error(errors.join(' '));
  }
  assert.equal((await db.pool.query('SELECT id FROM push_subscriptions')).rowCount, 1);
  const worker = context.serviceWorkers()[0];
  const push = await worker.evaluate(`(async () => {
    async function dispatch(type, properties) {
      let work;
      const event = Object.assign(new Event(type), properties, {
        waitUntil: (promise) => {
          work = promise;
        },
      });
      self.dispatchEvent(event);
      await work;
    }
    const tag = 'smoke-test-push'.padEnd(32, '0');
    const path = '/events/smoke-test';
    const payload = { title: 'Gathering reminder', body: 'Your gathering starts soon.', tag, path };
    await dispatch('push', { data: { json: () => payload } });
    const first = await self.registration.getNotifications({ tag });
    if (first.length !== 1) throw new Error('Expected a reminder notification.');
    let target = '';
    self.clients.openWindow = async (url) => {
      target = url;
    };
    await dispatch('notificationclick', { notification: first[0] });
    await dispatch('push', { data: { json: () => payload } });
    const repeated = await self.registration.getNotifications({ tag });
    return { title: first[0].title, target, repeats: repeated.length };
  })()`);
  assert.deepEqual(push, {
    title: 'Gathering reminder',
    target: base + '/events/smoke-test',
    repeats: 0,
  });
  await page.getByRole('button', { name: 'Disable notifications' }).click();
  await page.getByText('Notifications are off on this device.').waitFor();
  assert.equal((await db.pool.query('SELECT id FROM push_subscriptions')).rowCount, 0);
  // Verify narrow phones in the actual production CSS as well.
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto(base);
  const layout = await page.evaluate(() => ({
    fits: document.documentElement.scrollWidth <= innerWidth,
    wide: Array.from(document.querySelectorAll('body *'))
      .filter(
        (e) =>
          e.getBoundingClientRect().right > innerWidth + 1 &&
          getComputedStyle(e).position !== 'absolute',
      )
      .slice(0, 8)
      .map((e) => ({ tag: e.tagName, class: e.className, right: e.getBoundingClientRect().right })),
  }));
  assert.ok(layout.fits, 'Home overflows at 320px: ' + JSON.stringify(layout.wide));
  await page.evaluate(() => navigator.serviceWorker.ready);
  await context.setOffline(true);
  await page.goto(base + '/discover');
  await page.getByRole('heading', { name: 'A little pause.' }).waitFor();
  assert.deepEqual(errors, []);
  console.log(
    'Production smoke passed: built server, sign-in/admin, CSP, 320px layout, PWA manifest/icons, notification controls and worker, and offline fallback.',
  );
} finally {
  await browser?.close();
  await Promise.all(
    [child, frontend].map(async (process) => {
      process.kill();
      await new Promise<void>((resolve) => {
        if (process.exitCode !== null || process.signalCode !== null) resolve();
        else process.once('exit', () => resolve());
      });
    }),
  );
  await db.close();
}
