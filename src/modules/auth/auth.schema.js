import { z } from 'zod';

export const passwordRule = z.string().default('')
  .refine((v) => v.length >= 12 && v.length <= 128, 'Password must be 12 to 128 characters.')
  .refine((v) => /[A-Z]/.test(v), 'Password needs a capital letter.')
  .refine((v) => /[a-z]/.test(v), 'Password needs a small letter.')
  .refine((v) => /[^A-Za-z0-9]/.test(v), 'Password needs a symbol.');