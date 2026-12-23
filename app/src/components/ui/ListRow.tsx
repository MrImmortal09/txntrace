import React from 'react';
import { ActivityIndicator, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { Icon } from './Icon';
import type { IconName } from './iconPaths';
import { Text } from './Text';

interface Props {
  icon: IconName;
  title: string;
  note?: string;
  onPress: () => void;
  /** Replaces the chevron. Null for a row that acts in place rather than opening something. */
  right?: React.ReactNode;
  danger?: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** A hairline above, for every row but the first. */
  divided?: boolean;
}

/** A tappable line in a card of settings. */
export const ListRow = ({ icon, title, note, onPress, right, danger, busy, disabled, divided }: Props) => {
  const { colors } = useTheme();
  const ink = danger ? colors.danger : colors.text;
  return (
    <TouchableOpacity
      style={[styles.row, divided && { borderTopWidth: 1, borderTopColor: colors.border }, disabled && !busy && styles.dim]}
      onPress={onPress}
      disabled={disabled || busy}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!(disabled || busy), busy: !!busy }}
    >
      <View style={[styles.icon, { backgroundColor: danger ? colors.danger + '1F' : colors.field }]}>
        <Icon name={icon} color={ink} size={18} />
      </View>
      <View style={styles.text}>
        <Text style={[styles.title, { color: ink }]}>{title}</Text>
        {note ? <Text style={[styles.note, { color: colors.textSecondary }]}>{note}</Text> : null}
      </View>
      {busy ? (
        <ActivityIndicator size="small" color={colors.textSecondary} />
      ) : (
        right !== undefined ? right : <Icon name="chevron-right" color={colors.textSecondary} size={18} />
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, minHeight: 60 },
  dim: { opacity: 0.5 },
  icon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  text: { flex: 1, minWidth: 0 },
  title: { fontSize: 15.5, fontWeight: '600', lineHeight: 20 },
  note: { fontSize: 13, lineHeight: 18, marginTop: 1 },
});
