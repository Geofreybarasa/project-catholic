import { hash } from '@node-rs/argon2';
import { pool } from '../../config/db.js';

export async function registerUser({ email, phone, password }) {
  const passwordHash = await hash(password);
  try {
    await pool.query(
      `INSERT INTO users (email, phone, password_hash, consented_at)
       VALUES ($1, $2, $3, now())`,
      [email || null, phone || null, passwordHash],
    );
  } catch (error) {
    // 23505 means the email or phone is already registered.
    // Stay quiet, so strangers cannot find out who has an account.
    if (error.code !== '23505') throw error;
  }
}