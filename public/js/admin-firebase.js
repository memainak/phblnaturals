/**
 * Admin sign-in with a Firebase Authentication email link.
 *
 * Firebase (Google) emails the link, so the site needs no mail server. When the
 * link is opened, the browser receives a Firebase ID token, which the shop's
 * server verifies and swaps for an admin session. Only addresses on the
 * server's admin list are let in.
 *
 * The web config below is public by design: it identifies the Firebase
 * project and grants no access on its own.
 */
const FIREBASE_CONFIG = {
  apiKey: 'AIzaSyDK2jC0n1wjR15wTEEzp4osLvW7UvymxVQ',
  authDomain: 'phblnaturals-50d1c.firebaseapp.com',
  projectId: 'phblnaturals-50d1c',
  appId: '1:821141343896:web:1e8ff9b0eaff1f06698aed',
  messagingSenderId: '821141343896'
};

const SDK = 'https://www.gstatic.com/firebasejs/10.12.2';
const EMAIL_STORE = 'phbl_admin_link_email';

let loaded = null;
function firebase() {
  loaded ??= Promise.all([import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`)]).then(
    ([app, auth]) => ({ auth, instance: auth.getAuth(app.initializeApp(FIREBASE_CONFIG)) })
  );
  return loaded;
}

const MESSAGES = {
  'auth/operation-not-allowed': 'Email link sign-in is not switched on in Firebase yet (Authentication → Sign-in method → Email/Password → Email link).',
  'auth/unauthorized-continue-uri': 'This website address is not on Firebase’s authorised domains list yet (Authentication → Settings → Authorised domains).',
  'auth/invalid-email': 'That email address does not look right.',
  'auth/invalid-action-code': 'This sign-in link has already been used or has expired. Ask for a new one.',
  'auth/expired-action-code': 'This sign-in link has expired. Ask for a new one.',
  'auth/quota-exceeded': 'Too many sign-in emails were sent today. Try again later or use the admin key.',
  'auth/network-request-failed': 'Could not reach Google. Check your internet connection and try again.'
};

export const friendlyError = error => MESSAGES[error?.code] || error?.message || 'Sign-in failed. Please try again.';

/** True when this page was opened from a Firebase sign-in link. */
export function isSignInLink() {
  const p = new URLSearchParams(location.search);
  return p.get('mode') === 'signIn' && p.has('oobCode');
}

export const rememberedEmail = () => {
  try {
    return localStorage.getItem(EMAIL_STORE) || '';
  } catch {
    return '';
  }
};

export async function sendSignInLink(email) {
  const { auth, instance } = await firebase();
  await auth.sendSignInLinkToEmail(instance, email, {
    url: `${location.origin}/admin`,
    handleCodeInApp: true
  });
  try {
    localStorage.setItem(EMAIL_STORE, email);
  } catch {
    /* the email will be asked for again when the link is opened */
  }
}

/** Completes sign-in from the link; returns a Firebase ID token. */
export async function finishSignIn(email) {
  const { auth, instance } = await firebase();
  const credential = await auth.signInWithEmailLink(instance, email, location.href);
  const idToken = await credential.user.getIdToken();
  try {
    localStorage.removeItem(EMAIL_STORE);
  } catch {
    /* ignore */
  }
  // The shop keeps its own admin session; the Firebase one is not needed.
  auth.signOut(instance).catch(() => {});
  return idToken;
}
