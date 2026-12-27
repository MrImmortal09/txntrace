import React, { useCallback, useState } from 'react';
import { Alert, Clipboard, FlatList, Platform, StyleSheet, ToastAndroid, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { db } from '../db/schema';
import { isNotATransaction } from '../parsers/sms/kinds';
import { checkNewMessages } from '../services/smsIngest';
import { useTheme } from '../theme/ThemeProvider';
import { GlassCard, Headline, Pill, Screen, Segmented, Tag, Text, TopBar, useTabBarSpace } from '../components/ui';
import { formatDayTime, formatMoney } from '../utils/format';

interface SmsLogEntry {
  id: string;
  sender: string;
  body: string;
  received_at: string;
  source: string;
  status: 'parsed' | 'unparsed';
  bank: string | null;
  amount: number | null;
  /** What the amount was read in; null on rows logged before this was recorded. */
  currency?: string | null;
  type: string | null;
  merchant: string | null;
  reference: string | null;
}

// "USD 12.5" for a foreign amount, so it isn't read as rupees.
const amountText = (item: SmsLogEntry) =>
  `${item.type === 'credit' ? '+' : '−'}${item.currency && item.currency !== 'INR' ? `${item.currency} ${item.amount}` : formatMoney(item.amount || 0)}`;

const SOURCE_LABEL: Record<string, string> = {
  shortcut: 'From Shortcuts',
  filter: 'From the filter',
  manual: 'Pasted by you',
};

const copy = (text: string, what: string) => {
  Clipboard.setString(text);
  if (Platform.OS === 'android') ToastAndroid.show(`${what} copied`, ToastAndroid.SHORT);
  else Alert.alert('Copied', `${what} copied to clipboard`);
};

const LogsScreen = () => {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const bottomSpace = useTabBarSpace();
  const [logs, setLogs] = useState<SmsLogEntry[]>([]);
  const [show, setShow] = useState<'all' | 'unparsed'>('all');

  const loadLogs = useCallback(async () => {
    try {
      const res = await db.execute('SELECT * FROM sms_log ORDER BY received_at DESC LIMIT 300');
      const rows: any = res.rows;
      setLogs(rows?._array || rows || []);
    } catch (error) {
      console.error('Failed to load SMS logs:', error);
    }
  }, []);

  // iOS has no way to wake the app when the Shortcuts automation fires — the
  // shared inbox only gets drained when something calls checkNewMessages(),
  // which otherwise only happens at launch or on a background→active
  // transition. Draining on focus means opening this tab is enough, even if
  // the app was already open when the SMS arrived.
  useFocusEffect(
    useCallback(() => {
      checkNewMessages().then(loadLogs);
    }, [loadLogs])
  );

  const clearLogs = () => {
    Alert.alert('Clear the message log?', 'Saved transactions stay as they are.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          try {
            await db.execute('DELETE FROM sms_log');
            setLogs([]);
          } catch (error) {
            console.error('Failed to clear SMS logs:', error);
          }
        },
      },
    ]);
  };

  // Left out on purpose, so not something that went wrong.
  const skipped = (l: SmsLogEntry) => isNotATransaction(l.body);
  const unread = logs.filter(l => l.status !== 'parsed' && !skipped(l));
  const listed = show === 'unparsed' && unread.length > 0 ? unread : logs;

  const renderItem = ({ item }: { item: SmsLogEntry }) => {
    const left = skipped(item);
    const read = item.status === 'parsed' && !left;
    return (
      <GlassCard style={styles.card}>
        <View style={styles.head}>
          <View style={styles.flex}>
            <Text style={[styles.sender, { color: colors.text }]} numberOfLines={1}>{item.sender || 'No sender'}</Text>
            <Text style={[styles.meta, { color: colors.textSecondary }]}>
              {[formatDayTime(item.received_at), SOURCE_LABEL[item.source]].filter(Boolean).join(' · ')}
            </Text>
          </View>
          <Tag kind={left ? 'soft' : read ? 'lime' : 'peach'} label={left ? 'Left out' : read ? 'Read' : 'Not read'} />
        </View>

        <TouchableOpacity
          activeOpacity={0.8}
          onPress={() => copy(item.body, 'Message')}
          accessibilityRole="button"
          accessibilityHint="Copies the message"
        >
          <Text style={[styles.body, { color: colors.text }]}>{item.body}</Text>
        </TouchableOpacity>

        {read ? (
          <View style={[styles.parsed, { backgroundColor: colors.field }]}>
            <Text style={[styles.parsedText, styles.flex, { color: colors.text }]} numberOfLines={2}>
              {[item.bank, item.merchant].filter(Boolean).join(' · ')}
            </Text>
            <Text style={[styles.parsedText, { color: item.type === 'credit' ? colors.success : colors.text }]}>
              {amountText(item)}
            </Text>
          </View>
        ) : null}

        {item.reference ? (
          // Two log rows sharing this value are the same real transaction reported
          // twice in different wording — they collapse to one row in Transactions.
          <TouchableOpacity activeOpacity={0.8} onPress={() => copy(item.reference!, 'Reference')} accessibilityRole="button">
            <Text style={[styles.reference, { color: colors.textSecondary }]}>Ref {item.reference}</Text>
          </TouchableOpacity>
        ) : null}
      </GlassCard>
    );
  };

  return (
    <Screen>
      <FlatList
        data={listed}
        keyExtractor={item => item.id}
        renderItem={renderItem}
        contentContainerStyle={[styles.list, { paddingBottom: bottomSpace }]}
        ListHeaderComponent={
          <>
            <TopBar
              onBack={() => navigation.goBack()}
              right={logs.length > 0 ? <Pill label="Clear" kind="danger" small onPress={clearLogs} /> : undefined}
            />
            <Headline
              title="Message log."
              remark={
                logs.length === 0
                  ? 'Nothing received yet.'
                  : unread.length === 0
                    ? 'Nothing went wrong.'
                    : `${unread.length} couldn’t be read.`
              }
              facts={
                logs.length === 0
                  ? [{ parts: ['Every bank message that reaches the app is listed here, read or not.'] }]
                  : [{ parts: ['', `${logs.length}`, ' messages. Tap one to copy it.'] }]
              }
            />
            {unread.length > 0 ? (
              <Segmented
                style={styles.filter}
                options={[
                  { value: 'all', label: 'All' },
                  { value: 'unparsed', label: `Not read (${unread.length})` },
                ]}
                value={show}
                onChange={setShow}
              />
            ) : null}
          </>
        }
      />
    </Screen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  list: { paddingHorizontal: 14, paddingTop: 12 },
  filter: { marginBottom: 14 },
  card: { padding: 16, borderRadius: 22, marginBottom: 10 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  sender: { fontSize: 15.5, fontWeight: '700' },
  meta: { fontSize: 13, marginTop: 1 },
  body: { fontSize: 14, lineHeight: 20 },
  parsed: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10, marginTop: 12 },
  parsedText: { fontSize: 14, fontWeight: '600' },
  reference: { fontSize: 13, marginTop: 9 },
});

export default LogsScreen;
