import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Alert, Animated, Clipboard, Keyboard, Platform, ScrollView, StyleSheet, ToastAndroid, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { openLocationInGoogleMaps } from '../utils/maps';
import { getTransactionReward, setTransactionRewardTier, TransactionRewardInfo } from '../services/creditCards';
import { formatAcceleratedSplit, formatTierRate, formatUnits } from '../services/rewards/engine';
import RewardTierPicker from './RewardTierPicker';
import TransactionEditForm from './TransactionEditForm';
import ReportParseForm from './ReportParseForm';
import { confirmSalary } from './confirmSalary';
import { getAuthToken } from '../services/webSync';
import { setTransactionKind, unsortTransaction } from '../services/transactionKinds';
import type { TransactionKind } from '../parsers/sms/kinds';
import { formatCategoryName } from '../constants/categories';
import { formatDayTime, formatMoney } from '../utils/format';
import { ON_TONE } from '../theme/colors';
import { Dialog, DotNumber, Icon, Pill, SheetHead, Tag, Text, ToneCard } from './ui';

export interface TransactionRow {
  id: string;
  bank: string | null;
  amount: number;
  type: 'debit' | 'credit';
  merchant_raw: string | null;
  date: string;
  source: string | null;
  category: string | null;
  note: string | null;
  reference: string | null;
  account_last4: string | null;
  balance: number | null;
  sender: string | null;
  sms_body: string | null;
  card_id: string | null;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  original_currency?: string | null;
  original_amount?: number | null;
  fx_rate?: number | null;
  fx_markup?: number | null;
  kind?: TransactionKind | null;
}

/** "USD 1.00 at ₹93.47 + 3.5% markup", for a spend made in another currency. */
const foreignAmountLine = (t: TransactionRow): string | null => {
  if (!t.original_currency || t.original_amount === null || t.original_amount === undefined) return null;
  const original = `${t.original_currency} ${t.original_amount.toFixed(2)}`;
  if (!t.fx_rate) return `${original} · waiting for an exchange rate`;
  const markup = t.fx_markup ? ` + ${t.fx_markup}% card markup` : ' · no card markup set';
  // Below ₹1 (yen, rupiah, dong) two decimals would show ₹0.00 or ₹0.01.
  const rate = t.fx_rate < 1 ? t.fx_rate.toPrecision(3) : t.fx_rate.toFixed(2);
  return `${original} at ₹${rate}${markup}`;
};

interface Props {
  transaction: TransactionRow | null;
  onClose: () => void;
  /** Shows an Edit button for category and note; called with the saved row. */
  onEdited?: (updated: TransactionRow) => void;
  /** Lets it be marked as salary or a card bill, or un-marked; called with every row that changed. */
  onSorted?: (ids: string[]) => void;
}

const SOURCES: Record<string, string> = {
  sms: 'Bank message',
  statement: 'Bank statement',
  manual: 'Added by you',
};

const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const DETAIL_FIELDS: { key: keyof TransactionRow; label: string; show?: (value: any) => string }[] = [
  { key: 'category', label: 'Category', show: formatCategoryName },
  { key: 'note', label: 'Note' },
  { key: 'bank', label: 'Bank' },
  { key: 'account_last4', label: 'Account', show: digits => `•• ${digits}` },
  { key: 'balance', label: 'Balance after', show: formatMoney },
  { key: 'reference', label: 'Reference' },
  { key: 'sender', label: 'Sender' },
  { key: 'source', label: 'Source', show: source => SOURCES[source] ?? capitalise(String(source)) },
];

/** Which reward tier a credit-card spend earned under, and what it's worth — tap to change the tier. */
const CardRewardRow = ({ transactionId, cardId, amount }: { transactionId: string; cardId: string; amount: number }) => {
  const { colors } = useTheme();
  const [info, setInfo] = useState<TransactionRewardInfo | null>(null);
  const [picking, setPicking] = useState(false);

  const load = useCallback(() => {
    getTransactionReward(transactionId, cardId)
      .then(setInfo)
      .catch(e => console.error('Failed to load reward info:', e));
  }, [transactionId, cardId]);

  useEffect(() => {
    load();
  }, [load]);

  if (!info) return null;
  const { program, tier, reward, card } = info;
  const capped = reward && reward.units < reward.uncappedUnits;
  const split = reward ? formatAcceleratedSplit(program, tier, reward) : null;

  return (
    <>
      <TouchableOpacity
        style={[styles.box, styles.reward, { backgroundColor: colors.field }]}
        onPress={() => setPicking(true)}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={`Reward tier: ${tier.label}. Tap to change.`}
      >
        <Icon name="gift" color={colors.text} size={20} />
        <View style={styles.flex}>
          <Text style={[styles.boxLabel, { color: colors.textSecondary }]}>
            {card.name} reward{info.isExplicit ? '' : ' · auto'}
          </Text>
          <Text style={[styles.rewardTier, { color: colors.text }]} numberOfLines={2}>
            {tier.label} · {formatTierRate(program, tier)}
          </Text>
          {split ? <Text style={[styles.rewardSplit, { color: colors.success }]}>{split}</Text> : null}
        </View>
        <Text style={[styles.rewardValue, { color: reward && reward.units > 0 ? colors.success : colors.textSecondary }]}>
          {formatUnits(program, reward?.units || 0)}
          {capped ? '\n(capped)' : ''}
        </Text>
        <Icon name="chevron-down" color={colors.textSecondary} size={16} />
      </TouchableOpacity>
      <RewardTierPicker
        visible={picking}
        program={program}
        amount={amount}
        currentTierId={tier.id}
        isExplicit={info.isExplicit}
        earnedByTier={info.byTier}
        onSelect={async tierId => {
          await setTransactionRewardTier(transactionId, tierId);
          setPicking(false);
          load();
        }}
        onClose={() => setPicking(false)}
      />
    </>
  );
};

const SORTED = {
  salary: { icon: 'hand-coins', title: 'Salary', note: 'Kept under Settings → Salary.', undo: 'Not salary' },
  card_payment: {
    icon: 'credit-card',
    title: 'Card bill payment',
    note: 'Not counted as spending. What the card bought already is.',
    undo: 'Not a bill',
  },
} as const;

/** What the app took it for, with a way to correct it, or a way to say so when it took it for nothing. */
const KindRow = ({ transaction, onSorted }: { transaction: TransactionRow; onSorted: (ids: string[]) => void }) => {
  const { colors } = useTheme();
  const { id, kind, type, card_id } = transaction;

  const save = async (write: Promise<void>) => {
    try {
      await write;
      onSorted([id]);
    } catch (error) {
      console.error('Failed to sort the transaction:', error);
      Alert.alert('That didn’t save', 'Please try again.');
    }
  };

  if (kind === 'salary' || kind === 'card_payment') {
    const { icon, title, note, undo } = SORTED[kind];
    return (
      <View style={[styles.box, styles.kind, { backgroundColor: colors.field }]}>
        <Icon name={icon} color={colors.text} size={20} />
        <View style={styles.flex}>
          <Text style={[styles.rewardTier, { color: colors.text }]}>{title}</Text>
          <Text style={[styles.boxLabel, { color: colors.textSecondary }]}>{note}</Text>
        </View>
        <Pill
          label={undo}
          kind="soft"
          small
          onPress={() => save(unsortTransaction(id))}
          accessibilityLabel={`${undo}. Moves it to Review.`}
        />
      </View>
    );
  }

  // On a card, money out is a spend and money in is a refund.
  if (card_id) return null;
  return type === 'credit' ? (
    <Pill
      style={styles.sort}
      label="This is my salary"
      icon="hand-coins"
      kind="soft"
      small
      onPress={() => confirmSalary(transaction, onSorted)}
    />
  ) : (
    <Pill
      style={styles.sort}
      label="This paid a card bill"
      icon="credit-card"
      kind="soft"
      small
      onPress={() => save(setTransactionKind(id, 'card_payment'))}
    />
  );
};

const TransactionDetailModal = ({ transaction, onClose, onEdited, onSorted }: Props) => {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [copiedLabel, setCopiedLabel] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [reporting, setReporting] = useState(false);
  const dirtyRef = useRef(false);
  const trackDirty = useCallback((dirty: boolean) => {
    dirtyRef.current = dirty;
  }, []);
  const toastOpacity = useRef(new Animated.Value(0)).current;
  const toastTimerRef = useRef<any>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  // Every spend opens on its details, not mid-edit.
  const transactionId = transaction?.id;
  useEffect(() => {
    setEditing(false);
    setReporting(false);
    dirtyRef.current = false;
  }, [transactionId]);

  if (!transaction) return null;

  // Reports go to the server under the user's account, so they need sign-in;
  // say so up front rather than after they've filled the form in.
  const startReport = async () => {
    if (await getAuthToken()) return setReporting(true);
    Alert.alert(
      'Sign in to send reports',
      'Reports are sent to the developer under your account. Sign in under Settings → Cloud Backup & Sync, then try again.'
    );
  };

  const stopEditing = () => {
    dirtyRef.current = false;
    setEditing(false);
  };

  // Leaving mid-edit asks first when there's something unsaved.
  const leaveEdit = (then: () => void) => {
    if (!editing || !dirtyRef.current) return then();
    Alert.alert('Discard changes?', 'Your category and note changes haven’t been saved.', [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard', style: 'destructive', onPress: then },
    ]);
  };

  const handleCopy = (text: string | null | undefined, label: string) => {
    if (!text) return;
    const cleanText = String(text).trim();
    if (!cleanText) return;

    Clipboard.setString(cleanText);

    if (Platform.OS === 'android') {
      ToastAndroid.show(`Copied ${label} to clipboard`, ToastAndroid.SHORT);
    }

    setCopiedLabel(label);

    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }

    Animated.timing(toastOpacity, {
      toValue: 1,
      duration: 150,
      useNativeDriver: true,
    }).start();

    toastTimerRef.current = setTimeout(() => {
      Animated.timing(toastOpacity, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }).start(() => {
        setCopiedLabel(null);
      });
    }, 2000);
  };

  const merchant = transaction.merchant_raw || 'Unknown';
  const when = formatDayTime(transaction.date);
  const foreign = foreignAmountLine(transaction);
  const credit = transaction.type === 'credit';
  const reading = !editing && !reporting;
  // The dialog's edge padding, its own padding, and the card's.
  const amountWidth = Math.min(width - 32, 440) - 40 - 36;

  return (
    <Dialog
      visible={!!transaction}
      // Android back steps out of editing or reporting before it closes the sheet.
      onClose={() => (editing ? leaveEdit(stopEditing) : reporting ? setReporting(false) : onClose())}
      // While editing, a tap outside only puts the keyboard away.
      onBackdrop={() => (reading ? onClose() : Keyboard.dismiss())}
    >
      <SheetHead
        title={editing ? 'Edit spend' : reporting ? 'Report a misread' : credit ? 'Money in' : 'Money out'}
        onClose={() => leaveEdit(onClose)}
        right={
          onEdited && reading ? (
            <Pill
              label="Edit"
              icon="pencil"
              kind="soft"
              small
              onPress={() => setEditing(true)}
              accessibilityLabel="Edit category and note"
            />
          ) : null
        }
      />

      <ToneCard tone={credit ? 'teal' : 'blue'} style={styles.hero}>
        <TouchableOpacity
          activeOpacity={0.8}
          onLongPress={() => handleCopy(merchant, 'Merchant')}
          accessibilityRole="button"
          accessibilityLabel={`Merchant: ${merchant}. Hold to copy.`}
        >
          <Text style={styles.merchant} numberOfLines={2}>
            {merchant}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.amount}
          activeOpacity={0.8}
          onLongPress={() => handleCopy(transaction.amount.toFixed(2), 'Amount')}
          accessibilityRole="button"
          accessibilityLabel={`Amount: ₹${transaction.amount.toFixed(2)}. Hold to copy.`}
        >
          <DotNumber value={formatMoney(transaction.amount)} color={ON_TONE.text} pitch={5.4} maxWidth={amountWidth} />
        </TouchableOpacity>
        {foreign ? <Text style={styles.heroNote}>{foreign}</Text> : null}
        {when ? (
          <TouchableOpacity
            activeOpacity={0.8}
            onLongPress={() => handleCopy(when, 'Date')}
            accessibilityRole="button"
            accessibilityLabel={`Date: ${when}. Hold to copy.`}
          >
            <Text style={styles.heroNote}>{when}</Text>
          </TouchableOpacity>
        ) : null}
        {transaction.location && reading ? (
          <TouchableOpacity
            style={styles.location}
            onPress={() => openLocationInGoogleMaps(transaction.location, transaction.latitude, transaction.longitude)}
            onLongPress={() => handleCopy(transaction.location, 'Location')}
            activeOpacity={0.7}
            hitSlop={{ top: 6, bottom: 6 }}
            accessibilityRole="button"
            accessibilityLabel={`Location: ${transaction.location}. Hold to copy or tap to open in Maps.`}
          >
            <Icon name="map-pin" color={ON_TONE.text} size={15} />
            <Text style={styles.locationText} numberOfLines={2}>
              {transaction.location}
            </Text>
            <Icon name="arrow-up-right" color={ON_TONE.text} size={15} />
          </TouchableOpacity>
        ) : null}
      </ToneCard>

      {reporting ? (
        <ReportParseForm transaction={transaction} onCancel={() => setReporting(false)} onSent={() => setReporting(false)} />
      ) : editing ? (
        <TransactionEditForm
          transaction={transaction}
          onCancel={stopEditing}
          onDirtyChange={trackDirty}
          onSaved={updated => {
            stopEditing();
            onEdited?.(updated);
          }}
        />
      ) : (
        <ScrollView style={styles.scroll} showsVerticalScrollIndicator={false}>
          {onSorted ? <KindRow transaction={transaction} onSorted={onSorted} /> : null}
          {transaction.card_id && transaction.type === 'debit' ? (
            <CardRewardRow transactionId={transaction.id} cardId={transaction.card_id} amount={transaction.amount} />
          ) : null}

          {DETAIL_FIELDS.map(({ key, label, show }) => {
            const value = transaction[key];
            if (value === null || value === undefined || value === '') return null;
            const text = show ? show(value) : String(value);

            return (
              <TouchableOpacity
                key={key}
                style={[styles.field, { borderBottomColor: colors.border }]}
                activeOpacity={0.7}
                onLongPress={() => handleCopy(text, label)}
                onPress={() => handleCopy(text, label)}
                accessibilityRole="button"
                accessibilityLabel={`${label}: ${text}. Hold to copy.`}
              >
                <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>{label}</Text>
                <Text style={[styles.fieldValue, { color: colors.text }]} numberOfLines={3}>
                  {text}
                </Text>
              </TouchableOpacity>
            );
          })}

          {transaction.sms_body ? (
            <>
              <TouchableOpacity
                style={[styles.box, styles.message, { backgroundColor: colors.field }]}
                activeOpacity={0.8}
                onLongPress={() => handleCopy(transaction.sms_body, 'Message')}
                onPress={() => handleCopy(transaction.sms_body, 'Message')}
                accessibilityRole="button"
                accessibilityLabel="Received SMS Message content. Hold to copy."
              >
                <View style={styles.messageHead}>
                  <Icon name="message-square-text" color={colors.text} size={17} />
                  <Text style={[styles.messageTitle, { color: colors.text }]}>The bank’s message</Text>
                  <Icon name="copy" color={colors.textSecondary} size={15} />
                </View>
                <Text style={[styles.messageBody, { color: colors.text }]}>{transaction.sms_body}</Text>
              </TouchableOpacity>
              <Pill
                style={styles.report}
                label="Read this wrong? Report it"
                icon="flag"
                kind="soft"
                small
                onPress={startReport}
                accessibilityLabel="Report that this message was read wrong"
              />
            </>
          ) : transaction.source === 'statement' ? (
            <Text style={[styles.tip, { color: colors.textSecondary }]}>
              Imported from a bank statement, so there’s no message for it.
            </Text>
          ) : null}

          <Text style={[styles.tip, { color: colors.textSecondary }]}>Tap any line to copy it.</Text>
        </ScrollView>
      )}

      {copiedLabel ? (
        <Animated.View style={[styles.toast, { opacity: toastOpacity }]} pointerEvents="none">
          <Tag kind="lime" icon="check" label={`Copied ${copiedLabel} to clipboard`} />
        </Animated.View>
      ) : null}
    </Dialog>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hero: { padding: 18, borderRadius: 22, marginBottom: 12 },
  merchant: { color: ON_TONE.text, fontSize: 18, lineHeight: 23, fontWeight: '600' },
  amount: { marginTop: 12, marginBottom: 6 },
  heroNote: { color: ON_TONE.soft, fontSize: 14, lineHeight: 20, marginTop: 2 },
  location: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ON_TONE.tileEdge,
    backgroundColor: ON_TONE.tile,
    paddingHorizontal: 11,
    paddingVertical: 8,
    marginTop: 12,
  },
  locationText: { flexShrink: 1, color: ON_TONE.text, fontSize: 14, fontWeight: '600' },
  scroll: { flexGrow: 0, flexShrink: 1 },
  box: { borderRadius: 18, padding: 14 },
  boxLabel: { fontSize: 13 },
  kind: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 },
  sort: { alignSelf: 'flex-start', marginBottom: 6 },
  reward: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 6 },
  rewardTier: { fontSize: 15, fontWeight: '600', lineHeight: 20, marginTop: 2 },
  rewardSplit: { fontSize: 13, fontWeight: '600', marginTop: 3 },
  rewardValue: { fontSize: 16, fontWeight: '700', textAlign: 'right' },
  field: { flexDirection: 'row', alignItems: 'center', gap: 20, paddingVertical: 12, borderBottomWidth: 1 },
  fieldLabel: { fontSize: 14.5 },
  fieldValue: { flex: 1, fontSize: 14.5, lineHeight: 20, fontWeight: '600', textAlign: 'right' },
  message: { marginTop: 16 },
  messageHead: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  messageTitle: { flex: 1, fontSize: 14.5, fontWeight: '600' },
  messageBody: { fontSize: 14, lineHeight: 21 },
  report: { alignSelf: 'flex-start', marginTop: 10 },
  tip: { fontSize: 13, lineHeight: 18, textAlign: 'center', marginTop: 14 },
  toast: { position: 'absolute', bottom: 22, alignSelf: 'center' },
});

export default TransactionDetailModal;
