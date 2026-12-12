import { SERVER_CONFIG } from '../config';
import { DemoMemoryRepository } from './demoRepository';
import { FirestoreRepository } from './firestoreRepository';
import type { BookieRepository } from './types';

export { HttpError, type AuthUserContext, type BookieRepository } from './types';

export function createRepository(): BookieRepository {
  if (SERVER_CONFIG.mode === 'firebase') {
    return new FirestoreRepository();
  }
  if (SERVER_CONFIG.isProd) {
    console.warn(
      [
        '========================================================================',
        '[bookie] WARNING: Running in DEMO MODE under NODE_ENV=production!',
        '[bookie] No Firebase Admin credentials were detected.',
        '[bookie] User accounts and bookings will NOT persist across restarts.',
        '[bookie] Configure FIREBASE_SERVICE_ACCOUNT_JSON (raw or Base64 JSON) or',
        '[bookie] FIREBASE_PROJECT_ID + FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY',
        '[bookie] to activate persistent Firestore Mode.',
        '========================================================================',
      ].join('\n')
    );
  }
  return new DemoMemoryRepository();
}
