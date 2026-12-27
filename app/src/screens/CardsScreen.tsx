import React, { useCallback, useState } from 'react';
import { RefreshControl, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useTheme } from '../theme/ThemeProvider';
import { ON_TONE } from '../theme/colors';
import BankIcon from '../components/BankIcon';
import CardEditModal from '../components/CardEditModal';
import { confirmPaid } from '../components/confirmPaid';
import {
  CardHead,
  DotNumber,
  GlassCard,
  Headline,
  Icon,
  Meter,
  Pill,
  RoundButton,
  ScrollScreen,
  Tag,
  Text,
  Tile,
  ToneCard,
} from '../components/ui';
import { CreditCard, getCardOverview, loadCreditCards } from '../services/creditCards';
import { CardOverview, daysUntil, dueLabel, formatRupees, formatShortDate, formatUnits, ordinal } from '../services/rewards/engine';

interface CardRow {
  card: CreditCard;
  overview: CardOverview | null;
}

const CardsScreen = () => {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [rows, setRows] = useState<CardRow[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [adding, setAdding] = useState(false);

  const load = useCallback(async () => {
    try {
      const cards = await loadCreditCards();
      const next = await Promise.all(cards.map(async card => ({ card, overview: await getCardOverview(card) })));
      // Bills first, soonest due at the top; paid-up cards keep their name order.
      const dueTime = ({ overview }: CardRow) => (overview && overview.toPay > 0 ? overview.dueDate.getTime() : Infinity);
      setRows(next.sort((a, b) => (dueTime(a) === dueTime(b) ? 0 : dueTime(a) - dueTime(b))));
    } catch (e) {
      console.error('Failed to load cards:', e);
    } finally {
      setLoaded(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const totalToPay = rows.reduce((sum, r) => sum + (r.overview?.toPay || 0), 0);
  const totalUnbilled = rows.reduce((sum, r) => sum + Math.max(0, r.overview?.current.netSpend || 0), 0);
  const totalRewards = rows.reduce((sum, r) => sum + (r.overview?.current.expectedValue || 0), 0);
  const anyRewards = rows.some(r => r.card.program);
  const unpaid = rows
    .filter(r => r.overview && r.overview.toPay > 0)
    .sort((a, b) => a.overview!.dueDate.getTime() - b.overview!.dueDate.getTime());
  const next = unpaid[0];
  const nextDays = next ? daysUntil(next.overview!.dueDate) : 0;

  const title = !loaded
    ? 'Your cards.'
    : rows.length === 0
      ? 'No cards yet.'
      : next
        ? `${unpaid.length} ${unpaid.length === 1 ? 'bill' : 'bills'} to pay.`
        : 'Every bill is paid.';
  const remark = !loaded
    ? undefined
    : rows.length === 0
      ? 'Add one to see what’s due.'
      : next
        ? `${next.card.name} ${nextDays < 0 ? 'is overdue' : nextDays === 0 ? 'is due today' : nextDays === 1 ? 'is due tomorrow' : 'comes first'}.`
        : 'Nothing due right now.';

  return (
    <ScrollScreen refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}>
      <Headline
        eyebrow="Cards"
        title={title}
        remark={remark}
        action={<RoundButton icon="plus" solid onPress={() => setAdding(true)} accessibilityLabel="Add a card" />}
      />

      {rows.length > 0 ? (
        <ToneCard tone="blue">
          <CardHead
            icon="credit-card"
            title="Left to pay"
            onTone
            right={
              next ? (
                <Tag
                  kind={nextDays <= 3 ? 'peach' : 'white'}
                  icon="calendar-clock"
                  label={dueLabel(nextDays).replace(/^./, c => c.toUpperCase())}
                />
              ) : (
                <Tag kind="lime" icon="check" label="All paid" />
              )
            }
          />
          <DotNumber value={formatRupees(totalToPay)} color={ON_TONE.text} maxWidth={width - 72} />
          <View style={styles.tiles}>
            <Tile label="Not billed yet" value={formatRupees(totalUnbilled)} />
            {anyRewards ? <Tile label="Rewards so far" value={`≈ ${formatRupees(totalRewards)}`} /> : null}
          </View>
        </ToneCard>
      ) : null}

      {loaded && rows.length === 0 ? (
        <GlassCard>
          <CardHead icon="credit-card" title="What you’ll see here" />
          <Text style={[styles.text, { color: colors.textSecondary }]}>
            Add a card’s last digits and statement date. Spends are matched to it from your bank’s messages, so you can see
            what’s due and the cashback or points it should have earned.
          </Text>
          <Pill label="Add a card" icon="plus" onPress={() => setAdding(true)} />
        </GlassCard>
      ) : null}

      {rows.map(({ card, overview }) => {
        const days = overview ? daysUntil(overview.dueDate) : 0;
        const program = card.program;
        const unbilled = Math.max(0, overview?.current.netSpend || 0);
        const used = overview && card.credit_limit ? (overview.toPay + unbilled) / card.credit_limit : null;
        const figures = overview
          ? [
              { label: 'Not billed yet', value: formatRupees(unbilled) },
              ...(program ? [{ label: 'Earned this cycle', value: formatUnits(program, overview.current.expectedUnits) }] : []),
              ...(program && !program.autoCredit
                ? [{ label: 'To redeem', value: formatUnits(program, overview.balanceUnits) }]
                : []),
            ]
          : [];
        return (
          <GlassCard key={card.id}>
            <TouchableOpacity
              onPress={() => navigation.navigate('CardDetail', { cardId: card.id })}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`${card.name}, ${
                !overview
                  ? 'needs a statement date'
                  : overview.toPay > 0
                    ? `${formatRupees(overview.toPay)} to pay, ${dueLabel(days)}`
                    : 'paid'
              }`}
            >
              <View style={styles.head}>
                <View style={[styles.bank, { backgroundColor: colors.logoTile }]}>
                  <BankIcon bank={card.bank || card.name} size={24} />
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{card.name}</Text>
                  <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
                    •• {card.last4 || '—'}
                    {card.statement_day ? ` · statement on the ${ordinal(card.statement_day)}` : ''}
                  </Text>
                </View>
                <Icon name="chevron-right" color={colors.textSecondary} size={18} />
              </View>

              {overview ? (
                <>
                  <View style={styles.due}>
                    <Text style={[styles.amount, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit>
                      {overview.toPay > 0 ? formatRupees(overview.toPay) : 'Nothing to pay'}
                    </Text>
                    {overview.toPay > 0 ? (
                      <Tag
                        kind={days <= 3 ? 'danger' : 'soft'}
                        label={`${formatShortDate(overview.dueDate)} · ${dueLabel(days)}`}
                      />
                    ) : overview.markedPaidAt ? (
                      <Tag kind="lime" icon="check" label="Marked as paid" />
                    ) : null}
                  </View>
                  {used !== null ? (
                    <View style={styles.limit}>
                      <Meter value={used} color={used > 0.8 ? colors.danger : colors.link} height={6} />
                      <Text style={[styles.meta, { color: colors.textSecondary }]}>
                        {Math.round(used * 100)}% of the {formatRupees(card.credit_limit!)} limit used
                      </Text>
                    </View>
                  ) : null}
                  <View style={[styles.figures, { borderTopColor: colors.border }]}>
                    {figures.map(f => (
                      <View key={f.label} style={styles.flex}>
                        <Text style={[styles.figureLabel, { color: colors.textSecondary }]}>{f.label}</Text>
                        <Text style={[styles.figure, { color: colors.text }]}>{f.value}</Text>
                      </View>
                    ))}
                  </View>
                </>
              ) : (
                <Text style={[styles.setup, { color: colors.warning }]}>Add a statement date to see what’s due.</Text>
              )}
            </TouchableOpacity>
            {/* Beside the row rather than in it, or VoiceOver couldn't reach it. */}
            {overview && overview.toPay > 0 ? (
              <Pill
                style={styles.paid}
                label="Mark as paid"
                icon="check"
                kind="soft"
                small
                accessibilityLabel={`Mark ${card.name}’s bill as paid`}
                onPress={() => confirmPaid(card, overview, load)}
              />
            ) : null}
          </GlassCard>
        );
      })}

      {rows.length > 0 ? (
        <Text style={[styles.footnote, { color: colors.textSecondary }]}>
          Worked out from your bank’s messages. If a payment is missing, mark the bill as paid. If a
          statement shows a different total, open the card and enter it.
        </Text>
      ) : null}

      <CardEditModal
        visible={adding}
        card={null}
        onClose={() => setAdding(false)}
        onSaved={() => {
          setAdding(false);
          load();
        }}
      />
    </ScrollScreen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  tiles: { flexDirection: 'row', gap: 7, marginTop: 16 },
  text: { fontSize: 15, lineHeight: 22, marginBottom: 16 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bank: { width: 46, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  name: { fontSize: 17, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 2 },
  due: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 16 },
  amount: { flexShrink: 1, fontSize: 25, fontWeight: '700', letterSpacing: -0.6 },
  limit: { marginTop: 12, gap: 5 },
  paid: { marginTop: 14 },
  figures: { flexDirection: 'row', gap: 10, borderTopWidth: 1, marginTop: 14, paddingTop: 12 },
  figureLabel: { fontSize: 13 },
  figure: { fontSize: 15, fontWeight: '700', marginTop: 2 },
  setup: { fontSize: 14, fontWeight: '600', marginTop: 14 },
  footnote: { fontSize: 13, lineHeight: 18, textAlign: 'center', paddingHorizontal: 20 },
});

export default CardsScreen;
