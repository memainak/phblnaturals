/**
 * Verifies Firebase Authentication ID tokens without the Admin SDK.
 *
 * A Firebase ID token is a JWT signed (RS256) by Google. It is valid when:
 *   - the signature matches one of Google's published certificates for
 *     securetoken@system.gserviceaccount.com (looked up by the token's "kid")
 *   - aud is our Firebase project id, iss is https://securetoken.google.com/<id>
 *   - it has not expired, was issued in the past, and has a subject (user id)
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens#verify_id_tokens_using_a_third-party_jwt_library
 */
import crypto from 'node:crypto';
import { HttpError } from './util.js';

const CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export const FIREBASE_PROJECT_ID = (process.env.FIREBASE_PROJECT_ID || 'phblnaturals-50d1c').trim();

let certCache = { certs: null, expires: 0 };

async function googleCerts() {
  if (certCache.certs && certCache.expires > Date.now()) return certCache.certs;
  const response = await fetch(CERTS_URL);
  if (!response.ok) throw new Error(`Could not fetch Google signing certificates (${response.status})`);
  const maxAge = Number(/max-age=(\d+)/.exec(response.headers.get('cache-control') || '')?.[1]) || 3600;
  certCache = { certs: await response.json(), expires: Date.now() + maxAge * 1000 };
  return certCache.certs;
}

const b64urlJson = part => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));

/** Returns the verified token payload, or throws 401. */
export async function verifyFirebaseIdToken(idToken) {
  const reject = reason => {
    const error = new HttpError(401, 'The sign-in link could not be verified. Please request a new one.');
    error.reason = reason;
    return error;
  };

  const parts = String(idToken || '').split('.');
  if (parts.length !== 3) throw reject('malformed');

  let header, payload;
  try {
    header = b64urlJson(parts[0]);
    payload = b64urlJson(parts[1]);
  } catch {
    throw reject('undecodable');
  }

  if (header.alg !== 'RS256' || !header.kid) throw reject('bad header');

  const certs = await googleCerts();
  const pem = certs[header.kid];
  if (!pem) throw reject('unknown key');

  const valid = crypto
    .createVerify('RSA-SHA256')
    .update(`${parts[0]}.${parts[1]}`)
    .verify(new crypto.X509Certificate(pem).publicKey, Buffer.from(parts[2], 'base64url'));
  if (!valid) throw reject('bad signature');

  const now = Math.floor(Date.now() / 1000);
  const skew = 300;
  if (payload.aud !== FIREBASE_PROJECT_ID) throw reject('wrong audience');
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) throw reject('wrong issuer');
  if (!payload.sub || typeof payload.sub !== 'string') throw reject('no subject');
  if (!(payload.exp > now - skew)) throw reject('expired');
  if (!(payload.iat <= now + skew)) throw reject('issued in the future');

  return payload;
}
