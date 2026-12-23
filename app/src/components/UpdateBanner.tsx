import React, { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { completeUpdate, useUpdateStatus } from '../services/playStoreUpdate';
import { Pill, RoundButton, Text } from './ui';

/**
 * Card floating above the tab bar once a Play Store update has finished downloading. The update
 * installs by itself when the phone is idle; this only offers to restart straight away.
 */
export const UpdateBanner = () => {
  const { colors } = useTheme();
  const status = useUpdateStatus();
  const [dismissed, setDismissed] = useState(false);
  const isReady = status.phase === 'ready';

  // A later update should be announced again even if an earlier one was dismissed
  useEffect(() => {
    if (!isReady) {
      setDismissed(false);
    }
  }, [isReady]);

  if (!isReady || dismissed) {
    return null;
  }

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.tabBarBg, borderColor: colors.edge, boxShadow: `0px 12px 28px -14px ${colors.cardShadow}` },
      ]}
    >
      <View style={styles.message}>
        <Text style={[styles.title, { color: colors.text }]}>Update ready</Text>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Installs when your phone is idle</Text>
      </View>
      <Pill label="Restart" small onPress={() => completeUpdate()} />
      <RoundButton icon="x" size={34} onPress={() => setDismissed(true)} accessibilityLabel="Dismiss" />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingLeft: 18,
    paddingRight: 10,
    marginBottom: 8,
    borderRadius: 24,
    borderWidth: 1,
  },
  message: { flex: 1 },
  title: { fontSize: 15, fontWeight: '600' },
  subtitle: { fontSize: 13, marginTop: 1 },
});
