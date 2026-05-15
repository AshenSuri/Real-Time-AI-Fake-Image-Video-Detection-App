/**
 * MainTabs: bottom tab bar with liquid glass (frosted) effect, icons only.
 * Dashboard and Settings.
 */

import React from 'react';
import { Platform, StyleSheet } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { DashboardScreen } from '../screens/DashboardScreen';
import { SettingsScreen } from '../features/settings';
import { useTheme } from '../context/ThemeContext';
import { spacing } from '../theme';

export type MainTabsParamList = {
  Dashboard: undefined;
  Settings: undefined;
};

const Tab = createBottomTabNavigator<MainTabsParamList>();

function TabBarBlurBackground() {
  const { theme } = useTheme();
  const isDark = theme.isDark;
  return (
    <BlurView
      intensity={72}
      tint={isDark ? 'dark' : 'light'}
      style={StyleSheet.absoluteFill}
    />
  );
}

export function MainTabs() {
  const { theme } = useTheme();
  const { colors } = theme;
  const insets = useSafeAreaInsets();

  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textTertiary,
        tabBarStyle: {
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          paddingBottom: insets.bottom,
          height: 64 + insets.bottom,
          borderTopWidth: 0,
          backgroundColor: Platform.OS === 'ios' ? 'transparent' : (theme.isDark ? 'rgba(22, 22, 31, 0.88)' : 'rgba(255, 255, 255, 0.82)'),
          elevation: 0,
          shadowOpacity: 0,
          overflow: 'hidden',
        },
        tabBarBackground: () => (Platform.OS === 'ios' ? <TabBarBlurBackground /> : null),
        tabBarItemStyle: {
          paddingVertical: spacing.sm,
        },
      }}
    >
      <Tab.Screen
        name="Dashboard"
        component={DashboardScreen}
        options={{
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? 'speedometer' : 'speedometer-outline'}
              size={26}
              color={color}
            />
          ),
        }}
      />
      <Tab.Screen
        name="Settings"
        component={SettingsScreen}
        options={{
          tabBarIcon: ({ color, size, focused }) => (
            <Ionicons
              name={focused ? 'settings' : 'settings-outline'}
              size={26}
              color={color}
            />
          ),
        }}
      />
    </Tab.Navigator>
  );
}
