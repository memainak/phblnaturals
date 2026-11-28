/**
 * Admin sign-in with Firebase Authentication (email + password).
 *
 * Passwords are held by Firebase (Google), never by the shop. After a
 * successful sign-in the browser gets a Firebase ID token, which the shop's
 * server verifies and swaps for an admin session; only addresses on the
 * server's admin list are let in. "Forgot password?" asks Firebase to email a
 * reset link.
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

let loaded = null;
function firebase() {
  loaded ??= Promise.all([import(`${SDK}/firebase-app.js`), import(`${SDK}/firebase-auth.js`)]).then(
    ([app, auth]) => ({ auth, instance: auth.getAuth(app.initializeApp(FIREBASE_CONFIG)) })
  );
  return loaded;
}

const WRONG = 'That email and password do not match an admin account.';

const MESSAGES = {
  'auth/invalid-credential': WRONG,
  'auth/invalid-login-credentials': WRONG,
  'auth/wrong-password': WRONG,
  'auth/user-not-found': WRONG,
  'auth/invalid-email': 'That email address does not look right.',
  'auth/user-disabled': 'This admin account has been disabled in Firebase.',
  'auth/too-many-requests': 'Too many attempts, or a verification email was sent very recently. Wait a few minutes and try again.',
  'auth/operation-not-allowed': 'Email/Password sign-in is not switched on in Firebase yet (Authentication → Sign-in method → Email/Password).',
  'auth/network-request-failed': 'Could not reach Google. Check your internet connection and try again.'
};

export const friendlyError = error => MESSAGES[error?.code] || error?.message || 'Sign-in failed. Please try again.';

/** Signs in with Firebase and returns a Firebase ID token. */
export async function signInWithPassword(email, password) {
  const { auth, instance } = await firebase();
  const credential = await auth.signInWithEmailAndPassword(instance, email, password);

  // Accounts added in the Firebase console start unverified, and the server
  // only accepts verified admin emails. Send the verification email once, and
  // ask the admin to click it and sign in again.
  if (!credential.user.emailVerified) {
    await auth.sendEmailVerification(credential.user, { url: `${location.origin}/admin` });
    auth.signOut(instance).catch(() => {});
    const error = new Error(
      `One-time step: we’ve emailed a verification link to ${email}. Click it (check spam too), then sign in again here.`
    );
    error.code = 'phbl/verify-email';
    throw error;
  }

  const idToken = await credential.user.getIdToken();
  // The shop keeps its own admin session; the Firebase one is not needed.
  auth.signOut(instance).catch(() => {});
  return idToken;
}

/** Firebase emails a password-reset link (silently, if no such account). */
export async function sendPasswordReset(email) {
  const { auth, instance } = await firebase();
  try {
    await auth.sendPasswordResetEmail(instance, email, { url: `${location.origin}/admin` });
  } catch (error) {
    // Do not reveal whether an account exists.
    if (error?.code !== 'auth/user-not-found') throw error;
  }
}
