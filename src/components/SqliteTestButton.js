/**
 * Dev-only control to verify expo-sqlite + `deepfake_detection.db`.
 * Remove when finished testing.
 */

import React, { useState, useCallback } from 'react';
import { Pressable, Text, StyleSheet, ActivityIndicator, View } from 'react-native';
import { runSqliteSelfTest } from '../database/sqliteSelfTest';

export function SqliteTestButton() {
  const [busy, setBusy] = useState(false);
  const [lastError, setLastError] = useState(/** @type {string | null} */ (null));

  const onPress = useCallback(async () => {
    setLastError(null);
    setBusy(true);
    try {
      await runSqliteSelfTest();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setLastError(msg);
      console.error('[SQLite Self-Test] failed:', e);
    } finally {
      setBusy(false);
    }
  }, []);

  if (!__DEV__) {
    return null;
  }

  return (
    <View style={styles.wrap} pointerEvents="box-none">
      <Pressable
        onPress={onPress}
        disabled={busy}
        style={({ pressed }) => [styles.btn, pressed && styles.btnPressed, busy && styles.btnDisabled]}
      >
        {busy ? (
          <ActivityIndicator color="#fff" size="small" />
        ) : (
          <Text style={styles.label}>Test SQLite</Text>
        )}
      </Pressable>
      {lastError ? <Text style={styles.err}>{lastError}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    right: 12,
    bottom: 44,
    zIndex: 9999,
    maxWidth: 220,
    alignItems: 'flex-end',
  },
  btn: {
    backgroundColor: '#2563eb',
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 8,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
  },
  btnPressed: {
    opacity: 0.9,
  },
  btnDisabled: {
    opacity: 0.7,
  },
  label: {
    color: '#fff',
    fontWeight: '600',
    fontSize: 14,
  },
  err: {
    marginTop: 6,
    color: '#b91c1c',
    fontSize: 11,
  },
});
