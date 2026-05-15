# AI Fake Image and Video Detection App (Frontend)

Production-quality React Native (Expo) frontend for a real-time AI fake image and video detection app. Frontend only; no backend or AI integration. Designed for final-year computer science projects.

## Features

- **Splash Screen** – Centered logo, fade/scale animation, premium typography
- **Permission Setup** – Screen capture and overlay permissions with interactive cards and status indicators
- **Main Dashboard** – Detection status (Active/Inactive), Start/Stop with animated state, system performance indicators, FAB
- **Overlay Preview** – Simulated overlay UI, Authentic vs AI-generated result, confidence meter, expandable detail panel
- **Detection Details** – Result summary, confidence progress ring, explanation and metadata sections
- **Settings** – Toggles, detection sensitivity slider, theme switcher (light/dark/system), overlay position, battery optimization

## Design

- Minimal, modern, premium UI with consistent spacing and typography
- Light and dark themes with smooth transitions
- Soft shadows, glassmorphism-style cards, subtle gradients
- Micro-interactions via React Native Reanimated
- Responsive layout; gesture-friendly where appropriate
- Vector icons only (no emoji)

## Tech Stack

- React Native with Expo (SDK 52)
- TypeScript
- React Navigation (native stack)
- React Native Reanimated & Gesture Handler
- Expo Linear Gradient, Safe Area, Status Bar
- react-native-svg (confidence ring)

## Installation

### Prerequisites

- Node.js 18+
- npm or yarn
- Expo Go app on your phone (iOS/Android) or simulator

### Steps

1. **Install dependencies**

   ```bash
   npm install
   ```

2. **Start the development server**

   ```bash
   npx expo start
   ```

3. **Run on device**

   - Scan the QR code with Expo Go (Android) or the Camera app (iOS), or
   - Press `a` for Android emulator or `i` for iOS simulator

The app runs in Expo Go with no native build required.

### Run in web browser

1. **Start the web dev server** (must be running before you open a URL):

   ```bash
   npm run web
   ```

2. **Wait** until the terminal shows Metro is ready (e.g. `Metro waiting on exp://...` or a localhost URL).

3. **Open the app in your browser** by visiting the URL shown in the terminal, usually:
   - **http://localhost:8081**

   If you see **Connection refused**, the server is not running or not ready. Start `npm run web` in a terminal, wait for it to finish bundling, then open the URL in Chrome or Edge.

   If port 8081 is in use, start on another port:
   ```bash
   npx expo start --web --port 8082
   ```
   Then open **http://localhost:8082**.

### Optional: App icons

For a custom icon and splash in development, add to `assets/`:

- `icon.png` (1024x1024)
- `splash-icon.png`
- `adaptive-icon.png` (1024x1024, Android)

Expo Go works without these; they are needed for production builds.

## Project Structure

```
├── App.tsx                 # Entry: ThemeProvider, SafeArea, Navigation
├── app.config.js
├── src/
│   ├── components/         # Reusable UI
│   │   ├── Card.tsx
│   │   ├── Button.tsx
│   │   ├── Toggle.tsx
│   │   ├── Header.tsx
│   │   ├── StatusIndicator.tsx
│   │   ├── Slider.tsx
│   │   └── index.ts
│   ├── context/
│   │   └── ThemeContext.tsx
│   ├── navigation/
│   │   ├── RootNavigator.tsx
│   │   └── MainStack.tsx
│   ├── screens/
│   │   ├── SplashScreen.tsx
│   │   ├── PermissionSetupScreen.tsx
│   │   ├── DashboardScreen.tsx
│   │   ├── OverlayPreviewScreen.tsx
│   │   ├── DetectionDetailsScreen.tsx
│   │   └── SettingsScreen.tsx
│   └── theme/
│       ├── colors.ts
│       ├── spacing.ts
│       ├── typography.ts
│       ├── shadows.ts
│       └── index.ts
└── assets/
```

## Scripts

- `npm start` – Start Expo dev server
- `npm run android` – Open in Android
- `npm run ios` – Open in iOS simulator
- `npm run web` – Web (limited support)

## Notes

- No backend or AI logic; all detection states and values are simulated in the UI.
- Permissions are UI-only; no system permission APIs are called.
- Theme follows system by default; override in Settings (light/dark/system).

## License

MIT (or your choice for academic use).
