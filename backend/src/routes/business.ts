import type { Express } from 'express';
import { z } from 'zod';
import { fail } from '../http/errors';
import { eventSelectSql } from '../database/event-query';
import type { RouteDependencies } from './dependencies';
import { venueSchema, venueUpdateSchema, eventSchema } from '../validation';
import { createVenueOwnershipCheck } from '../services/venue-ownership';
import type { CurrentUser } from '../http/authentication';
import type { events as eventTable } from '../database/schema';
import { randomUUID } from 'node:crypto';
export function registerBusinessRoutes(
  app: Express,
  { pool, users, requireUser, requireRole }: RouteDependencies,
) {
  const requireVenueOwner = createVenueOwnershipCheck(pool);
  async function requireEventOwner(
    event: Pick<typeof eventTable.$inferSelect, 'venue_id' | 'host_id'>,
    user: CurrentUser,
  ) {
    if (event.venue_id) await requireVenueOwner(event.venue_id, user);
    else if (event.host_id !== user.id) fail(403, 'You can only manage your own gathering.');
  }
  async function ownedEvent(id: string, user: CurrentUser) {
    const event = (
      await pool.query<typeof eventTable.$inferSelect>('SELECT * FROM events WHERE id=$1', [id])
    ).rows[0];
    if (!event) fail(404, 'Event not found.');
    await requireEventOwner(event, user);
    return event;
  }
  async function eventValues(input: z.infer<typeof eventSchema>, user: CurrentUser) {
    if (input.venue_id) {
      if (user.role !== 'business') fail(403, 'Register a venue to host a gathering there.');
      const venue = await requireVenueOwner(input.venue_id, user);
      if (input.status === 'pending' && venue.status !== 'approved')
        fail(409, 'Your venue needs approval before submitting events.');
    }
    return [
      input.venue_id ?? null,
      input.venue_id ? null : user.id,
      input.location ?? null,
      input.title,
      input.description,
      input.category,
      input.starts_at,
      input.duration,
      input.capacity,
      input.image,
      input.status,
    ];
  }
  const requireHost = requireRole('member', 'business', 'admin');

  app.post('/api/business/host', requireUser, async (req, res) => {
    if (req.currentUser!.role === 'admin') fail(409, 'Use a separate member account to host.');
    await users.becomeHost(req.currentUser!.id);
    res.json({ ok: true });
  });
  app.post('/api/business/apply', requireUser, async (req, res) => {
    if (req.currentUser!.role === 'admin') fail(409, 'Use a business account to register a venue.');
    const data = venueSchema.parse(req.body);
    const venue = await users.applyAsBusiness(req.currentUser!.id, data);
    res.status(201).json(venue);
  });
  app.get('/api/business', requireUser, requireHost, async (req, res) => {
    const venues = (
      await pool.query('SELECT * FROM venues WHERE owner_id=$1 ORDER BY created_at', [
        req.currentUser!.id,
      ])
    ).rows;
    const events = (
      await pool.query(
        `${eventSelectSql} WHERE COALESCE(v.owner_id, e.host_id)=$1 ORDER BY e.starts_at DESC`,
        [req.currentUser!.id],
      )
    ).rows;
    res.json({ venues, events });
  });
  app.patch('/api/business/venues/:id', requireUser, requireRole('business'), async (req, res) => {
    await requireVenueOwner(String(req.params.id), req.currentUser!);
    const input = venueUpdateSchema.parse(req.body);
    const result = await pool.query(
      `UPDATE venues SET name=$1,description=$2,city=$3,address=$4,category=$5,website=$6,
       logo=COALESCE($7,logo),status='pending',review_note=''
       WHERE id=$8 AND (logo IS NOT NULL OR $7::text IS NOT NULL) RETURNING *`,
      [
        input.name,
        input.description,
        input.city,
        input.address,
        input.category,
        input.website,
        input.logo ?? null,
        req.params.id,
      ],
    );
    if (!result.rowCount) fail(400, 'Upload a venue logo.');
    res.json(result.rows[0]);
  });
  app.post('/api/business/events', requireUser, requireHost, async (req, res) => {
    const input = eventSchema.parse(req.body);
    const values = await eventValues(input, req.currentUser!);
    res
      .status(201)
      .json(
        (
          await pool.query(
            'INSERT INTO events(id,venue_id,host_id,location,title,description,category,starts_at,duration,capacity,image,status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *',
            [randomUUID(), ...values],
          )
        ).rows[0],
      );
  });
  app.patch('/api/business/events/:id', requireUser, requireHost, async (req, res) => {
    const input = eventSchema.parse(req.body);
    await ownedEvent(String(req.params.id), req.currentUser!);
    const values = await eventValues(input, req.currentUser!);
    const updated = await pool.query(
      `UPDATE events SET venue_id=$1,host_id=$2,location=$3,title=$4,description=$5,category=$6,
       starts_at=$7,duration=$8,capacity=$9,image=$10,status=$11,review_note=''
       WHERE id=$12 AND status IN ('draft', 'rejected') RETURNING *`,
      [...values, req.params.id],
    );
    if (!updated.rowCount)
      fail(
        409,
        'Only drafts and rejected events can be edited. Cancel a published event if plans change.',
      );
    res.json(updated.rows[0]);
  });
  app.post('/api/business/events/:id/cancel', requireUser, requireHost, async (req, res) => {
    const event = await ownedEvent(String(req.params.id), req.currentUser!);
    await pool.query(
      "UPDATE events SET status='cancelled',cancelled_at=CASE WHEN status='approved' THEN clock_timestamp() ELSE cancelled_at END WHERE id=$1 AND status<>'cancelled'",
      [event.id],
    );
    res.json({ ok: true });
  });
  app.get('/api/business/events/:id/attendees', requireUser, requireHost, async (req, res) => {
    const event = await ownedEvent(String(req.params.id), req.currentUser!);
    res.json(
      (
        await pool.query(
          'SELECT b.id,b.checked_in,u.name FROM bookings b JOIN "user" u ON u.id=b.user_id WHERE b.event_id=$1 AND b.status=\'confirmed\' ORDER BY b.created_at',
          [event.id],
        )
      ).rows,
    );
  });
  app.patch('/api/business/attendees/:id', requireUser, requireHost, async (req, res) => {
    const input = z.object({ checked_in: z.boolean() }).parse(req.body);
    const booking = (
      await pool.query(
        'SELECT b.*,e.venue_id,e.host_id,e.status event_status FROM bookings b JOIN events e ON e.id=b.event_id WHERE b.id=$1',
        [req.params.id],
      )
    ).rows[0];
    if (!booking || booking.status !== 'confirmed') fail(404, 'Booking not found.');
    await requireEventOwner(booking, req.currentUser!);
    if (booking.event_status === 'cancelled') fail(409, 'This event is cancelled.');
    await pool.query('UPDATE bookings SET checked_in=$1 WHERE id=$2', [
      input.checked_in,
      req.params.id,
    ]);
    res.json({ ok: true });
  });
}
