import React, { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { useTheme } from '../theme/ThemeProvider';
import { ON_TONE } from '../theme/colors';
import { formatMoney } from '../utils/format';
import CardEditModal from '../components/CardEditModal';
import AmountPromptModal from '../components/AmountPromptModal';
import { confirmPaid } from '../components/confirmPaid';
import RewardTierPicker from '../components/RewardTierPicker';
import TransactionDetailModal, { TransactionRow } from '../components/TransactionDetailModal';
import {
  CardHead,
  Chip,
  DotNumber,
  GlassCard,
  Icon,
  Meter,
  Pill,
  RoundButton,
  Screen,
  ScrollScreen,
  Tag,
  Text,
  Tile,
  ToneCard,
  TopBar,
} from '../components/ui';
import { loadTransaction } from '../services/transactionEdits';
import {
  CreditCard,
  addRewardEntry,
  deleteRewardEntry,
  getCardOverview,
  getCreditCard,
  loadRewardEntries,
  setReceivedReward,
  setStatementAmount,
  setStatementPaid,
  setTransactionRewardTier,
} from '../services/creditCards';
import {
  CardOverview,
  CycleSummary,
  RewardEntry,
  RewardTxn,
  accelerationOf,
  formatAcceleratedSplit,
  formatMultiplier,
  formatRupees,
  formatShortDate,
  formatUnits,
  isRefundCredit,
  ordinal,
  parseTxnDate,
  resolveTier,
  toDateKey,
  daysUntil,
  dueLabel,
} from '../services/rewards/engine';

type Prompt =
  | { kind: 'statement' }
  | { kind: 'received'; cycle: CycleSummary }
  | { kind: 'redeem' };

const CardDetailScreen = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const cardId: string = route.params?.cardId;
  const { colors } = useTheme();
  const { width } = useWindowDimensions();

  const [card, setCard] = useState<CreditCard | null>(null);
  const [overview, setOverview] = useState<CardOverview | null>(null);
  const [entries, setEntries] = useState<RewardEntry[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [pickerTxn, setPickerTxn] = useState<RewardTxn | null>(null);
  const [detailTxn, setDetailTxn] = useState<TransactionRow | null>(null);

  const load = useCallback(async () => {
    const next = await getCreditCard(cardId);
    setCard(next);
    if (!next) return;
    setOverview(await getCardOverview(next));
    setEntries(await loadRewardEntries(next.id));
  }, [cardId]);

  useFocusEffect(
    useCallback(() => {
      load().catch(e => console.error('Failed to load card:', e));
    }, [load])
  );

  if (!card) {
    return <Screen>{null}</Screen>;
  }

  const program = card.program;
  const cycle = overview?.cycles.find(c => c.key === selectedKey) || overview?.current || null;

  const submitPrompt = async (value: number | null) => {
    if (!prompt || !overview) return;
    try {
      if (prompt.kind === 'statement') {
        await setStatementAmount(card.id, toDateKey(overview.lastStatementDate), value);
      } else if (prompt.kind === 'received') {
        await setReceivedReward(card, prompt.cycle.key, value);
      } else if (prompt.kind === 'redeem' && value !== null && program) {
        await addRewardEntry({
          card_id: card.id,
          kind: 'redeemed',
          cycle_key: null,
          units: overview.balanceUnits,
          amount: value,
          note: null,
        });
      }
    } catch (e: any) {
      Alert.alert('Could not save', e.message || String(e));
    }
    setPrompt(null);
    load();
  };

  const undoPaid = async () => {
    if (!overview) return;
    try {
      await setStatementPaid(card.id, toDateKey(overview.lastStatementDate), false);
      load();
    } catch (e: any) {
      Alert.alert('That didn’t save', e.message || String(e));
    }
  };

  const confirmDeleteEntry = (entry: RewardEntry) => {
    Alert.alert('Remove this redemption?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await deleteRewardEntry(entry.id);
          load();
        },
      },
    ]);
  };

  const openTxn = async (id: string) => {
    try {
      const row = await loadTransaction(id);
      if (row) setDetailTxn(row);
    } catch (e) {
      console.error('Failed to load transaction:', e);
    }
  };

  const pickTier = async (tierId: string | null) => {
    if (!pickerTxn) return;
    await setTransactionRewardTier(pickerTxn.id, tierId);
    setPickerTxn(null);
    load();
  };

  const acceleration = accelerationOf(program);

  // What the bank gave against what it should have, for a closed cycle.
  const renderCompare = (c: CycleSummary) => {
    if (!program) return null;
    if (c.isCurrent) {
      return (
        <Text style={[styles.note, { color: colors.textSecondary }]}>
          Still open. It closes on {formatShortDate(c.end)}.
        </Text>
      );
    }
    const logged = c.receivedUnits !== null;
    const diff = logged ? c.receivedUnits! - c.expectedUnits : 0;
    // Under ₹1 / 1 point is rounding on the bank's side, not a missed credit.
    const ok = Math.abs(diff) < 1;
    return (
      <View style={styles.compare}>
        {logged ? (
          <>
            <Tag
              kind={ok ? 'lime' : diff < 0 ? 'danger' : 'peach'}
              icon={ok ? 'check' : 'triangle-alert'}
              label={
                ok
                  ? 'Matches'
                  : diff < 0
                    ? `Short by ${formatUnits(program, -diff)}`
                    : `${formatUnits(program, diff)} more than expected`
              }
            />
            <Text style={[styles.received, { color: colors.textSecondary }]}>
              You got {formatUnits(program, c.receivedUnits!)}
            </Text>
          </>
        ) : null}
        <Pill
          label={logged ? 'Change' : `Log the ${program.kind === 'points' ? 'points' : 'cashback'} you got`}
          icon={logged ? undefined : 'pencil'}
          kind={logged ? 'soft' : 'solid'}
          small
          onPress={() => setPrompt({ kind: 'received', cycle: c })}
        />
      </View>
    );
  };

  // Progress toward the card's spend-threshold bonus — resets every statement date, not the due date.
  const renderAcceleration = (c: CycleSummary) => {
    if (!acceleration || !program) return null;
    const { threshold, baseRate, acceleratedRate } = acceleration;
    const reached = c.eligibleSpend >= threshold;
    const remaining = threshold - c.eligibleSpend;
    const boosted = formatMultiplier(program, acceleratedRate);
    return (
      <View style={[styles.accel, { borderTopColor: colors.border }]}>
        <View style={styles.line}>
          <Text style={[styles.lineLabel, { color: colors.text }]}>{boosted} rewards</Text>
          <Text style={[styles.lineValue, { color: colors.text }]}>
            {formatRupees(c.eligibleSpend)} of {formatRupees(threshold)}
          </Text>
        </View>
        <Meter value={c.eligibleSpend / threshold} color={reached ? colors.success : colors.link} height={7} />
        <Text style={[styles.note, { color: colors.textSecondary }]}>
          {reached
            ? `${c.isCurrent ? 'Unlocked' : 'Reached'}: ${formatRupees(c.acceleratedSpend)} earned at ${boosted}${
                c.isCurrent ? `, and every spend until ${formatShortDate(c.end)} does too` : ''
              }.`
            : c.isCurrent
              ? `Spend ${formatRupees(remaining)} more by ${formatShortDate(c.end)} and everything after earns ${boosted} instead of ${formatMultiplier(program, baseRate)}.`
              : `Fell ${formatRupees(remaining)} short, so everything earned ${formatMultiplier(program, baseRate)}.`}
        </Text>
      </View>
    );
  };

  const redemptions = entries.filter(e => e.kind === 'redeemed');
  const days = overview ? daysUntil(overview.dueDate) : 0;
  const unbilled = Math.max(0, overview?.current.netSpend || 0);

  return (
    <ScrollScreen>
      <TopBar
        onBack={() => navigation.goBack()}
        right={<Pill label="Edit card" icon="pencil" kind="soft" small onPress={() => setEditing(true)} />}
      />
      <View style={styles.heading}>
        <Text style={[styles.name, { color: colors.text }]} accessibilityRole="header">{card.name}</Text>
        <Text style={[styles.about, { color: colors.textSecondary }]}>
          •• {card.last4 || '—'}
          {card.statement_day ? ` · statement on the ${ordinal(card.statement_day)}` : ''}
          {card.due_day ? ` · due on the ${ordinal(card.due_day)}` : ''}
        </Text>
      </View>

      {!overview ? (
        <GlassCard>
          <CardHead
            icon="calendar"
            title="Add a statement date"
            note="It’s needed to split spends into billing cycles and work out what’s due."
          />
          <Pill label="Add it" onPress={() => setEditing(true)} />
        </GlassCard>
      ) : (
        <>
          <ToneCard tone="blue">
            <CardHead
              title="Left to pay"
              onTone
              right={
                overview.toPay > 0 ? (
                  <Tag
                    kind={days <= 3 ? 'peach' : 'white'}
                    icon="calendar-clock"
                    label={`${formatShortDate(overview.dueDate)} · ${dueLabel(days)}`}
                  />
                ) : (
                  <Tag kind="lime" icon="check" label="Paid" />
                )
              }
            />
            <DotNumber value={formatMoney(overview.toPay)} color={ON_TONE.text} maxWidth={width - 72} />
            <View style={styles.tiles}>
              <Tile label={`Billed ${formatShortDate(overview.lastStatementDate)}`} value={formatMoney(overview.billed)} />
              {overview.markedPaidAt ? (
                <Tile label="Marked as paid" value={formatShortDate(parseTxnDate(overview.markedPaidAt))} />
              ) : (
                <Tile label="Paid since" value={formatMoney(overview.paidSinceStatement)} />
              )}
            </View>
            <View style={[styles.tiles, styles.tilesNext]}>
              <Tile label="Not billed yet" value={formatMoney(unbilled)} />
              {card.credit_limit ? (
                <Tile
                  label="Limit left"
                  value={`≈ ${formatRupees(Math.max(0, card.credit_limit - overview.toPay - unbilled))}`}
                />
              ) : null}
            </View>
            <View style={styles.billed}>
              <Text style={styles.billedNote}>
                {overview.billedIsManual ? 'Billed amount from your statement.' : 'Billed amount worked out from messages.'}
              </Text>
              <Pill
                label={overview.billedIsManual ? 'Change' : 'Enter the real one'}
                kind="onToneSoft"
                small
                onPress={() => setPrompt({ kind: 'statement' })}
              />
            </View>
            {overview.toPay > 0 ? (
              <Pill
                style={styles.paid}
                label="Mark as paid"
                icon="check"
                kind="onTone"
                onPress={() => confirmPaid(card, overview, load)}
              />
            ) : overview.markedPaidAt ? (
              <Pill style={styles.paid} label="Not paid yet" kind="onToneSoft" onPress={undoPaid} />
            ) : null}
          </ToneCard>

          {program && !program.autoCredit ? (
            <GlassCard>
              <CardHead
                icon="gift"
                title="Rewards to redeem"
                note={`Credited through the last statement. ${formatUnits(program, overview.current.expectedUnits)} more is building up this cycle.`}
              />
              <Text style={[styles.balance, { color: colors.text }]}>
                {formatUnits(program, overview.balanceUnits)}
                {program.kind === 'points' ? (
                  <Text style={[styles.worth, { color: colors.textSecondary }]}>
                    {'  '}≈ {formatRupees(overview.balanceUnits * program.pointValue, 2)}
                  </Text>
                ) : null}
              </Text>
              {overview.balanceUnits > 0 ? (
                <Pill style={styles.redeem} label="Mark all as redeemed" onPress={() => setPrompt({ kind: 'redeem' })} />
              ) : null}
              {redemptions.map(entry => (
                <View key={entry.id} style={styles.line}>
                  <Text style={[styles.lineLabel, { color: colors.textSecondary }]}>
                    Redeemed {formatShortDate(parseTxnDate(entry.date))} · {formatUnits(program, entry.units)}
                  </Text>
                  <Text style={[styles.lineValue, { color: colors.text }]}>{formatRupees(entry.amount, 2)}</Text>
                  <RoundButton icon="trash-2" size={32} onPress={() => confirmDeleteEntry(entry)} accessibilityLabel="Remove this redemption" />
                </View>
              ))}
            </GlassCard>
          ) : null}

          <Text style={[styles.section, { color: colors.text }]} accessibilityRole="header">Billing cycles</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.cycles} contentContainerStyle={styles.chips}>
            {overview.cycles.map(c => (
              <Chip
                key={c.key}
                label={c.isCurrent ? 'Current' : formatShortDate(c.end)}
                selected={c.key === cycle?.key}
                onPress={() => setSelectedKey(c.key)}
              />
            ))}
          </ScrollView>

          {cycle ? (
            <>
              <GlassCard>
                <CardHead icon="calendar" title={`${formatShortDate(cycle.start)} to ${formatShortDate(cycle.end)}`} />
                <View style={styles.line}>
                  <Text style={[styles.lineLabel, { color: colors.textSecondary }]}>Spent</Text>
                  <Text style={[styles.lineValue, { color: colors.text }]}>{formatRupees(cycle.spend, 2)}</Text>
                </View>
                {cycle.refunds > 0 ? (
                  <View style={styles.line}>
                    <Text style={[styles.lineLabel, { color: colors.textSecondary }]}>Refunds and cashback</Text>
                    <Text style={[styles.lineValue, { color: colors.success }]}>−{formatRupees(cycle.refunds, 2)}</Text>
                  </View>
                ) : null}
                {cycle.payments > 0 ? (
                  <View style={styles.line}>
                    <Text style={[styles.lineLabel, { color: colors.textSecondary }]}>Payments made</Text>
                    <Text style={[styles.lineValue, { color: colors.success }]}>{formatRupees(cycle.payments, 2)}</Text>
                  </View>
                ) : null}
                {program ? (
                  <>
                    <View style={styles.line}>
                      <Text style={[styles.lineLabel, { color: colors.textSecondary }]}>
                        {program.kind === 'points' ? 'Points' : 'Cashback'} it should earn
                      </Text>
                      <Text style={[styles.lineValue, { color: colors.text }]}>
                        {formatUnits(program, cycle.expectedUnits)}
                        {program.kind === 'points' ? ` · ${formatRupees(cycle.expectedValue, 2)}` : ''}
                      </Text>
                    </View>
                    {renderCompare(cycle)}
                  </>
                ) : null}
                {renderAcceleration(cycle)}
              </GlassCard>

              <GlassCard style={styles.txns}>
                {cycle.txns.length === 0 ? (
                  <Text style={[styles.empty, { color: colors.textSecondary }]}>No transactions in this cycle.</Text>
                ) : null}
                {cycle.txns.map((txn, i) => {
                  const isDebit = txn.type === 'debit';
                  const reward = overview.rewards.get(txn.id);
                  const tier = isDebit && program ? resolveTier(program, txn) : null;
                  const capped = reward && reward.units < reward.uncappedUnits;
                  const split = tier && program && reward ? formatAcceleratedSplit(program, tier, reward) : null;
                  return (
                    <View key={txn.id} style={[styles.txn, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}>
                      {/* Only this line opens the sheet. Wrapping the whole row would
                          merge the tier chip into it for VoiceOver, out of reach. */}
                      <TouchableOpacity
                        style={styles.txnTop}
                        activeOpacity={0.7}
                        onPress={() => openTxn(txn.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`${txn.merchant_raw || 'Transaction'}, ${formatRupees(txn.amount, 2)}. Opens the message and reward tier.`}
                      >
                        <View style={styles.flex}>
                          <Text style={[styles.merchant, { color: colors.text }]} numberOfLines={1}>
                            {txn.merchant_raw || (isDebit ? 'Spend' : 'Credit')}
                          </Text>
                          <Text style={[styles.date, { color: colors.textSecondary }]}>
                            {formatShortDate(parseTxnDate(txn.date))}
                            {!isDebit ? (isRefundCredit(txn) ? ' · refund' : ' · payment') : ''}
                          </Text>
                        </View>
                        <Text style={[styles.amount, { color: isDebit ? colors.text : colors.success }]}>
                          {isDebit ? '−' : '+'}
                          {formatMoney(txn.amount)}
                        </Text>
                      </TouchableOpacity>
                      {tier && program ? (
                        <TouchableOpacity
                          style={[styles.tier, { backgroundColor: colors.field }]}
                          onPress={() => setPickerTxn(txn)}
                          activeOpacity={0.7}
                          accessibilityRole="button"
                          accessibilityLabel={`Reward tier: ${tier.label}. Tap to change.`}
                        >
                          <Text style={[styles.tierLabel, { color: colors.text }]} numberOfLines={1}>
                            {tier.label}
                            {txn.reward_tier ? '' : ' · auto'}
                          </Text>
                          <Text style={[styles.earned, { color: reward && reward.units > 0 ? colors.success : colors.textSecondary }]}>
                            {formatUnits(program, reward?.units || 0)}
                            {capped ? ' (capped)' : ''}
                          </Text>
                          <Icon name="chevron-down" color={colors.textSecondary} size={15} />
                        </TouchableOpacity>
                      ) : null}
                      {split ? <Text style={[styles.split, { color: colors.success }]}>{split}</Text> : null}
                    </View>
                  );
                })}
              </GlassCard>
            </>
          ) : null}
        </>
      )}

      <CardEditModal
        visible={editing}
        card={card}
        onClose={() => setEditing(false)}
        onSaved={async () => {
          setEditing(false);
          const stillExists = await getCreditCard(card.id);
          if (!stillExists) navigation.goBack();
          else load();
        }}
      />

      <RewardTierPicker
        visible={!!pickerTxn}
        program={program}
        amount={pickerTxn?.amount || 0}
        currentTierId={pickerTxn && program ? resolveTier(program, pickerTxn)?.id || null : null}
        isExplicit={!!pickerTxn?.reward_tier}
        onSelect={pickTier}
        onClose={() => setPickerTxn(null)}
      />

      <TransactionDetailModal
        transaction={detailTxn}
        onEdited={updated => setDetailTxn(updated)}
        onClose={() => {
          setDetailTxn(null);
          // The sheet can change the reward tier, which moves this cycle's totals.
          load();
        }}
      />

      <AmountPromptModal
        visible={prompt?.kind === 'statement'}
        title="Statement amount"
        message="Enter the total due from the actual statement. It replaces the estimate built from SMS alerts."
        label="Total amount due (₹)"
        initialValue={overview?.billed}
        clearLabel={overview?.billedIsManual ? 'Use estimate' : undefined}
        onSubmit={submitPrompt}
        onClose={() => setPrompt(null)}
      />
      <AmountPromptModal
        visible={prompt?.kind === 'received'}
        title={program?.kind === 'points' ? 'Points credited' : 'Cashback received'}
        message={
          prompt?.kind === 'received' && program
            ? `For the statement of ${formatShortDate(prompt.cycle.end)}. Expected ${formatUnits(program, prompt.cycle.expectedUnits)}.`
            : undefined
        }
        label={program?.kind === 'points' ? 'Points' : 'Amount (₹)'}
        initialValue={prompt?.kind === 'received' ? prompt.cycle.receivedUnits ?? prompt.cycle.expectedUnits : null}
        clearLabel={prompt?.kind === 'received' && prompt.cycle.receivedUnits !== null ? 'Remove' : undefined}
        confirmClear="Remove the logged amount for this statement? This can't be undone."
        onSubmit={submitPrompt}
        onClose={() => setPrompt(null)}
      />
      <AmountPromptModal
        visible={prompt?.kind === 'redeem'}
        title="Mark all as redeemed"
        message={program && overview ? `Redeeming ${formatUnits(program, overview.balanceUnits)}. What did you get for them?` : undefined}
        label="Value received (₹)"
        initialValue={program && overview ? overview.balanceUnits * program.pointValue : null}
        submitLabel="Redeem"
        onSubmit={submitPrompt}
        onClose={() => setPrompt(null)}
      />
    </ScrollScreen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  heading: { paddingHorizontal: 6, marginBottom: 16 },
  name: { fontSize: 31, lineHeight: 35, fontWeight: '600', letterSpacing: -1 },
  about: { fontSize: 14.5, marginTop: 5 },
  tiles: { flexDirection: 'row', gap: 7, marginTop: 16 },
  tilesNext: { marginTop: 7 },
  billed: { flexDirection: 'row', alignItems: 'center', gap: 12, marginTop: 14 },
  billedNote: { flex: 1, color: ON_TONE.soft, fontSize: 13.5, lineHeight: 18 },
  paid: { marginTop: 14 },
  balance: { fontSize: 26, fontWeight: '700', letterSpacing: -0.6 },
  worth: { fontSize: 15, fontWeight: '500', letterSpacing: 0 },
  redeem: { marginTop: 14, marginBottom: 6 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 6 },
  lineLabel: { flex: 1, fontSize: 14.5 },
  lineValue: { fontSize: 15, fontWeight: '700' },
  section: { fontSize: 21, fontWeight: '600', letterSpacing: -0.4, marginTop: 8, marginBottom: 12, paddingHorizontal: 6 },
  cycles: { flexGrow: 0, marginHorizontal: -14, marginBottom: 14 },
  chips: { gap: 8, paddingHorizontal: 14 },
  note: { fontSize: 13.5, lineHeight: 19, marginTop: 6 },
  compare: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 10 },
  received: { flex: 1, fontSize: 13.5 },
  accel: { borderTopWidth: 1, marginTop: 14, paddingTop: 10 },
  empty: { fontSize: 14.5, textAlign: 'center', paddingVertical: 12 },
  txns: { paddingVertical: 8 },
  txn: { paddingVertical: 12 },
  txnTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  merchant: { fontSize: 15.5, fontWeight: '600' },
  date: { fontSize: 13, marginTop: 2 },
  amount: { fontSize: 15.5, fontWeight: '700' },
  tier: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, paddingHorizontal: 12, minHeight: 36, marginTop: 9 },
  tierLabel: { flex: 1, fontSize: 13.5, fontWeight: '600' },
  earned: { fontSize: 13.5, fontWeight: '700' },
  split: { fontSize: 13, fontWeight: '600', marginTop: 6 },
});

export default CardDetailScreen;
