export type User = {
  id: string;
  name: string;
  email: string;
  role: 'member' | 'business' | 'admin';
  city: string;
  interests: string[];
};

export type EventLocation = {
  name: string;
  address: string;
  city: string;
  directions_url: string;
};

export type Event = {
  id: string;
  title: string;
  description: string;
  category: string;
  starts_at: string;
  duration: number;
  capacity: number;
  attendees: number;
  image: string;
  status: string;
  review_note: string;
  venue_id: string | null;
  location: EventLocation | null;
  directions_url: string | null;
  venue_name: string;
  venue_description: string;
  city: string;
  address: string;
  booking_id?: string;
  booking_status?: string;
  checked_in?: boolean;
};

export type Venue = {
  id: string;
  name: string;
  description: string;
  city: string;
  address: string;
  category: string;
  website: string;
  logo: string | null;
  status: string;
  review_note: string;
  owner_name?: string;
  owner_email?: string;
};
