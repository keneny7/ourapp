# Tmovies Mobile (Expo + React Native + TypeScript)

Cross-platform **iOS** and **Android** social cinema & 1v1 Ping-Pong app built with Expo and TypeScript, paired with Firebase Auth/Firestore and the Socket.io real-time server (`../server.ts`).

## Architecture
- **4-Tab Navigation**: Theater, Friends Live, Ping-Pong 1v1, Profile.
- **Permanent Friends & Ask-to-Join**: Firebase Auth + Firestore persist `@username` handles, uploaded avatars, and accepted friendships. Socket.io delivers live watching status, floating **Allow / Decline** join popups, and `<20ms` 1v1 Ping-Pong synchronization.
- **Synchronized Theater & Live Google Browser**: `react-native-webview` defaulting to `https://www.google.com` with interactive Address/Search bar, Back/Forward/Refresh, Desktop/Mobile User-Agent toggle, built-in pop-up/ad redirect blocking, and a bidirectional JS bridge syncing URL navigation, scroll position, clicks, and `<video>` playback with anti-loop protection. Also includes YouTube IFrame, `expo-av` streams, `● LIVE SYNCED` HUD, Shared vs Host-Only control mode, Force Re-Sync, and WebRTC screen-broadcast + remote command relay.

## Setup & Running Locally
1. Start the backend from the repository root:
   ```bash
   npm install
   npm run dev
   ```
2. Install mobile dependencies in `/mobile`:
   ```bash
   cd mobile
   npm install
   ```
3. Set `EXPO_PUBLIC_SERVER_URL` to your LAN IP or deployed Cloud Run service URL:
   ```bash
   export EXPO_PUBLIC_SERVER_URL="http://192.168.1.42:3000"
   npx expo start
   ```
4. For native WebRTC Screen Broadcast (`react-native-webrtc`), generate native projects before building:
   ```bash
   npx expo prebuild
   ```
5. Build native binaries via EAS:
   ```bash
   eas build -p android --profile preview   # .apk / .aab
   eas build -p ios --profile production    # .ipa
   ```
