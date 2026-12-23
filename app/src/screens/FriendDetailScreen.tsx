import React, { useCallback, useState } from 'react';
import { Alert, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { db } from '../db/schema';
import { settleDebtToFriend, clearAllDebtsWithContact } from '../services/settlements';
import TransactionDetailModal, { TransactionRow } from '../components/TransactionDetailModal';
import AddExpenseModal from '../components/AddExpenseModal';
import EditDebtModal, { EditableLedgerEntry } from '../components/EditDebtModal';
import {
  Avatar,
  CardHead,
  DotNumber,
  GlassCard,
  Icon,
  IconName,
  Pill,
  ScrollScreen,
  Text,
  ToneCard,
  TopBar,
} from '../components/ui';
import { useTheme } from '../theme/ThemeProvider';
import { ON_TONE } from '../theme/colors';
import { formatDayTime, formatMoney } from '../utils/format';

export type LedgerEntry = EditableLedgerEntry;

const FriendDetailScreen = () => {
  const { colors } = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { width } = useWindowDimensions();
  const { contactId, contactName } = route.params;
  const [entries, setEntries] = useState<LedgerEntry[]>([]);
  const [balance, setBalance] = useState(0);
  const [selected, setSelected] = useState<TransactionRow | null>(null);
  const [editingEntry, setEditingEntry] = useState<LedgerEntry | null>(null);
  const [addVisible, setAddVisible] = useState(false);
  const [addMode, setAddMode] = useState<'paid' | 'received'>('paid');

  const loadHistory = useCallback(async () => {
    try {
      const splitsRes = await db.execute(
        `SELECT s.id, s.transaction_id, s.amount_owed, COALESCE(s.original_amount, s.amount_owed, t.amount, 0) as split_amount, s.settled, COALESCE(t.date, datetime('now')) as date, COALESCE(t.merchant_raw, 'Shared Expense') as merchant_raw, t.location, t.latitude, t.longitude
         FROM splits s LEFT JOIN transactions t ON t.id = s.transaction_id
         WHERE s.contact_id = ? ORDER BY COALESCE(t.date, datetime('now')) DESC`,
        [contactId]
      );
      const splitRows: any = splitsRes.rows;
      const splits: LedgerEntry[] = (splitRows?._array || splitRows || []).map((r: any) => ({
        kind: 'split' as const,
        id: r.id,
        transactionId: r.transaction_id,
        date: r.date,
        amount: r.split_amount,
        amountOwed: r.amount_owed,
        merchant: r.merchant_raw,
        settled: !!r.settled,
        location: r.location,
        latitude: r.latitude,
        longitude: r.longitude,
      }));

      const settlementsRes = await db.execute(
        `SELECT s.id, s.transaction_id, s.amount, s.unapplied_amount, s.date, t.location, t.latitude, t.longitude
         FROM settlements s
         LEFT JOIN transactions t ON t.id = s.transaction_id
         WHERE s.contact_id = ? ORDER BY s.date DESC`,
        [contactId]
      );
      const settlementRows: any = settlementsRes.rows;
      const settlements: LedgerEntry[] = (settlementRows?._array || settlementRows || []).map((r: any) => ({
        kind: 'settlement' as const,
        id: r.id,
        transactionId: r.transaction_id,
        date: r.date,
        amount: r.amount,
        unappliedAmount: r.unapplied_amount || 0,
        merchant: null,
        settled: true,
        location: r.location,
        latitude: r.latitude,
        longitude: r.longitude,
      }));

      const parseTime = (dStr?: string | null) => {
        if (!dStr) return 0;
        const clean = dStr.includes(' ') && !dStr.includes('T') ? dStr.replace(' ', 'T') : dStr;
        return new Date(clean).getTime() || 0;
      };

      const combined = [...splits, ...settlements].sort(
        (a, b) => parseTime(b.date) - parseTime(a.date)
      );
      setEntries(combined);

      const openSplitsTotal = splits
        .filter((s: LedgerEntry) => !s.settled)
        .reduce((sum: number, s: LedgerEntry) => sum + (s.amountOwed ?? 0), 0);
      const unappliedTotal = settlements
        .reduce((sum: number, s: LedgerEntry) => sum + (s.unappliedAmount ?? 0), 0);
      const net = Number((openSplitsTotal - unappliedTotal).toFixed(2));
      setBalance(net);
    } catch (error) {
      console.error('Failed to load friend history:', error);
    }
  }, [contactId]);

  useFocusEffect(
    useCallback(() => {
      loadHistory();
    }, [loadHistory])
  );

  const handleSettleUp = () => {
    if (balance >= 0) return;
    const amountToSettle = Math.abs(balance);
    Alert.alert(
      'Settle Debt',
      `Clear debt of ₹${amountToSettle.toFixed(2)} to ${contactName}?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Mark Settled',
          onPress: async () => {
            try {
              await settleDebtToFriend(contactId, contactName, amountToSettle);
              loadHistory();
            } catch (err: any) {
              console.error('Failed to settle debt:', err);
              Alert.alert('Error', err?.message || 'Failed to settle debt.');
            }
          },
        },
      ]
    );
  };

  const handleClearAllDebts = () => {
    Alert.alert(
      'Clear All Debts',
      `Clear all outstanding debts and balances with ${contactName}? All open splits will be marked settled.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: async () => {
            try {
              await clearAllDebtsWithContact(contactId);
              loadHistory();
            } catch (err: any) {
              console.error('Failed to clear debts:', err);
              Alert.alert('Error', err?.message || 'Failed to clear debts.');
            }
          },
        },
      ]
    );
  };

  const openOriginalMessage = async (transactionId?: string | null) => {
    if (!transactionId) return;
    try {
      const res = await db.execute('SELECT * FROM transactions WHERE id = ?', [transactionId]);
      const rows: any = res.rows;
      const arr = rows?._array || rows || [];
      if (arr[0]) {
        setSelected(arr[0]);
      } else {
        Alert.alert('Transaction Not Found', 'The original transaction record is no longer available.');
      }
    } catch (error) {
      console.error('Failed to load original transaction:', error);
      Alert.alert('Error', 'Failed to load original transaction.');
    }
  };

  const getEntryTitle = (item: LedgerEntry) => {
    if (item.kind === 'settlement') {
      return `${contactName} paid you`;
    }
    const m = item.merchant?.trim() || '';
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
    return `You paid for ${m || 'a shared expense'}`;
  };

  const hasOpenDebts = entries.some(
    e =>
      (e.kind === 'split' && !e.settled && (e.amountOwed ?? 0) > 0) ||
      (e.kind === 'settlement' && (e.unappliedAmount ?? 0) > 0)
  );

  const addEntry = (mode: 'paid' | 'received') => {
    setAddMode(mode);
    setAddVisible(true);
  };

  const describe = (item: LedgerEntry): { icon: IconName; status: string; open: boolean } => {
    if (item.kind === 'split') {
      return item.settled
        ? { icon: 'check', status: 'Settled', open: false }
        : { icon: 'arrow-up-right', status: `${formatMoney(item.amountOwed ?? item.amount)} still owed`, open: true };
    }
    return item.unappliedAmount && item.unappliedAmount > 0
      ? { icon: 'arrow-down-left', status: `You owe ${formatMoney(item.unappliedAmount)} back`, open: true }
      : { icon: 'arrow-down-left', status: '', open: false };
  };

  return (
    <ScrollScreen>
      <TopBar
        onBack={() => navigation.goBack()}
        right={
          balance !== 0 || hasOpenDebts ? <Pill label="Clear all" kind="soft" small onPress={handleClearAllDebts} /> : undefined
        }
      />

      <ToneCard tone={balance > 0 ? 'violet' : balance < 0 ? 'plum' : 'teal'}>
        <View style={styles.who}>
          <Avatar name={contactName} size={46} />
          <View style={styles.flex}>
            <Text style={styles.name} numberOfLines={2} accessibilityRole="header">{contactName}</Text>
            <Text style={styles.standing}>{balance > 0 ? 'owes you' : balance < 0 ? 'is owed by you' : 'All settled up'}</Text>
          </View>
        </View>
        {balance !== 0 ? <DotNumber value={formatMoney(balance)} color={ON_TONE.text} maxWidth={width - 72} /> : null}
        {balance < 0 ? <Pill style={styles.settle} label="Settle up" icon="handshake" kind="onTone" onPress={handleSettleUp} /> : null}
        <View style={[styles.record, balance < 0 && styles.recordTight]}>
          <Pill style={styles.recordButton} label="I paid them" kind={balance < 0 ? 'onToneSoft' : 'onTone'} onPress={() => addEntry('paid')} />
          <Pill
            style={styles.recordButton}
            label="They paid me"
            kind={balance < 0 ? 'onToneSoft' : 'onTone'}
            onPress={() => addEntry('received')}
          />
        </View>
      </ToneCard>

      <GlassCard>
        <CardHead
          icon="receipt-text"
          title="Between you"
          note={entries.length === 0 ? `Nothing with ${contactName} yet.` : 'Tap one to change or remove it.'}
        />
        {entries.map((item, i) => {
          const { icon, status, open } = describe(item);
          const received = item.kind === 'settlement';
          return (
            <TouchableOpacity
              key={`${item.kind}_${item.id}`}
              style={[styles.row, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}
              onPress={() => setEditingEntry(item)}
              activeOpacity={0.7}
              accessibilityRole="button"
              accessibilityLabel={`${getEntryTitle(item)}, ${formatMoney(item.amount)}, ${formatDayTime(item.date)}. ${status}`}
            >
              <View style={[styles.icon, { backgroundColor: colors.field }]}>
                <Icon name={icon} color={received ? colors.success : colors.text} size={18} />
              </View>
              <View style={styles.flex}>
                <Text style={[styles.title, { color: colors.text }]} numberOfLines={2}>{getEntryTitle(item)}</Text>
                <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
                  {[formatDayTime(item.date), item.location].filter(Boolean).join(' · ')}
                </Text>
                {status ? (
                  <Text style={[styles.status, { color: open ? (received ? colors.danger : colors.warning) : colors.textSecondary }]}>
                    {status}
                  </Text>
                ) : null}
              </View>
              <Text style={[styles.amount, { color: received ? colors.success : colors.text }]}>
                {received ? '+' : '−'}
                {formatMoney(item.amount)}
              </Text>
            </TouchableOpacity>
          );
        })}
      </GlassCard>

      <EditDebtModal
        visible={!!editingEntry}
        entry={editingEntry}
        contactName={contactName}
        onClose={() => setEditingEntry(null)}
        onSaved={() => {
          setEditingEntry(null);
          loadHistory();
        }}
        onViewTransaction={(txnId) => {
          setTimeout(() => {
            openOriginalMessage(txnId);
          }, 150);
        }}
      />

      <TransactionDetailModal transaction={selected} onClose={() => setSelected(null)} />

      <AddExpenseModal
        visible={addVisible}
        contactId={contactId}
        contactName={contactName}
        initialMode={addMode}
        onClose={() => setAddVisible(false)}
        onSaved={() => {
          setAddVisible(false);
          loadHistory();
        }}
      />
    </ScrollScreen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  who: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 18 },
  name: { color: ON_TONE.text, fontSize: 21, lineHeight: 26, fontWeight: '600', letterSpacing: -0.4 },
  standing: { color: ON_TONE.soft, fontSize: 15, marginTop: 1 },
  settle: { marginTop: 18 },
  record: { flexDirection: 'row', gap: 8, marginTop: 18 },
  recordTight: { marginTop: 8 },
  recordButton: { flex: 1, paddingHorizontal: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, minHeight: 64 },
  icon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15.5, lineHeight: 20, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 2 },
  status: { fontSize: 13, fontWeight: '600', marginTop: 2 },
  amount: { fontSize: 15.5, fontWeight: '700' },
});

export default FriendDetailScreen;
