import React, { useState, useEffect } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { db } from '../db/schema';
import { createSplit, applySettlement } from '../services/settlements';
import { Dialog, Field, Pill, Segmented, SheetHead } from './ui';

interface Props {
  visible: boolean;
  contactId: string | null;
  contactName: string | null;
  initialMode?: 'paid' | 'received';
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Records a manual expense or debt payback for a contact with no underlying
 * SMS/statement transaction.
 * - "I paid them": Creates a debit transaction and split (offsets any credit balance or adds friend debt)
 * - "They paid me": Creates a credit transaction and applies settlement (settles open splits or creates credit balance)
 */
const AddExpenseModal = ({ visible, contactId, contactName, initialMode = 'paid', onClose, onSaved }: Props) => {
  const [mode, setMode] = useState<'paid' | 'received'>(initialMode);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (visible) {
      setMode(initialMode);
    }
  }, [visible, initialMode]);

  const reset = () => {
    setMode(initialMode);
    setAmount('');
    setDescription('');
    onClose();
  };

  const save = async () => {
    const value = Number(amount);
    if (!value || isNaN(value) || value <= 0) {
      Alert.alert('Enter an amount', 'The amount must be a positive number.');
      return;
    }
    if (!contactId || !contactName) {
      Alert.alert('Error', 'Contact information is missing.');
      return;
    }

    const roundedValue = Number(value.toFixed(2));
    setSaving(true);
    try {
      const now = new Date().toISOString();
      const txnId = `manual_${Date.now()}_${Math.random().toString(36).slice(2)}`;

      if (mode === 'received') {
        // They paid me: credit transaction + apply settlement against open debts
        const defaultDesc = `${contactName} paid`;
        await db.execute(
          `INSERT INTO transactions (id, bank, amount, type, merchant_raw, date, source, reviewed, created_at, updated_at)
           VALUES (?, NULL, ?, 'credit', ?, ?, 'manual', 1, ?, ?)`,
          [txnId, roundedValue, description.trim() || defaultDesc, now, now, now]
        );
        await applySettlement(contactId, contactName, roundedValue, txnId);
      } else {
        // I paid them: debit transaction + create split
        const defaultDesc = `Paid ${contactName}`;
        await db.execute(
          `INSERT INTO transactions (id, bank, amount, type, merchant_raw, date, source, reviewed, created_at, updated_at)
           VALUES (?, NULL, ?, 'debit', ?, ?, 'manual', 1, ?, ?)`,
          [txnId, roundedValue, description.trim() || defaultDesc, now, now, now]
        );
        await createSplit(txnId, contactId, contactName, roundedValue);
      }

      setAmount('');
      setDescription('');
      onSaved();
    } catch (error: any) {
      Alert.alert('Failed to save', error?.message || 'Something went wrong.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog visible={visible} onClose={reset}>
      <SheetHead title={contactName || 'Add an expense'} note="No bank message needed." onClose={reset} closeLabel="Cancel" />

      <Segmented
        options={[
          { value: 'paid', label: 'I paid them' },
          { value: 'received', label: 'They paid me' },
        ]}
        value={mode}
        onChange={setMode}
        style={styles.mode}
      />

      <Field
        label={mode === 'paid' ? 'Amount you paid (₹)' : 'Amount they paid you (₹)'}
        placeholder="0.00"
        keyboardType="decimal-pad"
        value={amount}
        onChangeText={setAmount}
        autoFocus
      />
      <Field
        label="What for (optional)"
        placeholder={mode === 'paid' ? 'e.g. Dinner, Movie tickets, Cab' : 'e.g. Cash, GPay payback'}
        value={description}
        onChangeText={setDescription}
      />

      <View style={styles.actions}>
        <Pill style={styles.flex} label="Cancel" kind="soft" onPress={reset} />
        <Pill
          style={styles.flex}
          label={saving ? 'Saving…' : mode === 'paid' ? 'Save expense' : 'Record payment'}
          onPress={save}
          disabled={saving}
        />
      </View>
    </Dialog>
  );
};

const styles = StyleSheet.create({
  mode: { marginBottom: 18 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  flex: { flex: 1, paddingHorizontal: 12 },
});

export default AddExpenseModal;
