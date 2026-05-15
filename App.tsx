import 'react-native-gesture-handler';

/**
 * App entry: ThemeProvider and RootNavigator.
 * Loads Quicksand font before showing app. GestureHandlerRootView required for react-native-gesture-handler.
 */

import { Buffer } from 'buffer';
import React, { useCallback, useEffect, useState } from 'react';

if (typeof globalThis.Buffer === 'undefined') {
  (globalThis as unknown as { Buffer: typeof Buffer }).Buffer = Buffer;
}
import { View, Text, ActivityIndicator, LogBox } from 'react-native';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  Quicksand_400Regular,
  Quicksand_500Medium,
  Quicksand_600SemiBold,
  Quicksand_700Bold,
} from '@expo-google-fonts/quicksand';
import { Lobster_400Regular } from '@expo-google-fonts/lobster';
import { ThemeProvider, useTheme } from './src/context/ThemeContext';
import { AppStoreProvider } from './src/context/AppStoreContext';
import { ConfirmModalProvider } from './src/context/ConfirmModalContext';
import { ProfileProvider } from './src/context/ProfileContext';
import { RootNavigator } from './src/navigation/RootNavigator';
import { DeluluExpoFloatingBubble } from './src/components/DeluluExpoFloatingBubble';
import { initializeDatabase } from './src/database/db';

SplashScreen.preventAutoHideAsync();

/** Expo Go cannot grant full media-library access on newer Android; the module logs a long WARN on import. */
if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
  LogBox.ignoreLogs([
    'Due to changes in Androids permission requirements, Expo Go can no longer provide full access to the media library',
  ]);
}

function AppContent() {
  const { isDark } = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      <RootNavigator />
      <DeluluExpoFloatingBubble />
    </View>
  );
}

export default function App() {
  const [dbReady, setDbReady] = useState(false);
  const [dbInitError, setDbInitError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await initializeDatabase();
        if (!cancelled) setDbReady(true);
      } catch (e) {
        if (__DEV__) {
          console.error('[App] initializeDatabase failed', e);
        }
        if (!cancelled) setDbInitError(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const [fontsLoaded, fontError] = useFonts({
    Quicksand_400Regular,
    Quicksand_500Medium,
    Quicksand_600SemiBold,
    Quicksand_700Bold,
    Lobster_400Regular,
  });

  const onLayoutRootView = useCallback(() => {
    if ((fontsLoaded || fontError) && (dbReady || dbInitError)) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError, dbReady, dbInitError]);

  useEffect(() => {
    if ((fontsLoaded || fontError) && (dbReady || dbInitError)) {
      SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError, dbReady, dbInitError]);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  if (dbInitError) {
    return (
      <GestureHandlerRootView style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
        <Text style={{ textAlign: 'center' }}>
          Could not open local storage. Close the app completely and try again.
          {__DEV__ && dbInitError instanceof Error ? `\n\n${dbInitError.message}` : ''}
        </Text>
      </GestureHandlerRootView>
    );
  }

  if (!dbReady && !dbInitError) {
    return (
      <GestureHandlerRootView style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" />
      </GestureHandlerRootView>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }} onLayout={onLayoutRootView}>
      <SafeAreaProvider>
          <ThemeProvider>
            <AppStoreProvider>
              <ProfileProvider>
                <ConfirmModalProvider>
                  <AppContent />
                </ConfirmModalProvider>
              </ProfileProvider>
            </AppStoreProvider>
          </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
