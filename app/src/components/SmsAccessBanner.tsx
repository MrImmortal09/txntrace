import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { requestSmsAccess, useSmsAccess } from '../services/permissions';
import { APP_NAME } from '../constants/appName';
import { Icon, Pill, Text } from './ui';

/**
 * Android only: says SMS capture is off, and why it matters, instead of the
 * app just staying empty. Turn on opens PermissionSheet, which walks through
 * Android's prompt or its settings. Renders nothing on iOS or once granted.
 */
const SmsAccessBanner = ({ style }: { style?: StyleProp<ViewStyle> }) => {
  const { colors } = useTheme();
  const granted = useSmsAccess();
  if (granted) return null;

  return (
    <View style={[styles.banner, { backgroundColor: colors.glassStrong, borderColor: colors.edge }, style]}>
      <Icon name="triangle-alert" color={colors.warning} size={20} />
      <View style={styles.text}>
        <Text style={[styles.title, { color: colors.text }]}>SMS access is off</Text>
        <Text style={[styles.body, { color: colors.textSecondary }]}>
          {APP_NAME} needs it to add bank SMS to Review as they arrive.
        </Text>
      </View>
      <Pill label="Turn on" small onPress={() => requestSmsAccess()} accessibilityLabel="Turn on SMS access" />
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
    padding: 14,
    borderRadius: 22,
    borderWidth: 1,
  },
  text: { flex: 1 },
  title: { fontSize: 15, fontWeight: '700' },
  body: { fontSize: 13, marginTop: 2, lineHeight: 18 },
});

export default SmsAccessBanner;
