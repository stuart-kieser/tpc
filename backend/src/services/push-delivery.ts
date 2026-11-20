import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { sendNotification, type PushSubscription } from 'web-push';
import { approvedLocationSql } from '../database/event-query';
import type { PushConfig } from './push-config';

type Delivery = {
  subscription_id: string;
  event_id: string;
  kind: 'reminder' | 'cancellation';
  expires_at: Date;
  attempts: number;
};

type SendPush = (
  subscription: PushSubscription,
  payload: string,
  options: { TTL: number; topic: string },
) => Promise<unknown>;

async function enqueueDeliveries(client: PoolClient) {
  await client.query('DELETE FROM push_subscriptions WHERE expires_at<=now()');
  await client.query("DELETE FROM push_deliveries WHERE expires_at<now()-interval '2 days'");
  await client.query(`
    INSERT INTO push_deliveries (subscription_id,event_id,kind,expires_at)
    SELECT s.id,e.id,'cancellation',e.cancelled_at+interval '1 day'
    FROM events e
    JOIN bookings b ON b.event_id=e.id AND b.status='confirmed' AND b.created_at<=e.cancelled_at
    JOIN push_subscriptions s ON s.user_id=b.user_id AND s.created_at<=e.cancelled_at
    JOIN "user" u ON u.id=b.user_id AND NOT u.disabled
    WHERE e.status='cancelled' AND e.cancelled_at>now()-interval '1 day'
    UNION ALL
    SELECT s.id,e.id,'reminder',e.starts_at
    FROM events e
    LEFT JOIN venues v ON v.id=e.venue_id
    JOIN bookings b ON b.event_id=e.id AND b.status='confirmed'
    JOIN push_subscriptions s ON s.user_id=b.user_id
    JOIN "user" u ON u.id=b.user_id AND NOT u.disabled
    WHERE e.status='approved' AND ${approvedLocationSql}
      AND e.starts_at>now() AND e.starts_at<=now()+interval '24 hours'
    ON CONFLICT DO NOTHING
  `);
}

async function deliver(client: PoolClient, job: Delivery, send: SendPush) {
  const key = [job.subscription_id, job.event_id, job.kind];
  const delivery = 'subscription_id=$1 AND event_id=$2 AND kind=$3';
  await client.query('BEGIN');
  try {
    // Lock the event first, as RSVP and cancellation operations do.
    await client.query('SELECT id FROM events WHERE id=$1 FOR SHARE', [job.event_id]);
    const recipient = (
      await client.query<{ endpoint: string; p256dh: string; auth: string; title: string }>(
        `SELECT s.endpoint,s.p256dh,s.auth,e.title
         FROM push_subscriptions s
         JOIN "user" u ON u.id=s.user_id
         JOIN bookings b ON b.user_id=s.user_id AND b.event_id=$2
         JOIN events e ON e.id=b.event_id
         LEFT JOIN venues v ON v.id=e.venue_id
         WHERE s.id=$1 AND NOT u.disabled AND b.status='confirmed'
           AND (s.expires_at IS NULL OR s.expires_at>clock_timestamp())
           AND (($3='reminder' AND e.status='approved' AND ${approvedLocationSql}
                 AND e.starts_at>clock_timestamp() AND e.starts_at<=clock_timestamp()+interval '24 hours')
                OR ($3='cancellation' AND e.status='cancelled'
                    AND b.created_at<=e.cancelled_at AND s.created_at<=e.cancelled_at))
         FOR SHARE OF b,u FOR UPDATE OF s`,
        key,
      )
    ).rows[0];
    const ttl = Math.floor((job.expires_at.getTime() - Date.now()) / 1000);
    if (recipient && ttl > 0) {
      // Cancellation can replace a reminder still queued at the push provider.
      const topic = createHash('sha256')
        .update(JSON.stringify([job.subscription_id, job.event_id]))
        .digest('base64url')
        .slice(0, 31);
      const cancellation = job.kind === 'cancellation';
      try {
        await send(
          {
            endpoint: recipient.endpoint,
            keys: { p256dh: recipient.p256dh, auth: recipient.auth },
          },
          JSON.stringify({
            title: cancellation ? 'Gathering cancelled' : 'Gathering reminder',
            body: cancellation
              ? `${recipient.title} has been cancelled.`
              : `${recipient.title} starts soon.`,
            path: `/events/${encodeURIComponent(job.event_id)}`,
            tag: topic + (cancellation ? 'c' : 'r'),
          }),
          { TTL: ttl, topic },
        );
      } catch (error) {
        const status = (error as { statusCode?: number })?.statusCode;
        if (status === 404 || status === 410) {
          await client.query('DELETE FROM push_subscriptions WHERE id=$1', [job.subscription_id]);
          await client.query('COMMIT');
          return;
        }
        const delay = Math.min(1800, 60 * 2 ** Math.min(job.attempts, 5));
        await client.query(
          `UPDATE push_deliveries SET attempts=attempts+1, next_attempt_at=now()+$4*interval '1 second'
           WHERE ${delivery}`,
          [...key, delay],
        );
        await client.query('COMMIT');
        return;
      }
    }
    if (!recipient && job.kind === 'reminder' && ttl > 0) {
      // An RSVP can be re-confirmed before the gathering. Recheck eligibility until expiry.
      await client.query(
        `UPDATE push_deliveries SET next_attempt_at=now()+interval '5 minutes' WHERE ${delivery}`,
        key,
      );
    } else {
      await client.query(`UPDATE push_deliveries SET finished_at=now() WHERE ${delivery}`, key);
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export async function deliverPendingNotifications(pool: Pool, send: SendPush) {
  const client = await pool.connect();
  const lockId = 83641210;
  try {
    const result = await client.query<{ locked: boolean }>(
      'SELECT pg_try_advisory_lock($1) AS locked',
      [lockId],
    );
    if (!result.rows[0].locked) return;
    try {
      await enqueueDeliveries(client);
      const jobs = await client.query<Delivery>(`
        SELECT subscription_id,event_id,kind,expires_at,attempts FROM push_deliveries
        WHERE finished_at IS NULL AND next_attempt_at<=now() AND expires_at>now()
        ORDER BY kind,next_attempt_at LIMIT 25
      `);
      for (const job of jobs.rows) await deliver(client, job, send);
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [lockId]);
    }
  } finally {
    client.release();
  }
}

export function startPushDelivery(pool: Pool, config: PushConfig | null) {
  let running: Promise<void> | undefined;
  const check = () => {
    if (!config || running) return;
    running = deliverPendingNotifications(pool, (subscription, payload, options) =>
      sendNotification(subscription, payload, { ...options, vapidDetails: config, timeout: 5000 }),
    )
      .catch((error: { code?: string }) => console.error('Push delivery check failed', error.code))
      .finally(() => {
        running = undefined;
      });
  };
  const timer = config ? setInterval(check, 30_000) : undefined;
  check();
  return async () => {
    clearInterval(timer);
    await running;
  };
}
