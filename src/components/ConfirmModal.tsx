/**
 * ConfirmModal: modern in-app dialog — title, message, themed buttons.
 * Replaces native Alert with an interactive, styled modal.
 */

import React, { useEffect } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  Pressable,
  BackHandler,
  Platform,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../context/ThemeContext';
import { spacing, fontSize, fontWeight } from '../theme';
import type { ConfirmButton } from '../context/ConfirmModalContext';

type Props = {
  visible: boolean;
  title: string;
  message: string;
  buttons: ConfirmButton[];
  onPressButton: (button: ConfirmButton) => void;
  onRequestClose: () => void;
};

export function ConfirmModal({
  visible,
  title,
  message,
  buttons,
  onPressButton,
  onRequestClose,
}: Props) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { colors, fontFamily, isDark } = theme;

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      onRequestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, onRequestClose]);

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onRequestClose}
      statusBarTranslucent
    >
      <Pressable style={[styles.overlay, { backgroundColor: colors.overlay }]} onPress={onRequestClose}>
        <BlurView
          intensity={isDark ? 60 : 40}
          tint={isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
        <Pressable
          style={[styles.cardWrap, { paddingBottom: insets.bottom + spacing.base }]}
          onPress={(e) => e.stopPropagation()}
        >
          <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Text
              style={[
                styles.title,
                { color: colors.text, fontFamily: fontFamily.body, fontWeight: fontWeight.bold },
              ]}
            >
              {title}
            </Text>
            <Text
              style={[
                styles.message,
                { color: colors.textSecondary, fontFamily: fontFamily.body },
              ]}
            >
              {message}
            </Text>
            <View style={[styles.buttons, buttons.length === 1 && styles.buttonsSingle]}>
              {buttons.map((btn, index) => {
                const isDestructive = btn.style === 'destructive';
                const isCancel = btn.style === 'cancel';
                const isLast = index === buttons.length - 1;
                return (
                  <Pressable
                    key={index}
                    onPress={() => onPressButton(btn)}
                    style={({ pressed }) => [
                      styles.button,
                      buttons.length === 1 && styles.buttonFullWidth,
                      buttons.length > 1 && !isLast && styles.buttonNotLast,
                      isCancel && {
                        backgroundColor: 'transparent',
                        borderWidth: 1,
                        borderColor: colors.border,
                      },
                      isDestructive && {
                        backgroundColor: colors.error,
                      },
                      !isCancel && !isDestructive && {
                        backgroundColor: colors.primary,
                      },
                      pressed && styles.buttonPressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.buttonText,
                        { fontFamily: fontFamily.body, fontWeight: fontWeight.semibold },
                        isCancel && { color: colors.text },
                        isDestructive && !isCancel && { color: colors.textInverse },
                        !isCancel && !isDestructive && { color: colors.textInverse },
                      ]}
                    >
                      {btn.text}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xl,
  },
  cardWrap: {
    width: '100%',
    maxWidth: 360,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: spacing.xl,
    ...(Platform.select({
      ios: { shadowRadius: 20, shadowOpacity: 0.15, shadowOffset: { width: 0, height: 10 } },
      android: { elevation: 12 },
      default: {},
    })),
  },
  title: {
    fontSize: fontSize.lg,
    marginBottom: spacing.sm,
  },
  message: {
    fontSize: fontSize.base,
    lineHeight: 22,
    marginBottom: spacing.xl,
  },
  buttons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: spacing.sm,
  },
  buttonsSingle: { alignSelf: 'stretch', justifyContent: 'flex-end' },
  button: {
    paddingVertical: spacing.md,
    paddingHorizontal: spacing.xl,
    borderRadius: 12,
    minWidth: 100,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonFullWidth: { flex: 1 },
  buttonNotLast: {},
  buttonPressed: { opacity: 0.88 },
  buttonText: {
    fontSize: fontSize.base,
  },
});
