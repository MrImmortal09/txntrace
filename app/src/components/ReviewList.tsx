import React, { useState } from 'react';
import { Alert, FlatList, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import TransactionDetailModal, { TransactionRow } from './TransactionDetailModal';
import SwipeableRow from './SwipeableRow';
import SplitModal from './SplitModal';
import BankIcon from './BankIcon';
import SmsAccessBanner from './SmsAccessBanner';
import { confirmSalary } from './confirmSalary';
import ContactPickerModal, { PickedContact } from './ContactPickerModal';
import { CardHead, DotNumber, Fact, Headline, Icon, Pill, Tag, Text, Tile, ToneCard, useTabBarSpace } from './ui';
import { useTheme } from '../theme/ThemeProvider';
import { ON_TONE } from '../theme/colors';
import { autoMatchCreditTransaction, matchCreditToContact, markTransactionAsMine } from '../services/settlements';
import { useReviewQueue } from '../services/reviewQueue';
import { openLocationInGoogleMaps } from '../utils/maps';
import { alertAwaitingRate, isAwaitingRate } from '../services/exchangeRates';
import { formatDay, formatDayTime, formatMoney, formatSigned, formatWhole, parseStoredDate } from '../utils/format';

type Transaction = TransactionRow;

/** The review queue as rows: swipe or tap to sort each one. */
const ReviewList = () => {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const bottomSpace = useTabBarSpace();
  const { txns, refresh, remove } = useReviewQueue();
  const [selected, setSelected] = useState<Transaction | null>(null);
  const [splitting, setSplitting] = useState<Transaction | null>(null);
  const [friendMatchingTxn, setFriendMatchingTxn] = useState<Transaction | null>(null);

  const confirmMine = async (txn: Transaction) => {
    remove(txn.id);
    try {
      await markTransactionAsMine(txn.id);
    } catch (error) {
      console.error('Failed to confirm transaction as mine:', error);
      refresh();
    }
  };

  const markSalary = (txn: Transaction) => confirmSalary(txn, ids => ids.forEach(remove));

  const handleMarkForFriend = async (txn: Transaction) => {
    if (isAwaitingRate(txn)) return alertAwaitingRate();
    try {
      const result = await autoMatchCreditTransaction(txn);
      if (result.matched) {
        remove(txn.id);
        Alert.alert('Auto-Matched', `Matched to ${result.contactName}`);
        return;
      }
    } catch (err) {
      console.error('Auto match check failed:', err);
    }
    setFriendMatchingTxn(txn);
  };

  const handlePickFriendForCredit = async (contact: PickedContact) => {
    if (!friendMatchingTxn) return;
    const target = friendMatchingTxn;
    setFriendMatchingTxn(null);
    remove(target.id);
    try {
      await matchCreditToContact(target.id, target.merchant_raw, contact.id, contact.name, target.amount);
    } catch (err) {
      console.error('Failed to match credit to friend:', err);
      refresh();
    }
  };

  const debits = txns.filter(t => t.type === 'debit');
  const credits = txns.filter(t => t.type === 'credit');
  const debitTotal = debits.reduce((s, t) => s + t.amount, 0);
  const creditTotal = credits.reduce((s, t) => s + t.amount, 0);
  const oldest = txns.length ? parseStoredDate(txns[txns.length - 1].date) : null;
  const biggest = debits.reduce((most, t) => Math.max(most, t.amount), 0);

  const facts: Fact[] = [];
  if (oldest && txns.length > 1) facts.push({ parts: ['Oldest is from ', formatDay(oldest).replace(/^(Today|Yesterday)$/, day => day.toLowerCase()), ''] });

  const header = (
    <>
      <Headline
        title={`${txns.length} ${txns.length === 1 ? 'payment' : 'payments'} to sort.`}
        remark="Swipe right if it’s yours."
        facts={facts}
      />

      <SmsAccessBanner />

      <ToneCard tone="violet">
        <CardHead
          icon="inbox"
          title="Waiting on you"
          onTone
          right={<Tag kind="white" label={`${debits.length} going out`} />}
        />
        <DotNumber value={formatWhole(debitTotal)} color={ON_TONE.text} maxWidth={width - 72} />
        <View style={styles.tiles}>
          <Tile label="Biggest" value={formatWhole(biggest)} />
          <Tile label={`Coming in (${credits.length})`} value={formatWhole(creditTotal)} />
        </View>
      </ToneCard>
    </>
  );

  const renderItem = ({ item }: { item: Transaction }) => (
    <SwipeableRow onSwipeRight={() => confirmMine(item)}>
      <View style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.edge }]}>
        <TouchableOpacity
          style={styles.rowTop}
          onPress={() => setSelected(item)}
          activeOpacity={0.8}
          accessibilityRole="button"
          accessibilityLabel={`${item.merchant_raw || 'Unknown'}, ${formatSigned(item.amount, item.type)}, ${formatDayTime(item.date)}`}
          accessibilityHint="Opens the details"
          // The swipe, for a screen reader.
          accessibilityActions={[{ name: 'markMine', label: 'Mark as mine' }]}
          onAccessibilityAction={e => e.nativeEvent.actionName === 'markMine' && confirmMine(item)}
        >
          <View style={[styles.bank, { backgroundColor: colors.logoTile }]}>
            <BankIcon bank={item.bank} size={24} />
          </View>
          <View style={styles.rowMiddle}>
            <Text style={[styles.merchant, { color: colors.text }]} numberOfLines={1}>{item.merchant_raw || 'Unknown'}</Text>
            <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>
              {formatDayTime(item.date)}
              {item.category ? ` · ${item.category}` : ''}
            </Text>
          </View>
          <Text style={[styles.amount, { color: item.type === 'credit' ? colors.success : colors.text }]}>
            {formatSigned(item.amount, item.type)}
          </Text>
        </TouchableOpacity>
        <View style={styles.rowActions}>
          {item.location ? (
            <TouchableOpacity
              style={styles.location}
              onPress={() => openLocationInGoogleMaps(item.location, item.latitude, item.longitude)}
              hitSlop={{ top: 8, bottom: 8, left: 6, right: 6 }}
              accessibilityRole="link"
              accessibilityLabel={`${item.location}. Opens Maps.`}
            >
              <Icon name="map-pin" color={colors.link} size={14} />
              <Text style={[styles.locationText, { color: colors.link }]} numberOfLines={1}>{item.location}</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.location} />
          )}
          <Pill label="Mine" icon="check" kind="soft" small onPress={() => confirmMine(item)} />
          {item.type === 'credit' ? (
            <>
              {item.card_id ? null : <Pill label="Salary" kind="soft" small onPress={() => markSalary(item)} />}
              <Pill label="Friend" icon="users" small onPress={() => handleMarkForFriend(item)} />
            </>
          ) : (
            <Pill
              label="Split"
              icon="users"
              small
              onPress={() => (isAwaitingRate(item) ? alertAwaitingRate() : setSplitting(item))}
            />
          )}
        </View>
      </View>
    </SwipeableRow>
  );

  return (
    <>
      <FlatList
        data={txns}
        keyExtractor={item => item.id}
        contentContainerStyle={[styles.list, { paddingBottom: bottomSpace }]}
        ListHeaderComponent={header}
        renderItem={renderItem}
      />

      <TransactionDetailModal
        transaction={selected}
        onClose={() => setSelected(null)}
        onSorted={ids => {
          setSelected(null);
          ids.forEach(remove);
        }}
      />

      {splitting && (
        <SplitModal
          visible={!!splitting}
          transactionId={splitting.id}
          amount={splitting.amount}
          onClose={() => setSplitting(null)}
          onSaved={() => {
            remove(splitting.id);
            setSplitting(null);
          }}
        />
      )}
      <ContactPickerModal
        visible={!!friendMatchingTxn}
        title={friendMatchingTxn ? `Who sent ${formatMoney(friendMatchingTxn.amount)}?` : ''}
        onCancel={() => setFriendMatchingTxn(null)}
        onSelect={handlePickFriendForCredit}
      />
    </>
  );
};

const styles = StyleSheet.create({
  list: { paddingHorizontal: 14, paddingTop: 12 },
  tiles: { flexDirection: 'row', gap: 7, marginTop: 16 },
  row: { borderRadius: 22, borderWidth: 1, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 12 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bank: { width: 46, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  rowMiddle: { flex: 1, minWidth: 0 },
  merchant: { fontSize: 16, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 2 },
  amount: { fontSize: 16, fontWeight: '700' },
  rowActions: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10 },
  location: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 5 },
  locationText: { flexShrink: 1, fontSize: 13, fontWeight: '600' },
});

export default ReviewList;
