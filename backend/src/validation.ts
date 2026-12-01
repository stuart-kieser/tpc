import { z } from 'zod';
export const categories = [
  'Outdoors',
  'Books',
  'Arts & culture',
  'Food & drink',
  'Games & socials',
  'Music',
] as const;
export const cities = [
  'Cape Town',
  'Johannesburg',
  'Durban',
  'Pretoria',
  'Gqeberha',
  'Stellenbosch',
] as const;
const logoPattern = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/;

const venueLogo = z
  .string({ error: 'Upload a venue logo.' })
  .max(349552, 'The logo must be 256 KB or smaller.')
  .refine((value) => {
    const match = logoPattern.exec(value);
    if (!match) return false;
    const [, format, encoded] = match;
    const image = Buffer.from(encoded, 'base64');
    if (image.length > 256 * 1024 || image.toString('base64') !== encoded) return false;
    switch (format) {
      case 'png':
        return image.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
      case 'jpeg':
        return image.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
      case 'webp':
        return (
          image.toString('ascii', 0, 4) === 'RIFF' && image.toString('ascii', 8, 12) === 'WEBP'
        );
      default:
        return false;
    }
  }, 'Upload a PNG, JPEG or WebP logo.');

export const venueSchema = z.object({
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().min(20).max(2000),
  city: z.enum(cities),
  address: z.string().trim().min(5).max(200),
  category: z.string().trim().min(2).max(50),
  website: z.union([z.literal(''), z.url().refine((v) => /^https?:\/\//.test(v))]).default(''),
  logo: venueLogo,
});
export const venueUpdateSchema = venueSchema.partial({ logo: true });
const eventDetails = z.object({
  title: z.string().trim().min(5).max(120),
  description: z.string().trim().min(30).max(5000),
  category: z.enum(categories),
  starts_at: z.iso
    .datetime({ offset: true })
    .refine((v) => new Date(v).getTime() > Date.now(), 'Choose a future date'),
  duration: z.number().int().min(15).max(1440),
  capacity: z.number().int().min(1).max(1000),
  image: z.enum(['coffee', 'books', 'clay', 'dinner', 'garden', 'music']).default('coffee'),
  status: z.enum(['draft', 'pending']).default('draft'),
});
const locationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  address: z.string().trim().min(5).max(200),
  city: z.enum(cities),
  directions_url: z.union([z.literal(''), z.url({ protocol: /^https?$/ }).max(2000)]).default(''),
});
export const eventSchema = eventDetails.and(
  z.union([
    z.object({ venue_id: z.string().min(1), location: z.null().optional() }),
    z.object({ venue_id: z.null().optional(), location: locationSchema }),
  ]),
);
