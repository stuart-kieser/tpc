import { ECDH, randomUUID } from 'node:crypto';
import type { Express } from 'express';
import { z } from 'zod';
import { fail } from '../http/errors';
import type { RouteDependencies } from './dependencies';

// Subscriptions are browser-issued URLs. Keep server-side requests scoped to known push services.
const endpoint = z
  .url({ protocol: /^https$/ })
  .max(4096)
  .refine((value) => {
    const { hostname, port, username, password, hash } = new URL(value);
    return (
      !port &&
      !username &&
      !password &&
      !hash &&
      (hostname === 'fcm.googleapis.com' ||
        hostname === 'updates.push.services.mozilla.com' ||
        hostname === 'web.push.apple.com' ||
        hostname.endsWith('.push.apple.com') ||
        hostname.endsWith('.notify.windows.com'))
    );
  }, 'Unsupported browser push service.');
const subscription = z.object({
  endpoint,
  expirationTime: z.number().int().positive().max(8.64e15).nullable().optional(),
  keys: z.object({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z
      .string()
      .regex(/^B[\w-]{86}$/)
      .refine((key) => {
        try {
          ECDH.convertKey(Buffer.from(key, 'base64url'), 'prime256v1');
          return true;
        } catch {
          return false;
        }
      }, 'Invalid browser push key.'),
  }),
});

export function registerNotificationRoutes(
  app: Express,
  { pool, requireUser }: RouteDependencies,
  publicKey: string | null,
) {
  app.get('/api/notifications', requireUser, (_req, res) => {
    res.json({ publicKey });
  });
  app.post('/api/notifications/status', requireUser, async (req, res) => {
    const input = z.object({ endpoint }).parse(req.body);
    const result = await pool.query(
      `SELECT 1 FROM push_subscriptions WHERE user_id=$1 AND endpoint=$2
       AND (expires_at IS NULL OR expires_at>now())`,
      [req.currentUser!.id, input.endpoint],
    );
    res.json({ enabled: !!result.rowCount });
  });
  app.put('/api/notifications/subscription', requireUser, async (req, res) => {
    if (!publicKey) fail(503, 'Notifications are unavailable.');
    const input = subscription.parse(req.body);
    const expires = input.expirationTime ? new Date(input.expirationTime) : null;
    if (expires && expires <= new Date()) fail(400, 'This push subscription has expired.');
    const result = await pool.query(
      `INSERT INTO push_subscriptions (id,user_id,endpoint,p256dh,auth,expires_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (endpoint) DO UPDATE
       SET p256dh=EXCLUDED.p256dh,auth=EXCLUDED.auth,expires_at=EXCLUDED.expires_at
       WHERE push_subscriptions.user_id=EXCLUDED.user_id RETURNING id`,
      [
        randomUUID(),
        req.currentUser!.id,
        input.endpoint,
        input.keys.p256dh,
        input.keys.auth,
        expires,
      ],
    );
    if (!result.rowCount) fail(409, 'Another account has enabled notifications on this browser.');
    res.json({ ok: true });
  });
  app.delete('/api/notifications/subscription', requireUser, async (req, res) => {
    const input = z.object({ endpoint }).parse(req.body);
    await pool.query('DELETE FROM push_subscriptions WHERE user_id=$1 AND endpoint=$2', [
      req.currentUser!.id,
      input.endpoint,
    ]);
    res.json({ ok: true });
  });
}
