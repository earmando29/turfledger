// Capacitor iOS & Android wrapper configuration.
// Uses the exact same compiled Vite PWA output embedded in the Go server.
// Run `npx cap add ios && npx cap add android && npx cap sync` when packaging native builds.
const config = {
  appId: 'com.peanutdevs.turfledger',
  appName: 'TurfLedger',
  webDir: '../api/internal/webembed/dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'https',
  },
  ios: {
    contentInset: 'automatic',
  },
  plugins: {
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true,
    },
  },
};

export default config;
