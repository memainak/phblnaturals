/**
 * Outgoing email. One of these, picked from the environment in this order:
 *
 *   RESEND_API_KEY            Resend (https://resend.com), over its HTTP API.
 *                             MAIL_FROM must use a domain verified in Resend.
 *   SMTP_HOST + SMTP_USER +   Any SMTP server. For Gmail: SMTP_HOST=smtp.gmail.com,
 *   SMTP_PASS                 SMTP_USER=the Gmail address, SMTP_PASS=an app password
 *                             (Google Account > Security > App passwords).
 *   MAIL_TRANSPORT=file       Development and tests only: appends each message as a
 *                             JSON line to <data dir>/mail.log. Refused in production.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { HttpError } from './util.js';

const env = name => (process.env[name] || '').trim();

export function mailTransport() {
  if (env('RESEND_API_KEY')) return 'resend';
  if (env('SMTP_HOST') && env('SMTP_USER') && env('SMTP_PASS')) return 'smtp';
  if (env('MAIL_TRANSPORT') === 'file' && config.env !== 'production') return 'file';
  return null;
}

const fromAddress = () =>
  env('MAIL_FROM') || (env('SMTP_USER') ? `PHBL Naturals <${env('SMTP_USER')}>` : 'PHBL Naturals <no-reply@phblnaturals.com>');

let smtp = null;

async function sendSmtp(message) {
  if (!smtp) {
    const { default: nodemailer } = await import('nodemailer');
    const port = Number(env('SMTP_PORT')) || 465;
    smtp = nodemailer.createTransport({
      host: env('SMTP_HOST'),
      port,
      secure: port === 465,
      auth: { user: env('SMTP_USER'), pass: env('SMTP_PASS') }
    });
  }
  await smtp.sendMail({ from: fromAddress(), ...message });
}

async function sendResend({ to, subject, text, html }) {
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: fromAddress(), to: [to], subject, text, html })
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Resend refused the email (${response.status}): ${detail.slice(0, 200)}`);
  }
}

function sendFile(message) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.appendFileSync(path.join(config.dataDir, 'mail.log'), `${JSON.stringify({ ...message, at: new Date().toISOString() })}\n`);
}

/** Sends one email, or throws 503 when no mail service is configured. */
export async function sendMail(message) {
  const transport = mailTransport();
  if (!transport) {
    const error = new HttpError(503, 'Email is not set up on this server yet, so sign-in codes cannot be sent. Use the admin key instead.');
    error.expose = true; // safe and useful to show, even in production
    throw error;
  }
  try {
    if (transport === 'resend') await sendResend(message);
    else if (transport === 'smtp') await sendSmtp(message);
    else sendFile(message);
  } catch (error) {
    console.error('[mail] send failed', error);
    const failure = new HttpError(502, 'The sign-in email could not be sent. Please try again in a minute.');
    failure.expose = true;
    throw failure;
  }
}
