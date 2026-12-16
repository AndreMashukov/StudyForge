import path from 'path';
import dotenv from 'dotenv';
import { ExpoConfig, ConfigContext } from 'expo/config';

const workspaceRoot = path.resolve(__dirname, '..');
// USB launches can override the emulator connection while build settings follow the file order below.
const emulatorOverrides: Readonly<Record<string, string | undefined>> = {
  NX_PUBLIC_USE_FIREBASE_EMULATOR: process.env.NX_PUBLIC_USE_FIREBASE_EMULATOR,
  NX_PUBLIC_FIREBASE_EMULATOR_HOST: process.env.NX_PUBLIC_FIREBASE_EMULATOR_HOST,
};

dotenv.config({ path: path.join(workspaceRoot, '.env') });
dotenv.config({
  path: path.join(workspaceRoot, '.env.mobile'),
  override: true,
});
dotenv.config({ path: path.join(workspaceRoot, '.env.dev'), override: true });
// Personal overrides last — must win over .env.dev / .env.mobile
dotenv.config({ path: path.join(workspaceRoot, '.env.local'), override: true });

const FIREBASE_PUBLIC_ENV_KEYS = [
  'NX_PUBLIC_FIREBASE_API_KEY',
  'NX_PUBLIC_FIREBASE_AUTH_DOMAIN',
  'NX_PUBLIC_FIREBASE_PROJECT_ID',
  'NX_PUBLIC_FIREBASE_STORAGE_BUCKET',
  'NX_PUBLIC_FIREBASE_MESSAGING_SENDER_ID',
  'NX_PUBLIC_FIREBASE_APP_ID',
  'NX_PUBLIC_USE_FIREBASE_EMULATOR',
  'NX_PUBLIC_FIREBASE_EMULATOR_HOST',
  'NX_PUBLIC_FIREBASE_APPCHECK_DEBUG_TOKEN',
  'NX_PUBLIC_WEB_APP_ORIGIN',
  'NX_PUBLIC_DOCUMENT_VOICE_ENABLED',
] as const;

function readFirebasePublicEnv(): Record<string, string> {
  const values: Record<string, string> = {};
  for (const key of FIREBASE_PUBLIC_ENV_KEYS) {
    const value = emulatorOverrides[key] ?? process.env[key];
    if (value) {
      values[key] = value;
    }
  }
  return values;
}

const firebasePublicEnv = readFirebasePublicEnv();
const projectId =
  firebasePublicEnv.NX_PUBLIC_FIREBASE_PROJECT_ID ?? 'study-forge-202604';

/** `mobileUiColors.background`; native config needs it as hex. */
const APP_BACKGROUND = '#212121';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  // Display name only. Slug, scheme and bundle IDs stay so installs and App Check registrations carry over.
  name: 'StudyForge',
  slug: 'studyforge-capture',
  version: '1.0.0',
  orientation: 'portrait',
  scheme: 'studyforge',
  userInterfaceStyle: 'dark',
  backgroundColor: APP_BACKGROUND,
  splash: { backgroundColor: APP_BACKGROUND },
  androidStatusBar: {
    barStyle: 'light-content',
    backgroundColor: APP_BACKGROUND,
  },
  ios: {
    supportsTablet: true,
    bundleIdentifier: 'io.studyforge.capture',
    googleServicesFile: './GoogleService-Info.plist',
    infoPlist: {
      NSCameraUsageDescription:
        'StudyForge needs camera access to scan documents and send them to your library.',
    },
  },
  android: {
    package: 'io.studyforge.capture',
    googleServicesFile: './google-services.json',
    permissions: ['android.permission.CAMERA'],
  },
  plugins: [
    '@react-native-firebase/app',
    '@react-native-firebase/app-check',
    [
      'expo-build-properties',
      {
        ios: {
          extraPods: [
            { name: 'GoogleUtilities', modular_headers: true },
            { name: 'RecaptchaInterop', modular_headers: true },
          ],
        },
      },
    ],
    './plugins/withAndroidGradleCompat.js',
    'expo-router',
    'expo-dev-client',
    [
      'expo-camera',
      {
        cameraPermission:
          'Allow StudyForge to capture documents with your camera.',
      },
    ],
    'expo-ocr-kit',
    // Narration keeps playing with the phone locked (ADR 013): adds the iOS audio
    // background mode and the Android media playback foreground service.
    [
      'expo-audio',
      {
        enableBackgroundPlayback: true,
        microphonePermission:
          'Allow StudyForge to use your microphone during Voice Study.',
      },
    ],
    [
      '@daily-co/config-plugin-rn-daily-js',
      {
        enableCamera: false,
        microphonePermission:
          'Allow StudyForge to use your microphone during Voice Study.',
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission:
          'Allow StudyForge to read photos you choose to add to your library.',
        cameraPermission:
          'Allow StudyForge to capture documents with your camera.',
      },
    ],
  ],
  extra: {
    eas: {
      projectId: process.env.EAS_PROJECT_ID,
    },
    firebaseProjectId: projectId,
    ...firebasePublicEnv,
  },
});
