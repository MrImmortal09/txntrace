import React, { useCallback, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import TransactionDetailModal, { TransactionRow } from '../components/TransactionDetailModal';
import { confirmSalary } from '../components/confirmSalary';
import { CardHead, Fact, GlassCard, Headline, Icon, IconName, ListRow, Pill, ScrollScreen, SheetPage, Text, TopBar } from '../components/ui';
import { useReviewQueue } from '../services/reviewQueue';
import { byMonth, loadPayers, loadTransactionsOfKind, Payer, SortedKind, totalOfKind } from '../services/transactionKinds';
import { useTheme } from '../theme/ThemeProvider';
import { formatDay, formatMoney, formatWhole, parseStoredDate } from '../utils/format';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

const LOOKS: Record<SortedKind, { icon: IconName; title: string; empty: string; emptyNote: string }> = {
  salary: {
    icon: 'hand-coins',
    title: 'Salary.',
    empty: 'None recorded yet.',
    emptyNote:
      'Pick who pays you and all their payments are kept here, past and future. In Review, the Salary button on money coming in does the same.',
  },
  card_payment: {
    icon: 'credit-card',
    title: 'Card bill payments.',
    empty: 'None seen yet.',
    emptyNote:
      'When a bank message says you paid a credit card bill, it’s kept here. It skips Review and isn’t counted as spending, because what the card bought already is.',
  },
};

/** What the app sorted without asking: the salary record, or the card bills paid. Tap one to correct it. */
const SortedScreen = () => {
  const navigation = useNavigation<any>();
  const kind: SortedKind = useRoute<any>().params?.kind === 'card_payment' ? 'card_payment' : 'salary';
  const { colors } = useTheme();
  const { refresh: refreshQueue } = useReviewQueue();
  const [rows, setRows] = useState<TransactionRow[] | null>(null);
  const [payers, setPayers] = useState<Payer[]>([]);
  const [picking, setPicking] = useState(false);
  const [selected, setSelected] = useState<TransactionRow | null>(null);
  const look = LOOKS[kind];

  const load = useCallback(async () => {
    try {
      setRows(await loadTransactionsOfKind(kind));
      if (kind === 'salary') setPayers(await loadPayers());
    } catch (error) {
      console.error('Failed to load sorted transactions:', error);
    }
  }, [kind]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  const changed = () => {
    setSelected(null);
    load();
    // An un-marked one goes to Review, and a marked one leaves it.
    refreshQueue();
  };

  const months = useMemo(() => byMonth(kind, rows || []), [kind, rows]);
  const facts: Fact[] = [];
  if (kind === 'salary' && rows?.length) {
    const from = new Set(rows.map(r => r.merchant_raw)).size;
    facts.push({ parts: ['', formatWhole(totalOfKind(kind, rows)), ` in ${plural(rows.length, 'payment')} from ${plural(from, 'payer')}.`] });
  } else if (rows?.length) {
    facts.push({ parts: ['Not counted as spending. What your cards bought already is.'] });
  }

  if (!rows) return <ScrollScreen>{null}</ScrollScreen>;

  return (
    <>
      <ScrollScreen>
        <TopBar onBack={() => navigation.goBack()} />
        <Headline
          title={look.title}
          remark={
            months.length === 0
              ? look.empty
              : `${formatWhole(months[0].total)} in ${months[0].title.replace(/ \d+$/, '')}.`
          }
          facts={facts}
        />

        {months.length === 0 ? (
          <GlassCard>
            <CardHead icon={look.icon} title="How this works" />
            <Text style={[styles.note, { color: colors.textSecondary }]}>{look.emptyNote}</Text>
          </GlassCard>
        ) : null}

        {kind === 'salary' && payers.length > 0 ? (
          <Pill
            style={styles.add}
            label={months.length ? 'Add another payer' : 'Pick who pays you'}
            icon="plus"
            kind={months.length ? 'soft' : 'solid'}
            onPress={() => setPicking(true)}
          />
        ) : null}

        {months.map(month => (
          <GlassCard key={month.key}>
            <CardHead
              title={month.title}
              right={<Text style={[styles.total, { color: colors.text }]}>{formatMoney(month.total)}</Text>}
            />
            {month.rows.map((row, i) => (
              <PaymentRow key={row.id} row={row} divided={i > 0} onPress={() => setSelected(row)} />
            ))}
          </GlassCard>
        ))}
      </ScrollScreen>

      <SheetPage
        visible={picking}
        title="Who pays your salary?"
        note="Everyone who’s sent you money, biggest first. Friends you’ve settled with aren’t listed."
        onClose={() => setPicking(false)}
      >
        <ScrollView contentContainerStyle={styles.payers}>
          {payers.map((payer, i) => (
            <ListRow
              key={payer.id}
              icon="landmark"
              title={payer.name}
              note={`${formatWhole(payer.total)} in ${plural(payer.count, 'payment')}`}
              right={<Icon name="plus" color={colors.textSecondary} size={18} />}
              onPress={() =>
                confirmSalary({ id: payer.id, merchant_raw: payer.name }, () => {
                  // Stays open for the next employer; the list drops this one.
                  changed();
                })
              }
              divided={i > 0}
            />
          ))}
        </ScrollView>
      </SheetPage>

      <TransactionDetailModal transaction={selected} onClose={() => setSelected(null)} onSorted={changed} />
    </>
  );
};

const PaymentRow = ({ row, divided, onPress }: { row: TransactionRow; divided: boolean; onPress: () => void }) => {
  const { colors } = useTheme();
  const date = parseStoredDate(row.date);
  // The card confirming it got the money, rather than the bank account paying.
  const reached = row.kind === 'card_payment' && row.type === 'credit';
  const title = reached ? `Reached your ${row.bank || ''} card`.replace('  ', ' ') : row.merchant_raw || 'Unknown';
  const when = date ? formatDay(date) : '';
  return (
    <TouchableOpacity
      style={[styles.row, divided && { borderTopWidth: 1, borderTopColor: colors.border }]}
      onPress={onPress}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`${title}, ${formatMoney(row.amount)}, ${when}`}
      accessibilityHint="Opens the details"
    >
      <View style={styles.rowText}>
        <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={1}>{title}</Text>
        <Text style={[styles.rowMeta, { color: colors.textSecondary }]}>{when}</Text>
      </View>
      <Text
        style={[
          styles.rowAmount,
          { color: row.kind === 'salary' ? colors.success : reached ? colors.textSecondary : colors.text },
        ]}
      >
        {formatMoney(row.amount)}
      </Text>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  note: { fontSize: 15, lineHeight: 22 },
  add: { marginBottom: 14 },
  total: { fontSize: 16, fontWeight: '700' },
  payers: { paddingHorizontal: 18, paddingBottom: 24 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11, minHeight: 56 },
  rowText: { flex: 1, minWidth: 0 },
  rowTitle: { fontSize: 15.5, fontWeight: '600', lineHeight: 20 },
  rowMeta: { fontSize: 13, marginTop: 2 },
  rowAmount: { fontSize: 15.5, fontWeight: '700' },
});

export default SortedScreen;
