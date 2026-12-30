import type { CapacitorConfig } from '@capacitor/cli';

// The Android app is a Capacitor shell around the existing web app. The WebView
// loads the public production HTTPS site so the app uses the real production
// backend with the existing same-origin auth cookies and API routes. It never
// points to a local development server. Cleartext HTTP is disabled.
const PRODUCTION_ORIGIN = 'https://fintech-app-pied-six.vercel.app';

const config: CapacitorConfig = {
  appId: 'com.countryclubpress.fintechapp',
  appName: 'Cash App',
  webDir: 'dist',
  server: {
    url: PRODUCTION_ORIGIN,
    cleartext: false,
    allowNavigation: ['fintech-app-pied-six.vercel.app'],
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#131315',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1200,
      launchAutoHide: true,
      backgroundColor: '#131315',
      androidScaleType: 'CENTER_CROP',
      showSpinner: false,
      splashFullScreen: false,
      splashImmersive: false,
    },
  },
};

export default config;
