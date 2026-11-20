export const eventLocationSql = `
    COALESCE(v.name, e.location->>'name') AS venue_name,
    COALESCE(v.city, e.location->>'city') AS city,
    COALESCE(v.address, e.location->>'address') AS address
`;
export const approvedLocationSql = "(e.venue_id IS NULL OR v.status='approved')";

export const eventSelectSql = `
  SELECT
    e.*,
    ${eventLocationSql},
    COALESCE(v.description, '') AS venue_description,
    e.location->>'directions_url' AS directions_url,
    COALESCE(v.owner_id, e.host_id) AS owner_id,
    (
      SELECT count(*)::int
      FROM bookings b
      WHERE b.event_id = e.id AND b.status = 'confirmed'
    ) AS attendees
  FROM events e
  LEFT JOIN venues v ON v.id = e.venue_id
`;
