const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const SPLASH_LOGO_XML = `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="288dp"
    android:height="288dp"
    android:viewportWidth="288"
    android:viewportHeight="288">
    <path
        android:fillColor="#212121"
        android:pathData="M0,0h288v288h-288z" />
</vector>
`;

/**
 * Splash config sets a background only. Android 12 still requires
 * windowSplashScreenAnimatedIcon, and prebuild references splashscreen_logo
 * without writing the drawable.
 */
function withSplashLogoDrawable(config) {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const drawableDir = path.join(
        config.modRequest.platformProjectRoot,
        'app/src/main/res/drawable',
      );
      fs.mkdirSync(drawableDir, { recursive: true });
      fs.writeFileSync(path.join(drawableDir, 'splashscreen_logo.xml'), SPLASH_LOGO_XML);
      return config;
    },
  ]);
}

/** Pin Gradle 8.14.3 — Gradle 9 + foojay 0.5.0 breaks RN 0.83 until upstream bumps foojay. */
function withGradleWrapperCompat(config) {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const file = path.join(
        config.modRequest.platformProjectRoot,
        'gradle/wrapper/gradle-wrapper.properties',
      );
      const content = fs.readFileSync(file, 'utf8');
      const next = content.replace(
        /distributionUrl=.*gradle-[\d.]+-bin\.zip/,
        'distributionUrl=https\\://services.gradle.org/distributions/gradle-8.14.3-bin.zip',
      );
      fs.writeFileSync(file, next);
      return config;
    },
  ]);
}

module.exports = function withAndroidGradleCompat(config) {
  return withSplashLogoDrawable(withGradleWrapperCompat(config));
};
