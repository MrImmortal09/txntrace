import React, { useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { ParseReportReason, reportParseProblem } from '../services/webSync';
import type { TransactionRow } from './TransactionDetailModal';
import { Chip, Field, FieldLabel, Pill, Text } from './ui';

interface Props {
  transaction: TransactionRow;
  onCancel: () => void;
  onSent: () => void;
}

const REASONS: { id: ParseReportReason; label: string }[] = [
  { id: 'not_transaction', label: 'Not a transaction' },
  { id: 'wrong_amount', label: 'Wrong amount' },
  { id: 'wrong_merchant', label: 'Wrong merchant' },
  { id: 'wrong_type', label: 'Debit / credit swapped' },
  { id: 'other', label: 'Something else' },
];

/** Sends one message the app read wrong to the developer, shown inside the detail sheet. */
const ReportParseForm = ({ transaction, onCancel, onSent }: Props) => {
  const { colors } = useTheme();
  const [reason, setReason] = useState<ParseReportReason | null>(null);
  const [note, setNote] = useState('');
  const [sending, setSending] = useState(false);

  const send = async () => {
    if (!reason || !transaction.sms_body) return;
    setSending(true);
    try {
      await reportParseProblem({
        transactionId: transaction.id,
        sender: transaction.sender,
        smsBody: transaction.sms_body,
        parsed: {
          bank: transaction.bank,
          amount: transaction.amount,
          type: transaction.type,
          merchant: transaction.merchant_raw,
          date: transaction.date,
          currency: transaction.original_currency || 'INR',
          original_amount: transaction.original_amount ?? null,
        },
        reason,
        note: note.trim() || null,
      });
      Alert.alert('Report sent', 'Thanks. This message will be used to fix how TxnTrace reads it.');
      onSent();
    } catch (e: any) {
      console.error('Failed to send parse report:', e);
      Alert.alert('Couldn’t send', e?.message || 'The report wasn’t sent. Try again.');
      setSending(false);
    }
  };

  return (
    <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <FieldLabel>What’s wrong?</FieldLabel>
      <View style={styles.chips}>
        {REASONS.map(r => (
          <Chip key={r.id} label={r.label} selected={reason === r.id} onPress={() => setReason(r.id)} />
        ))}
      </View>

      <Field
        label="Details (optional)"
        value={note}
        onChangeText={setNote}
        placeholder="e.g. the amount should be ₹93, not the card limit"
        maxLength={1000}
        multiline
      />

      <Text style={[styles.privacy, { color: colors.textSecondary }]}>
        Sends this message’s text and what TxnTrace read from it (amount, type, merchant, bank) to the developer, to
        fix how messages like it are read. Nothing else from your phone is sent.
      </Text>

      <View style={styles.buttons}>
        <Pill style={styles.button} label="Cancel" kind="soft" onPress={onCancel} disabled={sending} />
        <Pill style={styles.button} label="Send report" onPress={send} disabled={!reason} busy={sending} />
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  privacy: { fontSize: 13, lineHeight: 18, marginBottom: 16 },
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1, paddingHorizontal: 12 },
});

export default ReportParseForm;
