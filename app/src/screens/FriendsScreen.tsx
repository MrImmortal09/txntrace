import React, { useCallback, useState } from 'react';
import { Alert, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { db } from '../db/schema';
import {
  autoMatchCreditTransaction,
  matchCreditToContact,
  markTransactionAsMine,
} from '../services/settlements';
import ContactPickerModal, { PickedContact } from '../components/ContactPickerModal';
import AddExpenseModal from '../components/AddExpenseModal';
import {
  Avatar,
  CardHead,
  DotNumber,
  GlassCard,
  Headline,
  Icon,
  Meter,
  Pill,
  RoundButton,
  ScrollScreen,
  Text,
  Tile,
  ToneCard,
} from '../components/ui';
import { useTheme } from '../theme/ThemeProvider';
import { ON_TONE } from '../theme/colors';
import { formatDayTime, formatMoney, formatWhole } from '../utils/format';

interface PendingMatch {
  id: string;
  merchant_raw: string;
  amount: number;
  date: string;
}

interface FriendBalance {
  contact_id: string;
  contact_name: string;
  net_balance: number;
  owed_by_friend: number;
  owed_to_friend: number;
}

const FriendsScreen = () => {
  const navigation = useNavigation<any>();
  const { width } = useWindowDimensions();
  const { colors } = useTheme();
  const [pending, setPending] = useState<PendingMatch[]>([]);
  const [friends, setFriends] = useState<FriendBalance[]>([]);
  const [matchingTxn, setMatchingTxn] = useState<PendingMatch | null>(null);
  const [addingExpense, setAddingExpense] = useState(false);
  const [expenseContact, setExpenseContact] = useState<PickedContact | null>(null);

  const loadData = useCallback(async () => {
    try {
      const pendingRes = await db.execute(
        `SELECT id, merchant_raw, amount, date FROM transactions
         WHERE needs_contact_match = 1 ORDER BY date DESC`
      );
      const pendingRows: any = pendingRes.rows;
      setPending(pendingRows?._array || pendingRows || []);

      const friendsRes = await db.execute(`
        SELECT contact_id, MAX(contact_name) as contact_name,
          COALESCE((SELECT SUM(amount_owed) FROM splits s2 WHERE s2.contact_id = c.contact_id AND s2.settled = 0), 0) as owed_by_friend,
          COALESCE((SELECT SUM(unapplied_amount) FROM settlements st WHERE st.contact_id = c.contact_id), 0) as owed_to_friend,
          (COALESCE((SELECT SUM(amount_owed) FROM splits s2 WHERE s2.contact_id = c.contact_id AND s2.settled = 0), 0) -
           COALESCE((SELECT SUM(unapplied_amount) FROM settlements st WHERE st.contact_id = c.contact_id), 0)) as net_balance
        FROM (
          SELECT contact_id, contact_name FROM splits
          UNION
          SELECT contact_id, contact_name FROM settlements
          UNION
          SELECT contact_id, contact_name FROM contact_aliases
        ) c
        GROUP BY contact_id
        ORDER BY ABS(net_balance) DESC, net_balance DESC, contact_name ASC
      `);
      const friendRows: any = friendsRes.rows;
      setFriends(friendRows?._array || friendRows || []);
    } catch (error) {
      console.error('Failed to load friends data:', error);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const handleMarkAsMine = async (item: PendingMatch) => {
    try {
      await markTransactionAsMine(item.id);
      loadData();
    } catch (error) {
      console.error('Failed to mark as mine:', error);
    }
  };

  const handleMatch = async (item: PendingMatch) => {
    try {
      const autoResult = await autoMatchCreditTransaction(item);
      if (autoResult.matched) {
        Alert.alert('Auto-Matched', `Matched to ${autoResult.contactName}`);
        loadData();
        return;
      }
    } catch (error) {
      console.error('Auto match failed, opening picker:', error);
    }
    setMatchingTxn(item);
  };

  const handlePick = async (contact: PickedContact) => {
    if (!matchingTxn) return;
    try {
      await matchCreditToContact(
        matchingTxn.id,
        matchingTxn.merchant_raw,
        contact.id,
        contact.name,
        matchingTxn.amount
      );
    } catch (error) {
      console.error('Failed to match credit to contact:', error);
    }
    setMatchingTxn(null);
    loadData();
  };

  // The list only has people with some history (a split, settlement or alias),
  // so this is how to start a ledger with someone new.
  const handlePickForExpense = (contact: PickedContact) => {
    setAddingExpense(false);
    setExpenseContact(contact);
  };

  const owing = friends.filter(f => f.net_balance > 0);
  const owed = friends.filter(f => f.net_balance < 0);
  const owedToYou = owing.reduce((sum, f) => sum + f.net_balance, 0);
  const youOwe = owed.reduce((sum, f) => sum - f.net_balance, 0);
  const largest = friends.reduce((most, f) => Math.max(most, Math.abs(f.net_balance)), 0);
  const firstName = (name: string) => (name || 'Friend').split(' ')[0];

  const title =
    friends.length === 0
      ? 'No shared bills yet.'
      : owing.length > 1
        ? `${owing.length} friends owe you.`
        : owing.length === 1
          ? `${firstName(owing[0].contact_name)} owes you.`
          : owed.length > 0
            ? `You owe ${owed.length === 1 ? firstName(owed[0].contact_name) : `${owed.length} friends`}.`
            : 'All settled up.';
  const remark =
    friends.length === 0
      ? 'Split one to start.'
      : owing.length > 1
        ? `${firstName(owing[0].contact_name)} owes the most.`
        : owing.length === 1 && owed.length > 0
          ? 'You owe a little too.'
          : owing.length + owed.length === 0
            ? 'Nobody owes anybody.'
            : undefined;

  return (
    <ScrollScreen>
      <Headline
        eyebrow="Friends"
        title={title}
        remark={remark}
        action={
          <RoundButton icon="plus" solid onPress={() => setAddingExpense(true)} accessibilityLabel="Add an expense with a friend" />
        }
      />

      {friends.length > 0 ? (
        <ToneCard tone="violet">
          <CardHead icon="hand-coins" title={youOwe > owedToYou ? 'You owe, on balance' : 'Owed to you, on balance'} onTone />
          <DotNumber value={formatWhole(owedToYou - youOwe)} color={ON_TONE.text} maxWidth={width - 72} />
          <View style={styles.tiles}>
            <Tile label="They owe" value={formatWhole(owedToYou)} />
            <Tile label="You owe" value={formatWhole(youOwe)} />
          </View>
        </ToneCard>
      ) : null}

      {pending.length > 0 ? (
        <GlassCard>
          <CardHead
            icon="link"
            title={pending.length === 1 ? 'Who sent this?' : 'Who sent these?'}
            note="Match a name once and later payments from it match by themselves."
          />
          {pending.map((item, i) => (
            <View key={item.id} style={[styles.pending, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}>
              <View style={styles.line}>
                <View style={styles.flex}>
                  <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{item.merchant_raw || 'Unknown payer'}</Text>
                  <Text style={[styles.meta, { color: colors.textSecondary }]}>{formatDayTime(item.date)}</Text>
                </View>
                <Text style={[styles.amount, { color: colors.success }]}>+{formatMoney(item.amount)}</Text>
              </View>
              <View style={styles.pendingActions}>
                <Pill style={styles.flex} label="Mine" kind="soft" small onPress={() => handleMarkAsMine(item)} />
                <Pill style={styles.flex} label="Pick a friend" icon="users" small onPress={() => handleMatch(item)} />
              </View>
            </View>
          ))}
        </GlassCard>
      ) : null}

      {friends.length === 0 ? (
        <GlassCard>
          <CardHead icon="users" title="Who owes whom" />
          <Text style={[styles.empty, { color: colors.textSecondary }]}>
            Split a payment in Review and your friend’s share is tracked here until they pay you back.
          </Text>
          <Pill label="Add an expense" icon="plus" onPress={() => setAddingExpense(true)} />
        </GlassCard>
      ) : (
        <GlassCard style={styles.people}>
          {friends.map((item, i) => {
            const settled = item.net_balance === 0;
            const owes = item.net_balance > 0;
            return (
              <TouchableOpacity
                key={item.contact_id}
                style={[styles.person, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}
                onPress={() =>
                  navigation.navigate('FriendDetail', { contactId: item.contact_id, contactName: item.contact_name })
                }
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${item.contact_name}, ${
                  settled ? 'settled up' : `${owes ? 'owes you' : 'you owe'} ${formatMoney(item.net_balance)}`
                }`}
              >
                <Avatar name={item.contact_name || 'Friend'} />
                <View style={styles.flex}>
                  <View style={styles.line}>
                    <Text style={[styles.name, styles.flex, { color: colors.text }]} numberOfLines={1}>{item.contact_name}</Text>
                    {settled ? null : (
                      <Text style={[styles.amount, { color: colors.text }]}>{formatMoney(item.net_balance)}</Text>
                    )}
                  </View>
                  <Text style={[styles.meta, { color: settled ? colors.textSecondary : owes ? colors.success : colors.danger }]}>
                    {settled ? 'Settled up' : owes ? 'Owes you' : 'You owe'}
                  </Text>
                  {settled ? null : (
                    <View style={styles.meter}>
                      <Meter value={Math.abs(item.net_balance) / largest} color={owes ? colors.success : colors.danger} />
                    </View>
                  )}
                </View>
                <Icon name="chevron-right" color={colors.textSecondary} size={18} />
              </TouchableOpacity>
            );
          })}
        </GlassCard>
      )}

      <ContactPickerModal
        visible={!!matchingTxn}
        title={matchingTxn ? `Who is “${matchingTxn.merchant_raw}”?` : ''}
        onCancel={() => setMatchingTxn(null)}
        onSelect={handlePick}
      />

      <ContactPickerModal
        visible={addingExpense}
        title="Who is this expense with?"
        onCancel={() => setAddingExpense(false)}
        onSelect={handlePickForExpense}
      />

      <AddExpenseModal
        visible={!!expenseContact}
        contactId={expenseContact?.id ?? null}
        contactName={expenseContact?.name ?? null}
        onClose={() => setExpenseContact(null)}
        onSaved={() => {
          setExpenseContact(null);
          loadData();
        }}
      />
    </ScrollScreen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  tiles: { flexDirection: 'row', gap: 7, marginTop: 16 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  pending: { paddingVertical: 12 },
  pendingActions: { flexDirection: 'row', gap: 8, marginTop: 10 },
  people: { paddingVertical: 8 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, minHeight: 68 },
  name: { fontSize: 16, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 1 },
  amount: { fontSize: 16, fontWeight: '700' },
  meter: { marginTop: 7 },
  empty: { fontSize: 15, lineHeight: 22, marginBottom: 16 },
});

export default FriendsScreen;
