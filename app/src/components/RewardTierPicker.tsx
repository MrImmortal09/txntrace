import React from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { RewardProgram, TxnReward, estimateUnits, formatTierRate, formatUnits } from '../services/rewards/engine';
import { formatMoney } from '../utils/format';
import { Dialog, Icon, SheetHead, Text } from './ui';

interface Props {
  visible: boolean;
  program: RewardProgram | null;
  amount: number;
  /** The tier currently in effect (explicit or default). */
  currentTierId: string | null;
  /** Whether currentTierId was picked by the user rather than defaulted. */
  isExplicit: boolean;
  /** What this spend earns on each tier with caps applied (rewardInfoFor); falls back to an uncapped estimate. */
  earnedByTier?: Map<string, TxnReward>;
  onSelect: (tierId: string | null) => void;
  onClose: () => void;
}

const RewardTierPicker = ({ visible, program, amount, currentTierId, isExplicit, earnedByTier, onSelect, onClose }: Props) => {
  const { colors } = useTheme();
  if (!program) return null;

  const defaultTier = program.tiers.find(t => t.id === program.defaultTierId);

  const option = (key: string, selected: boolean, label: string, meta: string, earned: number | null, onPress: () => void) => (
    <TouchableOpacity
      key={key}
      style={[styles.option, { backgroundColor: colors.field, borderColor: selected ? colors.primary : 'transparent' }]}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
    >
      <View style={styles.flex}>
        <Text style={[styles.label, { color: colors.text }]}>{label}</Text>
        <Text style={[styles.meta, { color: colors.textSecondary }]}>{meta}</Text>
      </View>
      {earned !== null ? (
        <Text style={[styles.earned, { color: earned > 0 ? colors.success : colors.textSecondary }]}>
          {formatUnits(program, earned)}
        </Text>
      ) : null}
      {selected ? <Icon name="check" color={colors.text} size={18} strokeWidth={2.6} /> : null}
    </TouchableOpacity>
  );

  return (
    <Dialog visible={visible} onClose={onClose}>
      <SheetHead title="Reward tier" note={`Which category did this ${formatMoney(amount)} earn under?`} onClose={onClose} />
      <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
        {option(
          'auto',
          !isExplicit,
          'Auto',
          `Merchant match, else card default${defaultTier ? ` (${defaultTier.label})` : ''}`,
          null,
          () => onSelect(null)
        )}
        {program.tiers.map(tier => {
          const selected = isExplicit && tier.id === currentTierId;
          const meta = [
            formatTierRate(program, tier),
            tier.minAmount ? `min ₹${tier.minAmount}` : null,
            !isExplicit && tier.id === currentTierId ? 'in effect' : null,
          ]
            .filter(Boolean)
            .join(' · ');
          const earned = earnedByTier?.get(tier.id)?.units ?? estimateUnits(program, tier, amount);
          return option(tier.id, selected, tier.label, meta, earned, () => onSelect(tier.id));
        })}
      </ScrollView>
    </Dialog>
  );
};

const styles = StyleSheet.create({
  list: { flexGrow: 0 },
  flex: { flex: 1 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderWidth: 1.5,
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 8,
  },
  label: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  earned: { fontSize: 15, fontWeight: '700' },
});

export default RewardTierPicker;
