import type { Persistence } from 'firebase/auth';

/**
 * `@firebase/auth` lists its web typings before the `react-native` ones, so TypeScript never
 * sees the RN-only persistence helper. Metro resolves the RN build at runtime, where it exists.
 */
declare module '@firebase/auth' {
  interface ReactNativeAsyncStorage {
    setItem(key: string, value: string): Promise<void>;
    getItem(key: string): Promise<string | null>;
    removeItem(key: string): Promise<void>;
  }

  export function getReactNativePersistence(
    storage: ReactNativeAsyncStorage,
  ): Persistence;
}
