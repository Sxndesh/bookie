import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';
import firebaseAppletConfig from '../../firebase-applet-config.json';

const firebaseConfig = {
  apiKey: firebaseAppletConfig.apiKey || (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined),
  authDomain:
    firebaseAppletConfig.authDomain || (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined),
  projectId:
    firebaseAppletConfig.projectId || (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined),
  appId: firebaseAppletConfig.appId || (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined),
};

export const isFirebaseClientConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId
);

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;
let connectedGoogleEmail: string | null = null;

export function getFirebaseAuth(): Auth | null {
  if (!isFirebaseClientConfigured) return null;
  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApps()[0] : initializeApp(firebaseConfig);
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
    onAuthStateChanged(cachedAuth, (user) => {
      connectedGoogleEmail = user?.email ? user.email.trim().toLowerCase() : null;
    });
  }
  return cachedAuth;
}

export function getConnectedGoogleEmail(): string | null {
  return connectedGoogleEmail;
}

/**
 * Standard Firebase Authentication Google Sign-In using ONLY default basic profile + email.
 * Zero Workspace or restricted Gmail OAuth scopes are requested.
 */
export async function signInWithGoogle(): Promise<{
  uid: string;
  email: string;
  fullName: string;
  idToken: string;
}> {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('auth/not-configured');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });

  const result = await signInWithPopup(auth, provider);
  const email = (result.user.email || '').trim().toLowerCase();
  const idToken = await result.user.getIdToken();
  connectedGoogleEmail = email || null;

  return {
    uid: result.user.uid,
    email,
    fullName: result.user.displayName || email.split('@')[0] || 'Player',
    idToken,
  };
}

export function formatGoogleAuthError(err: unknown): {
  isFallbackBanner: boolean;
  message: string;
} {
  const code = String((err as { code?: string })?.code || '').toLowerCase();
  const raw = String((err as Error)?.message || '').toLowerCase();

  if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
    return {
      isFallbackBanner: true,
      message:
        'Google sign-in was closed before finishing. You can try again or sign in right above with your Phone Number / Email + Password.',
    };
  }
  if (code === 'auth/popup-blocked') {
    return {
      isFallbackBanner: true,
      message:
        'Your browser blocked the Google sign-in popup. Allow popups or sign in directly above using your Phone Number or Email + Password.',
    };
  }
  if (
    code === 'auth/unauthorized-domain' ||
    raw.includes('unauthorized-domain') ||
    raw.includes('access_denied') ||
    raw.includes('403') ||
    raw.includes('verification') ||
    raw.includes('unverified') ||
    raw.includes('auth/not-configured')
  ) {
    return {
      isFallbackBanner: true,
      message:
        'Google Sign-In is temporarily unavailable on this preview domain. Please sign in or create an account with your Phone Number or Email + Password right above.',
    };
  }

  return {
    isFallbackBanner: true,
    message:
      'Could not complete Google Sign-In right now. Please sign in or create an account with your Phone Number or Email + Password right above.',
  };
}

export async function signOutFirebase(): Promise<void> {
  connectedGoogleEmail = null;
  const auth = getFirebaseAuth();
  if (auth && auth.currentUser) {
    await signOut(auth);
  }
}
