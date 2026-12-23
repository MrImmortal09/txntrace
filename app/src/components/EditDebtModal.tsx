import React, { useState, useEffect } from 'react';
import { Alert, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { editSplitAmount, deleteSplit, editSettlementAmount, deleteSettlement } from '../services/settlements';
import { openLocationInGoogleMaps } from '../utils/maps';
import { formatDayTime } from '../utils/format';
import { Dialog, Field, Icon, Pill, SheetHead, Text } from './ui';

export interface EditableLedgerEntry {
  kind: 'split' | 'settlement';
  id: string;
  transactionId?: string | null;
  date: string;
  amount: number;
  amountOwed?: number;
  unappliedAmount?: number;
  merchant: string | null;
  settled: boolean;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

interface Props {
  visible: boolean;
  entry: EditableLedgerEntry | null;
  contactName: string;
  onClose: () => void;
  onSaved: () => void;
  onViewTransaction?: (transactionId: string) => void;
}

export const EditDebtModal = ({
  visible,
  entry,
  contactName,
  onClose,
  onSaved,
  onViewTransaction,
}: Props) => {
  const { colors } = useTheme();
  const [owedInput, setOwedInput] = useState('');
  const [totalInput, setTotalInput] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (entry) {
      if (entry.kind === 'split') {
        setOwedInput(String(entry.amountOwed ?? entry.amount ?? ''));
        setTotalInput(String(entry.amount ?? ''));
      } else {
        setOwedInput(String(entry.amount ?? ''));
        setTotalInput(String(entry.unappliedAmount ?? 0));
      }
    }
  }, [entry]);

  if (!entry) return null;

  const handleSave = async () => {
    const val1 = parseFloat(owedInput);
    if (isNaN(val1) || val1 < 0) {
      Alert.alert('Invalid Amount', 'Please enter a valid positive amount.');
      return;
    }

    if (entry.kind === 'split') {
      const totalVal = parseFloat(totalInput);
      if (!isNaN(totalVal) && totalVal < val1) {
        Alert.alert('Invalid Amount', 'Original expense amount cannot be less than the amount owed.');
        return;
      }
      setSaving(true);
      try {
        const validTotal = !isNaN(totalVal) && totalVal >= val1 ? totalVal : undefined;
        await editSplitAmount(entry.id, val1, validTotal);
        onSaved();
      } catch (err: any) {
        Alert.alert('Error', err.message || 'Failed to update debt amount.');
      } finally {
        setSaving(false);
      }
    } else {
      const unappliedVal = parseFloat(totalInput);
      if (!isNaN(unappliedVal) && (unappliedVal < 0 || unappliedVal > val1)) {
        Alert.alert('Invalid Amount', 'Excess amount owed must be between 0 and the total payment amount.');
        return;
      }
      setSaving(true);
      try {
        const validUnapplied = !isNaN(unappliedVal) && unappliedVal >= 0 ? unappliedVal : undefined;
        await editSettlementAmount(entry.id, val1, validUnapplied);
        onSaved();
      } catch (err: any) {
        Alert.alert('Error', err.message || 'Failed to update payment amount.');
      } finally {
        setSaving(false);
      }
    }
  };

  const handleDelete = () => {
    Alert.alert(
      'Remove Entry',
      `Are you sure you want to remove this ${entry.kind === 'split' ? 'debt' : 'payment'}? This will permanently delete it from the ledger.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: async () => {
            setSaving(true);
            try {
              if (entry.kind === 'split') {
                await deleteSplit(entry.id);
              } else {
                await deleteSettlement(entry.id);
              }
              onSaved();
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Failed to remove entry.');
            } finally {
              setSaving(false);
            }
          },
        },
      ]
    );
  };

  const isSplit = entry.kind === 'split';

  const canView = !!entry.transactionId && !!onViewTransaction;
  const viewOriginal = () => {
    const txnId = entry.transactionId!;
    onClose();
    setTimeout(() => {
      onViewTransaction?.(txnId);
    }, 150);
  };

  const getEntryTitle = () => {
    if (!isSplit) {
      return `${contactName} paid you`;
    }
    const m = entry.merchant?.trim() || '';
    const mLower = m.toLowerCase();
    if (mLower.startsWith('paid back')) {
      return `You paid back ${contactName}`;
    }
    if (
      mLower === `paid ${contactName.toLowerCase()}` ||
      mLower === 'paid' ||
      mLower === 'manual payment' ||
      mLower === 'manual expense' ||
      (mLower.startsWith('paid ') && mLower.includes(contactName.toLowerCase()))
    ) {
      return `You paid ${contactName}`;
    }
    return `You paid for ${m || 'Shared Expense'}`;
  };

  return (
    <Dialog visible={visible} onClose={onClose}>
      <SheetHead title={isSplit ? 'Edit what’s owed' : 'Edit payment'} onClose={onClose} />

      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <View style={[styles.about, { backgroundColor: colors.field }]}>
          <Text style={[styles.entry, { color: colors.text }]}>{getEntryTitle()}</Text>
          <Text style={[styles.when, { color: colors.textSecondary }]}>{formatDayTime(entry.date)}</Text>
          {entry.location ? (
            <TouchableOpacity
              style={styles.location}
              onPress={() => openLocationInGoogleMaps(entry.location, entry.latitude, entry.longitude)}
              activeOpacity={0.7}
              hitSlop={{ top: 8, bottom: 8 }}
              accessibilityRole="link"
              accessibilityLabel={`${entry.location}. Opens Maps.`}
            >
              <Icon name="map-pin" color={colors.link} size={15} />
              <Text style={[styles.locationText, { color: colors.link }]}>{entry.location}</Text>
            </TouchableOpacity>
          ) : null}
          {canView ? (
            <Pill
              style={styles.view}
              label="See the transaction"
              icon="receipt-text"
              kind="soft"
              small
              onPress={viewOriginal}
            />
          ) : null}
        </View>

        <Field
          label={isSplit ? `Amount ${contactName} owes (₹)` : 'Payment amount (₹)'}
          hint={isSplit ? 'Set to 0 to mark this as settled.' : undefined}
          keyboardType="decimal-pad"
          value={owedInput}
          onChangeText={setOwedInput}
          placeholder="0.00"
        />
        <Field
          label={isSplit ? 'Full expense (₹)' : `Extra you owe back to ${contactName} (₹)`}
          keyboardType="decimal-pad"
          value={totalInput}
          onChangeText={setTotalInput}
          placeholder="0.00"
        />

        <Pill label={saving ? 'Saving…' : 'Save changes'} onPress={handleSave} disabled={saving} />
        <Pill
          style={styles.remove}
          label={isSplit ? 'Remove this debt' : 'Remove this payment'}
          icon="trash-2"
          kind="danger"
          onPress={handleDelete}
          disabled={saving}
        />
      </ScrollView>
    </Dialog>
  );
};

const styles = StyleSheet.create({
  about: { borderRadius: 18, padding: 14, marginBottom: 18 },
  entry: { fontSize: 16, fontWeight: '700', lineHeight: 21 },
  when: { fontSize: 14, marginTop: 3 },
  location: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 },
  locationText: { flexShrink: 1, fontSize: 14, fontWeight: '600' },
  view: { alignSelf: 'flex-start', marginTop: 12 },
  remove: { marginTop: 10 },
});

export default EditDebtModal;
