import { z } from 'zod';

export const passwordRule = z.string().default('')
  .refine((v) => v.length >= 12 && v.length <= 128, 'Password must be 12 to 128 characters.')
  .refine((v) => /[A-Z]/.test(v), 'Password needs a capital letter.')
  .refine((v) => /[a-z]/.test(v), 'Password needs a small letter.')
  .refine((v) => /[^A-Za-z0-9]/.test(v), 'Password needs a symbol.');

export const registerSchema = z
  .object({
    email: z.string().trim().toLowerCase().default('')
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address.'),
    phone: z.string().default('')
      .transform((v) => v.replace(/\s/g, ''))
      .refine((v) => v === '' || /^\+?\d{9,15}$/.test(v), 'Enter a valid phone number.'),
    password: passwordRule,
    consent: z.string().optional()
      .refine((v) => v === 'on', 'Please confirm your age and consent.'),
  })
  .refine((data) => data.email || data.phone, 'Enter an email or a phone number.');