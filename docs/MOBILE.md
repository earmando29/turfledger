# TurfLedger Mobile Packaging Guide (PWA & Capacitor)

TurfLedger works immediately as an installable **Progressive Web App (PWA)** on iOS Safari (*Share → Add to Home Screen*) and Android Chrome (*Install App*) with offline IndexedDB queuing, camera photo capture, and 1-tap Apple/Google Maps navigation.

When you want a native App Store / Play Store binary sharing the exact same React codebase, Capacitor is pre-configured in `web/capacitor.config.ts`.

## How Native Auth Works
- On Web/PWA, TurfLedger uses `HttpOnly; Secure; SameSite=Lax` session cookies.
- Inside Capacitor (`window.Capacitor`), `web/src/lib/platform.ts` automatically sends `X-Client-Platform: capacitor` and authenticates with `Authorization: Bearer <token>` against your self-hosted API (`VITE_API_BASE_URL=https://turf.peanutdevs.com`).

## Build Native iOS / Android Projects
```bash
cd web
npm install @capacitor/core @capacitor/cli @capacitor/ios @capacitor/android

# Build the web bundle targeting your production domain
VITE_API_BASE_URL=https://turf.peanutdevs.com npm run build

# Generate native shells (first time only)
npx cap add ios
npx cap add android

# Sync web assets and open IDE
npx cap sync
npx cap open ios      # Opens Xcode
npx cap open android  # Opens Android Studio
```
