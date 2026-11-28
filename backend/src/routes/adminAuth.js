/**
 * Admin sign-in by email code.
 *
 *   POST /api/admin-auth/request { email }        emails a 6-digit code
 *   POST /api/admin-auth/verify  { email, code }  returns a session token
 *   POST /api/admin-auth/logout                    ends that session
 *
 * Only addresses in ADMIN_EMAILS can receive a code. The reply to /request is
 * the same whether or not the address is an admin, so the endpoint cannot be
 * used to discover admin addresses. Codes and tokens are stored only as
 * SHA-256 hashes. A code lasts 10 minutes and allows 5 attempts; a session
 * lasts 12 hours.
 */
import crypto from 'node:crypto';
import express from 'express';
import { config } from '../config.js';
import { one, query } from '../db.js';
import { verifyFirebaseIdToken } from '../firebaseAuth.js';
import { sendMail } from '../mailer.js';
import { rateLimit } from '../middleware.js';
import { HttpError, normaliseEmail, randomToken, sha256 } from '../util.js';

export const adminAuthRouter = express.Router();

const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const RESEND_SECONDS = 60;
export const ADMIN_SESSION_HOURS = 12;

const isAdminEmail = email => Boolean(email) && config.adminEmails.includes(email);

const codeHash = (email, code) => sha256(`${email}:${code}:${config.sessionSecret}`);

const GENERIC =
  'If that address belongs to an admin, a sign-in code is on its way. It expires in 10 minutes.';

adminAuthRouter.post('/request', rateLimit(5, 15 * 60_000), async (req, res) => {
  const email = normaliseEmail(req.body?.email);
  if (!email) throw new HttpError(400, 'Enter a valid email address.');

  if (isAdminEmail(email)) {
    const recent = await one(
      `SELECT 1 FROM admin_codes WHERE email = $1 AND created_at > now() - make_interval(secs => $2)`,
      [email, RESEND_SECONDS]
    );
    if (recent) {
      throw new HttpError(429, 'A code was sent less than a minute ago. Check your inbox, or wait a minute to ask again.');
    }

    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    await query(
      `INSERT INTO admin_codes (email, code_hash, expires_at, attempts, created_at)
       VALUES ($1, $2, now() + make_interval(mins => $3), 0, now())
       ON CONFLICT (email) DO UPDATE SET code_hash = EXCLUDED.code_hash,
         expires_at = EXCLUDED.expires_at, attempts = 0, created_at = now()`,
      [email, codeHash(email, code), CODE_MINUTES]
    );

    try {
      await sendMail({
      to: email,
      subject: `Your PHBL Naturals admin code: ${code}`,
      text:
        `Your sign-in code for the PHBL Naturals admin panel is ${code}.\n\n` +
        `It expires in ${CODE_MINUTES} minutes. If you did not ask for it, you can ignore this email; ` +
        'nobody can sign in without the code.',
      html:
        `<div style="font-family:Arial,sans-serif;font-size:16px;color:#13261a">
           <p>Your sign-in code for the PHBL Naturals admin panel is:</p>
           <p style="font-size:32px;font-weight:700;letter-spacing:6px;margin:16px 0">${code}</p>
           <p>It expires in ${CODE_MINUTES} minutes.</p>
           <p style="color:#4c5f51;font-size:14px">If you did not ask for this code, ignore this email. Nobody can sign in without it.</p>
         </div>`
      });
    } catch (error) {
      // Nothing was delivered: clear the code so the admin can ask again at once.
      await query('DELETE FROM admin_codes WHERE email = $1', [email]);
      throw error;
    }
  }

  res.json({ ok: true, message: GENERIC });
});

adminAuthRouter.post('/verify', rateLimit(20, 15 * 60_000), async (req, res) => {
  const email = normaliseEmail(req.body?.email);
  const code = String(req.body?.code ?? '').replace(/\D/g, '');
  const fail = () => new HttpError(401, 'That code is not correct or has expired. Ask for a new one.');

  if (!email || code.length !== 6 || !isAdminEmail(email)) throw fail();

  const row = await one(
    `SELECT code_hash, attempts, expires_at > now() AS live FROM admin_codes WHERE email = $1`,
    [email]
  );
  if (!row || !row.live || row.attempts >= MAX_ATTEMPTS) throw fail();

  const expected = Buffer.from(row.code_hash);
  const given = Buffer.from(codeHash(email, code));
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    await query('UPDATE admin_codes SET attempts = attempts + 1 WHERE email = $1', [email]);
    throw fail();
  }

  // A code works once.
  await query('DELETE FROM admin_codes WHERE email = $1', [email]);

  const token = randomToken(32);
  const { expires_at: expiresAt } = await one(
    `INSERT INTO admin_sessions (token_hash, email, expires_at)
     VALUES ($1, $2, now() + make_interval(hours => $3)) RETURNING expires_at`,
    [sha256(token), email, ADMIN_SESSION_HOURS]
  );

  res.json({ ok: true, token, email, expiresAt });
});

adminAuthRouter.post('/logout', async (req, res) => {
  const token = req.get('x-admin-session');
  if (token) await query('DELETE FROM admin_sessions WHERE token_hash = $1', [sha256(token)]);
  res.json({ ok: true });
});

/**
 * POST /api/admin-auth/firebase { idToken }
 *
 * Sign-in through Firebase Authentication's email link: Google emails the
 * link and, once it is clicked, the browser holds a Firebase ID token for that
 * address. The token is verified here against Google's signing keys, and only
 * a verified address on the admin list gets an admin session.
 */
adminAuthRouter.post('/firebase', rateLimit(20, 15 * 60_000), async (req, res) => {
  const payload = await verifyFirebaseIdToken(req.body?.idToken);
  const email = normaliseEmail(payload.email);

  // Email + password accounts are created by the shop in the Firebase console
  // (public sign-up is switched off), so their address does not also need to
  // be verified. Any other kind of Firebase sign-in still must be verified.
  const provider = payload.firebase?.sign_in_provider;
  if (!email || (provider !== 'password' && payload.email_verified !== true)) {
    throw new HttpError(401, 'That sign-in did not include a verified email address.');
  }
  if (!isAdminEmail(email)) {
    throw new HttpError(403, `${email} is not an admin of this shop.`);
  }

  const token = randomToken(32);
  const { expires_at: expiresAt } = await one(
    `INSERT INTO admin_sessions (token_hash, email, expires_at)
     VALUES ($1, $2, now() + make_interval(hours => $3)) RETURNING expires_at`,
    [sha256(token), email, ADMIN_SESSION_HOURS]
  );

  res.json({ ok: true, token, email, expiresAt });
});
