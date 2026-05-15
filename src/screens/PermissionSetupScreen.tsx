/**
 * PermissionSetupScreen: explains screen capture and overlay permissions.
 * Interactive cards per permission with status and primary CTA.
 */

import React from 'react';
import { View, Text, StyleSheet, ScrollView } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import { Card } from '../components/Card';
import { Button } from '../components/Button';
import { StatusIndicator } from '../components/StatusIndicator';
import { useTheme } from '../context/ThemeContext';
import { useAppStore } from '../context/AppStoreContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { RootStackParamList } from '../navigation/RootNavigator';

type PermissionSetupScreenProps = {
  onContinue?: () => void;
};

const PERMISSIONS = [
  {
    id: 'screen_capture' as const,
    title: 'Screen capture',
    description: 'Required to analyze content on screen in real time for authenticity detection.',
    icon: 'tv-outline' as const,
  },
  {
    id: 'overlay' as const,
    title: 'Overlay display',
    description: 'Allows showing detection results as an overlay on top of other apps.',
    icon: 'layers-outline' as const,
  },
];

export function PermissionSetupScreen({ onContinue }: PermissionSetupScreenProps) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList, 'Permission'>>();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { colors, fontFamily } = theme;
  const { permissions, dispatchPermissions } = useAppStore();
  const { screenCapture, overlay } = permissions;

  const grantPermission = (id: string) => {
    if (id === 'screen_capture') dispatchPermissions({ type: 'SET_SCREEN_CAPTURE', payload: 'granted' });
    else dispatchPermissions({ type: 'SET_OVERLAY', payload: 'granted' });
  };

  const handleContinue = () => {
    onContinue?.();
    navigation.replace('Main');
  };

  const allGranted = screenCapture === 'granted' && overlay === 'granted';

  return (
    <View style={[styles.container, { backgroundColor: colors.background, paddingTop: insets.top }]}>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 100 }]}
        showsVerticalScrollIndicator={false}
      >
        <Text
          style={[
            styles.heading,
            {
              color: colors.text,
              fontFamily: fontFamily.headingBold,
              fontSize: fontSize.xxl,
            },
          ]}
        >
          Permissions needed
        </Text>
        <Text
          style={[
            styles.lead,
            {
              color: colors.textSecondary,
              fontFamily: fontFamily.body,
              fontSize: fontSize.base,
            },
          ]}
        >
          The app needs the following access to provide real-time detection. You can change these later in system settings.
        </Text>

        {PERMISSIONS.map((p) => {
          const status = p.id === 'screen_capture' ? screenCapture : overlay;
          return (
            <Card
              key={p.id}
              variant="elevated"
              padding="base"
              style={styles.card}
              onPress={() => grantPermission(p.id)}
            >
              <View style={styles.cardRow}>
                <View style={[styles.iconWrap, { backgroundColor: colors.primary + '18' }]}>
                  <Ionicons name={p.icon} size={24} color={colors.primary} />
                </View>
                <View style={styles.cardContent}>
                  <Text
                    style={[
                      styles.cardTitle,
                      {
                        color: colors.text,
                        fontFamily: fontFamily.body,
                        fontSize: fontSize.md,
                        fontWeight: fontWeight.semibold,
                      },
                    ]}
                  >
                    {p.title}
                  </Text>
                  <Text
                    style={[
                      styles.cardDesc,
                      {
                        color: colors.textSecondary,
                        fontFamily: fontFamily.body,
                        fontSize: fontSize.sm,
                      },
                    ]}
                  >
                    {p.description}
                  </Text>
                  <StatusIndicator
                    status={status === 'granted' ? 'granted' : status === 'denied' ? 'denied' : 'pending'}
                    label={status === 'granted' ? 'Granted' : status === 'denied' ? 'Not granted' : 'Tap to grant'}
                  />
                </View>
              </View>
            </Card>
          );
        })}
      </ScrollView>

      <View style={[styles.footer, { paddingBottom: insets.bottom + spacing.base, backgroundColor: colors.background }]}>
        <Button
          title={allGranted ? 'Continue' : 'Continue anyway'}
          onPress={handleContinue}
          fullWidth
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scroll: { paddingHorizontal: spacing.base, paddingTop: spacing.xl },
  heading: { marginBottom: spacing.xs },
  lead: { marginBottom: spacing.xxl, lineHeight: 22 },
  card: { marginBottom: spacing.base },
  cardRow: { flexDirection: 'row', alignItems: 'flex-start' },
  iconWrap: { width: 48, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: spacing.md },
  cardContent: { flex: 1 },
  cardTitle: { marginBottom: 4 },
  cardDesc: { marginBottom: spacing.sm, lineHeight: 18 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: spacing.base, paddingTop: spacing.md },
});
