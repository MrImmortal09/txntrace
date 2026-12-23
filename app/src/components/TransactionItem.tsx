import React from 'react';
import { StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { categoryLook, formatCategoryName } from '../constants/categories';
import { formatDayTime, formatSigned } from '../utils/format';
import type { TransactionRow } from './TransactionDetailModal';
import { IconTile, Text } from './ui';

interface Props {
  item: TransactionRow;
  onPress: () => void;
  /** Leaves the category out where a heading already gives it. */
  hideCategory?: boolean;
  /** A hairline above, for every row but the first. */
  divided?: boolean;
}

/** One confirmed spend in a list. Its note stands in for the merchant when there is one. */
const TransactionItem = ({ item, onPress, hideCategory, divided }: Props) => {
  const { colors } = useTheme();
  const note = item.note?.trim();
  const title = note || item.merchant_raw || item.bank || 'Spend';
  const look = categoryLook(item.category);
  const meta = [formatDayTime(item.date), hideCategory ? null : formatCategoryName(item.category)].filter(Boolean).join(' · ');

  return (
    <TouchableOpacity
      style={[styles.row, divided && { borderTopWidth: 1, borderTopColor: colors.border }]}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`Spend: ${title}, ₹${item.amount.toFixed(2)}, ${meta}`}
    >
      <IconTile icon={look.icon} color={look.color} />
      <View style={styles.main}>
        <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>{title}</Text>
        <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>{meta}</Text>
      </View>
      <Text style={[styles.amount, { color: item.type === 'credit' ? colors.success : colors.text }]}>
        {formatSigned(item.amount, item.type)}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, minHeight: 60 },
  main: { flex: 1, minWidth: 0 },
  title: { fontSize: 15.5, fontWeight: '600', lineHeight: 20 },
  meta: { fontSize: 13, marginTop: 2 },
  amount: { fontSize: 15.5, fontWeight: '700' },
});

export default TransactionItem;
