import { z } from 'zod';

// An empty box becomes null
const text = z.string().trim().max(120).default('').transform((v) => v || null);
const id = z.string().regex(/^\d*$/).default('').transform((v) => (v ? Number(v) : null));
const choice = (options) => z.enum(['', ...options]).default('').transform((v) => v || null);

export const personSchema = z.object({
  fullName: z.string().trim().min(3, 'Enter the full name.').max(120),
  gender: choice(['male', 'female']),
  dateOfBirth: z.string().default('')
    .refine((v) => !v || (!Number.isNaN(Date.parse(v)) && new Date(v) <= new Date()), 'Check the date of birth.')
    .transform((v) => v || null),
  phone: text,
  email: z.string().trim().toLowerCase().default('')
    .refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address.')
    .transform((v) => v || null),
  householdId: id,
  newHousehold: text,
  householdRole: choice(['head', 'spouse', 'child', 'dependent_ward', 'relative', 'staff_other']),
  outstationId: id,
  fatherId: id,
  motherId: id,
  zakaCard: z.string().trim().toUpperCase().max(40).default('').transform((v) => v || null),
  issueZaka: z.string().optional().transform((v) => v === 'on'),
});
