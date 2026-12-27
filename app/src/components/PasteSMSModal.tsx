import React, { useMemo, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import BankIcon from './BankIcon';
import { formatMoney } from '../utils/format';
import { Chip, Field, FieldLabel, Icon, Pill, SheetPage, Tag, Text } from './ui';
import { previewParsedSMS, ingestManualSMS } from '../parsers/sms';
import { BANKS } from '../constants/banks';
import { APP_NAME } from '../constants/appName';

interface Props {
  visible: boolean;
  onClose: () => void;
  onSuccess: () => void;
}

const PasteSMSModal = ({ visible, onClose, onSuccess }: Props) => {
  const { colors } = useTheme();
  const [message, setMessage] = useState('');
  const [selectedBank, setSelectedBank] = useState<string | null>(null);
  const [customSender, setCustomSender] = useState('');
  const [showSenderInput, setShowSenderInput] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setMessage('');
    setSelectedBank(null);
    setCustomSender('');
    setShowSenderInput(false);
    setError(null);
    setSubmitting(false);
    onClose();
  };

  const preview = useMemo(() => {
    if (!message.trim()) return null;
    return previewParsedSMS(
      message,
      customSender.trim() || undefined,
      selectedBank || undefined
    );
  }, [message, customSender, selectedBank]);

  const handleSave = async () => {
    const trimmed = message.trim();
    if (!trimmed) {
      Alert.alert('Empty Message', 'Please paste or type an SMS message to parse.');
      return;
    }

    if (!preview?.parsed) {
      Alert.alert(
        'Cannot Parse Message',
        'Could not detect an amount (e.g. Rs 500) and debit/credit status in this text. Please check the message and try again.'
      );
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const result = await ingestManualSMS({
        body: trimmed,
        sender: customSender.trim() || undefined,
        bank: selectedBank || undefined,
      });

      if (!result.success) {
        setError(result.error || 'Failed to parse SMS message.');
        setSubmitting(false);
        return;
      }

      if (result.duplicate) {
        Alert.alert(
          'Already Recorded',
          `This transaction was already added to ${APP_NAME} previously.`,
          [{ text: 'OK', onPress: () => { reset(); onSuccess(); } }]
        );
      } else {
        reset();
        onSuccess();
        const kind = result.transaction?.kind;
        if (kind === 'card_payment') {
          Alert.alert('Saved as a card bill payment', 'There’s nothing to review. It’s under Settings → Card bill payments.');
        } else if (kind === 'salary') {
          Alert.alert('Saved as salary', 'There’s nothing to review. It’s under Settings → Salary.');
        }
      }
    } catch (e: any) {
      setError(e?.message || 'Something went wrong while saving.');
      setSubmitting(false);
    }
  };

  const parsed = preview?.parsed;

  return (
    <SheetPage
      visible={visible}
      title="Add from a bank message"
      note="Copy the message from your bank and paste it here."
      onClose={reset}
      closeLabel="Cancel"
      footer={<Pill style={styles.flex} label="Add it" onPress={handleSave} disabled={!parsed} busy={submitting} />}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        showsVerticalScrollIndicator={false}
      >
        <Field
          label="Message"
          style={styles.message}
          placeholder="e.g. Sent Rs.500.00 from ICICI Bank A/c XX1234 to Swiggy on 08-Sep-26 UPI:123456"
          multiline
          value={message}
          onChangeText={t => {
            setMessage(t);
            if (error) setError(null);
          }}
          autoFocus
        />

        {message.trim().length > 0 ? (
          parsed ? (
            <View style={[styles.preview, { backgroundColor: colors.field }]}>
              <View style={styles.previewHead}>
                <Tag kind="lime" icon="check" label="Read it" />
                <View style={styles.flex} />
                <Pill label="Clear" kind="soft" small onPress={() => setMessage('')} />
              </View>
              <View style={styles.previewRow}>
                <View style={[styles.logo, { backgroundColor: colors.logoTile }]}>
                  <BankIcon bank={parsed.bank} size={24} />
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.merchant, { color: colors.text }]} numberOfLines={1}>
                    {parsed.merchant || 'Unknown merchant'}
                  </Text>
                  <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
                    {parsed.bank || 'Bank not named'}
                    {preview?.reference ? ` · Ref ${preview.reference}` : ''}
                  </Text>
                </View>
                <View style={styles.previewAmount}>
                  <Text style={[styles.amount, { color: parsed.type === 'credit' ? colors.success : colors.text }]}>
                    {parsed.type === 'credit' ? '+' : '−'}
                    {parsed.currency && parsed.currency !== 'INR'
                      ? `${parsed.currency} ${parsed.amount.toFixed(2)}`
                      : formatMoney(parsed.amount)}
                  </Text>
                  <Text style={[styles.meta, { color: colors.textSecondary }]}>
                    {parsed.kind === 'card_payment'
                      ? 'Card bill'
                      : parsed.kind === 'salary'
                        ? 'Salary'
                        : parsed.type === 'credit'
                          ? 'Money in'
                          : 'Money out'}
                  </Text>
                </View>
              </View>
            </View>
          ) : (
            <View style={[styles.preview, styles.unread, { backgroundColor: colors.field }]}>
              <Icon name="triangle-alert" color={colors.warning} size={18} />
              <Text style={[styles.unreadText, { color: colors.text }]}>
                Can’t read this one yet. It needs an amount, like Rs 500, and whether it was debited or credited.
              </Text>
            </View>
          )
        ) : null}

        {error ? <Text style={[styles.error, { color: colors.danger }]}>{error}</Text> : null}

        <FieldLabel>Which bank?</FieldLabel>
        <View style={styles.chips}>
          <Chip label="Work it out" selected={selectedBank === null} onPress={() => setSelectedBank(null)} />
          {BANKS.map(b => (
            <Chip
              key={b.id}
              label={b.name.replace(' Bank', '').replace('State Bank of India', 'SBI')}
              selected={selectedBank === b.name}
              onPress={() => setSelectedBank(selectedBank === b.name ? null : b.name)}
            />
          ))}
        </View>

        {showSenderInput ? (
          <Field
            label="Sender ID (optional)"
            placeholder="e.g. VM-HDFCBK or ICICIB"
            value={customSender}
            onChangeText={setCustomSender}
            autoCapitalize="characters"
          />
        ) : (
          <Pill
            style={styles.sender}
            label="Add the sender ID"
            icon="plus"
            kind="soft"
            small
            onPress={() => setShowSenderInput(true)}
          />
        )}
      </ScrollView>
    </SheetPage>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 18, paddingBottom: 28 },
  message: { minHeight: 116 },
  preview: { borderRadius: 20, padding: 14, marginBottom: 18 },
  previewHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  logo: { width: 46, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  previewAmount: { alignItems: 'flex-end' },
  merchant: { fontSize: 16, fontWeight: '600' },
  amount: { fontSize: 16, fontWeight: '700' },
  meta: { fontSize: 13, marginTop: 2 },
  unread: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  unreadText: { flex: 1, fontSize: 14, lineHeight: 20 },
  error: { fontSize: 14, lineHeight: 20, fontWeight: '600', marginBottom: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 },
  sender: { alignSelf: 'flex-start' },
});

export default PasteSMSModal;
