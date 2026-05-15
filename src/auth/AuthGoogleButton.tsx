/**
 * Opens Google's account picker / consent in an in-app browser, then signs into local SQLite
 * via {@link signInWithGoogleUserInfo}. Requires `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` in `.env`.
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Constants from 'expo-constants';
import * as WebBrowser from 'expo-web-browser';
import { useGoogleIdTokenAuthRequest } from './useGoogleIdTokenAuthRequest';

import { signInWithGoogleUserInfo } from '../database/auth';
import { parseGoogleIdTokenPayload } from './parseGoogleIdToken';
import { fontSize, fontWeight, spacing } from '../theme';

WebBrowser.maybeCompleteAuthSession();

export type AuthGoogleButtonUser = { name: string; email: string; phone: string };

type ThemeSlice = {
  border: string;
  surface: string;
  text: string;
};

type Props = {
  theme: ThemeSlice;
  fontFamilyBody: string;
  disabled?: boolean;
  onAuthenticated: (user: AuthGoogleButtonUser) => void;
  showAlert: (title: string, message: string) => void;
};

type GoogleAuthExtra = {
  googleWebClientId?: string;
  googleIosClientId?: string;
  googleAndroidClientId?: string;
};

/**
 * Web client id from `.env` (`EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`) or `app.json` → `expo.extra` (e.g. EAS env → extra).
 */
function resolveGoogleClientIds(): { web: string; ios: string; android: string } | null {
  const extra = Constants.expoConfig?.extra as GoogleAuthExtra | undefined;
  const web = (
    process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ||
    extra?.googleWebClientId ||
    ''
  ).trim();
  if (!web) return null;
  const ios = (
    process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ||
    extra?.googleIosClientId ||
    web
  ).trim();
  const android = (
    process.env.EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID ||
    extra?.googleAndroidClientId ||
    web
  ).trim();
  return { web, ios, android };
}

function AuthGoogleButtonInner({
  theme,
  fontFamilyBody,
  disabled,
  onAuthenticated,
  showAlert,
  clientIds,
}: Props & { clientIds: { web: string; ios: string; android: string } }) {
  const [request, response, promptAsync] = useGoogleIdTokenAuthRequest({
    webClientId: clientIds.web,
    iosClientId: clientIds.ios,
    androidClientId: clientIds.android,
    selectAccount: true,
  });

  const [busy, setBusy] = useState(false);
  const handledIdTokenRef = useRef<string | null>(null);
  const signInFlightRef = useRef(false);

  const finishWithToken = useCallback(
    async (idToken: string) => {
      if (handledIdTokenRef.current === idToken) return;
      if (signInFlightRef.current) return;
      signInFlightRef.current = true;
      setBusy(true);
      try {
        const claims = parseGoogleIdTokenPayload(idToken);
        const sub = typeof claims?.sub === 'string' ? claims.sub : '';
        const email = typeof claims?.email === 'string' ? claims.email : '';
        const name = typeof claims?.name === 'string' ? claims.name : '';
        if (claims?.email_verified === false) {
          showAlert('Google sign-in', 'This Google account email is not verified. Please verify it with Google first.');
          return;
        }
        if (!sub || !email) {
          showAlert('Google sign-in', 'Could not read your Google profile. Try again.');
          return;
        }
        const user = await signInWithGoogleUserInfo({ sub, email, name });
        handledIdTokenRef.current = idToken;
        onAuthenticated({ name: user.name, email: user.email, phone: user.phone });
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Google sign-in failed.';
        showAlert('Google sign-in', msg);
      } finally {
        signInFlightRef.current = false;
        setBusy(false);
      }
    },
    [onAuthenticated, showAlert],
  );

  useEffect(() => {
    if (!response) return;
    if (response.type === 'success') {
      const idToken = response.params.id_token ? String(response.params.id_token) : '';
      if (idToken) {
        void finishWithToken(idToken);
      } else {
        showAlert('Google sign-in', 'No ID token returned. Check Google OAuth client configuration.');
      }
      return;
    }
    if (response.type === 'error') {
      const desc = response.params.error_description || response.params.error || '';
      const msg =
        typeof response.error === 'object' && response.error && 'message' in response.error
          ? String((response.error as { message?: string }).message || '')
          : '';
      showAlert('Google sign-in', desc || msg || 'Google sign-in was interrupted.');
    }
  }, [response, finishWithToken, showAlert]);

  const onPress = async () => {
    if (disabled || busy || !request) return;
    setBusy(true);
    try {
      await promptAsync();
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not open Google sign-in.';
      showAlert('Google sign-in', msg);
    } finally {
      setBusy(false);
    }
  };

  const loading = busy || !request;

  return (
    <Pressable
      onPress={() => void onPress()}
      disabled={disabled || loading}
      style={({ pressed }) => [
        styles.googleBtn,
        { borderColor: theme.border, backgroundColor: theme.surface },
        pressed && styles.googleBtnPressed,
        (disabled || loading) && styles.googleBtnDisabled,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={theme.text} />
      ) : (
        <Ionicons name="logo-google" size={22} color={theme.text} />
      )}
      <Text style={[styles.googleBtnText, { color: theme.text, fontFamily: fontFamilyBody }]}>
        Continue with Google
      </Text>
    </Pressable>
  );
}

export function AuthGoogleButton({ theme, fontFamilyBody, disabled, onAuthenticated, showAlert }: Props) {
  const ids = resolveGoogleClientIds();

  if (!ids) {
    return (
      <Pressable
        onPress={() =>
          showAlert(
            'Google sign-in',
            'Add your OAuth Web client ID, then restart Expo:\n\n' +
              '• In the project root `.env`: EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=…apps.googleusercontent.com\n\n' +
              '• Or in app.json under expo.extra: "googleWebClientId": "…"\n\n' +
              'Use the Web client from Google Cloud Console and register your app redirect URIs for that client.',
          )
        }
        disabled={disabled}
        style={({ pressed }) => [
          styles.googleBtn,
          { borderColor: theme.border, backgroundColor: theme.surface },
          pressed && styles.googleBtnPressed,
          disabled && styles.googleBtnDisabled,
        ]}
      >
        <Ionicons name="logo-google" size={22} color={theme.text} />
        <Text style={[styles.googleBtnText, { color: theme.text, fontFamily: fontFamilyBody }]}>
          Continue with Google
        </Text>
      </Pressable>
    );
  }

  return (
    <AuthGoogleButtonInner
      theme={theme}
      fontFamilyBody={fontFamilyBody}
      disabled={disabled}
      onAuthenticated={onAuthenticated}
      showAlert={showAlert}
      clientIds={ids}
    />
  );
}

const styles = StyleSheet.create({
  googleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    minHeight: 52,
    borderRadius: 14,
    borderWidth: 1.5,
  },
  googleBtnPressed: { opacity: 0.85 },
  googleBtnDisabled: { opacity: 0.65 },
  googleBtnText: {
    fontSize: fontSize.base,
    fontWeight: fontWeight.semibold,
  },
});
