import { initializeApp, getApps } from 'firebase/app';
import ReactNativeAsyncStorage from '@react-native-async-storage/async-storage';
import { connectAuthEmulator, getAuth, initializeAuth } from 'firebase/auth';
// firebase/auth only ships web typings; the RN persistence helper lives in @firebase/auth.
import { getReactNativePersistence } from '@firebase/auth';
import { getFirestore, connectFirestoreEmulator } from 'firebase/firestore';
import { getFunctions, connectFunctionsEmulator } from 'firebase/functions';
import { getStorage, connectStorageEmulator } from 'firebase/storage';
import {
  FIREBASE_FUNCTIONS_REGION,
  getEmulatorHost,
  getFirebasePublicConfig,
  useFirebaseEmulator,
} from './config';
import { initializeMobileAppCheck } from './appCheck';

const firebaseConfig = getFirebasePublicConfig();

const app =
  getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

initializeMobileAppCheck(app);

function createAuth() {
  try {
    return initializeAuth(app, {
      persistence: getReactNativePersistence(ReactNativeAsyncStorage),
    });
  } catch {
    // Hot reload re-runs this module after Auth is already initialised.
    return getAuth(app);
  }
}

export const auth = createAuth();
export const db = getFirestore(app);
export const functions = getFunctions(app, FIREBASE_FUNCTIONS_REGION);
export const storage = getStorage(app);

let emulatorsConnected = false;

if (useFirebaseEmulator() && !emulatorsConnected) {
  emulatorsConnected = true;
  try {
    const host = getEmulatorHost();
    connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
    connectFirestoreEmulator(db, host, 8080);
    connectFunctionsEmulator(functions, host, 5001);
    connectStorageEmulator(storage, host, 9199);
  } catch {
    // Hot reload can re-run this module while Firebase instances stay connected.
  }
}

export { getAppCheckTokenForRequest, waitForAppCheckReady } from './appCheck';
export default app;
