/**
 * RootNavigator: stack with Splash, Permission, and Main app stack.
 * Handles initial flow and main screen stack.
 */

import React from 'react';
import type { NavigatorScreenParams } from '@react-navigation/native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTheme } from '../context/ThemeContext';
import { SplashScreen } from '../screens/SplashScreen';
import { OnboardingScreen } from '../screens/OnboardingScreen';
import { AuthScreen } from '../screens/AuthScreen';
import { WelcomeScreen } from '../screens/WelcomeScreen';
import { PermissionSetupScreen } from '../features/permissions';
import { MainStack, type MainStackParamList } from './MainStack';
import { rootNavigationRef } from './navigationRef';
import { FloatingDetectionListener } from './FloatingDetectionListener';

export type RootStackParamList = {
  Splash: undefined;
  Onboarding: undefined;
  Auth: undefined;
  Welcome: undefined;
  Permission: undefined;
  Main: NavigatorScreenParams<MainStackParamList> | undefined;
};

const Stack = createNativeStackNavigator<RootStackParamList>();

const linking = {
  prefixes: ['aifakedetection://'],
  config: {
    screens: {
      Main: {
        screens: {
          RecordDetail: 'result/:factCheckId',
        },
      },
    },
  },
};

export function RootNavigator() {
  const { theme } = useTheme();
  const { colors } = theme;

  return (
    <>
      <NavigationContainer ref={rootNavigationRef} linking={linking}>
        <Stack.Navigator
          initialRouteName="Splash"
          screenOptions={{
            headerShown: false,
            animation: 'fade',
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen name="Splash" options={{ animation: 'none' }}>
            {(props) => <SplashScreen {...props} onFinish={() => {}} />}
          </Stack.Screen>
          <Stack.Screen name="Onboarding" component={OnboardingScreen} />
          <Stack.Screen name="Auth" component={AuthScreen} />
          <Stack.Screen name="Welcome" component={WelcomeScreen} />
          <Stack.Screen name="Permission" component={PermissionSetupScreen} />
          <Stack.Screen
            name="Main"
            component={MainStack}
            options={{ gestureEnabled: false }}
          />
        </Stack.Navigator>
      </NavigationContainer>
      <FloatingDetectionListener />
    </>
  );
}
