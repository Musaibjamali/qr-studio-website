# Android App Packaging Guide (TWA / Google Play)

## 1. Suitability Assessment
QR Studio is already structured for Android packaging via **Trusted Web Activity (TWA)**:
- **100% Client-Side Engine**: Core QR generation, Print Studio, Bulk CSV/ZIP, and Saved Designs run locally without a required backend.
- **PWA Ready**: Includes `manifest.webmanifest`, `192Ã—192` and `512Ã—512` PNG + maskable icons, `theme-color`, and a Service Worker (`sw.js`) with an honest `/offline.html` fallback.
- **Responsive Mobile UI**: Verified at `390Ã—844` mobile viewport with zero horizontal overflow.
- **Camera Scanner**: Uses standard `navigator.mediaDevices.getUserMedia` + `jsQR`, which works inside Chrome-backed TWA once `CAMERA` permission is declared.

> **Status Note**: No `.apk` or `.aab` binary has been compiled yet. Packaging requires running Bubblewrap / Android SDK in a local or CI environment after deploying the web app to an HTTPS domain.

## 2. Recommended Packaging Workflow (Bubblewrap TWA)
1. Deploy `dist/` (and `server.js` if using `/api/contact`) to your production HTTPS domain (e.g., `https://qr-studio-website.enzonic.dev`).
2. Install Bubblewrap CLI on your build machine:
   ```bash
   npm install -g @bubblewrap/cli
   ```
3. Initialize the Android project from the live manifest:
   ```bash
   bubblewrap init --manifest=https://qr-studio-website.enzonic.dev/manifest.webmanifest
   ```
4. Ensure `AndroidManifest.xml` includes camera permission if you want live camera QR scanning inside the TWA:
   ```xml
   <uses-permission android:name="android.permission.CAMERA" />
   ```
5. Build the signed Android App Bundle (`.aab`) for Google Play:
   ```bash
   bubblewrap build
   ```
6. Update `dist/.well-known/assetlinks.json` with your signing key's SHA-256 fingerprint so Chrome hides the browser URL bar in standalone TWA mode.
