import React from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { ON_TONE } from '../../theme/colors';
import { BANKS } from '../../constants/banks';
import { categoryLook } from '../../constants/categories';
import BankIcon from '../BankIcon';
import { IconCards, IconFriends, IconHome, IconReview, IconSettings } from '../TabIcons';
import { Avatar, Donut, DotNumber, Icon, IconTile, Meter, Tag, Text, Tile, ToneCard } from '../ui';

/**
 * Look-alike snippets of real screens for the tutorial slides, filled with
 * sample numbers. Display only; the interactive ones are in GestureDemos.
 */

/** Room for dots inside a card on a slide: slide padding 24, card padding 20, each side. */
const useCardRoom = () => useWindowDimensions().width - 88;

export const WelcomeVisual = () => {
  const { colors, isDark } = useTheme();
  const room = useCardRoom();
  return (
    <View style={styles.full}>
      <ToneCard tone="blue" style={styles.tone}>
        <Text style={styles.toneSoft}>Spent this month</Text>
        <View style={styles.dots}>
          <DotNumber value="₹18,420" color={ON_TONE.text} maxWidth={room} />
        </View>
        <Text style={styles.toneSoft}>worked out from your bank’s own messages</Text>
      </ToneCard>
      <View style={styles.bankRow} accessible accessibilityLabel={BANKS.map(bank => bank.name).join(', ')}>
        {BANKS.map(bank => (
          <View key={bank.id} style={[styles.bankChip, { backgroundColor: isDark ? colors.logoTile : colors.surface, borderColor: colors.border }]}>
            <BankIcon bank={bank.name} size={16} />
          </View>
        ))}
      </View>
      <Text style={[styles.smallNote, { color: colors.textSecondary }]}>Works with SMS from these banks</Text>
    </View>
  );
};

const SAMPLE_CATEGORIES = [
  { name: 'Food', value: 7400 },
  { name: 'Shopping', value: 5200 },
  { name: 'Transport', value: 3100 },
  { name: 'Bills', value: 2720 },
];
const SAMPLE_TOTAL = SAMPLE_CATEGORIES.reduce((sum, c) => sum + c.value, 0);

export const HomeVisual = () => {
  const { colors } = useTheme();
  return (
    <View style={[styles.panel, styles.homeRow, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Donut
        size={132}
        slices={SAMPLE_CATEGORIES.map(c => ({ key: c.name, value: c.value, color: categoryLook(c.name).color }))}
      >
        <Text style={[styles.donutValue, { color: colors.text }]} maxFontSizeMultiplier={1.1}>40%</Text>
        <Text style={[styles.meta, { color: colors.textSecondary }]} maxFontSizeMultiplier={1.1}>on food</Text>
      </Donut>
      <View style={styles.homeList}>
        {SAMPLE_CATEGORIES.map(c => {
          const look = categoryLook(c.name);
          return (
            <View key={c.name} style={styles.homeCategory}>
              <IconTile icon={look.icon} color={look.color} size={26} />
              <View style={styles.flex}>
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{c.name}</Text>
                <Meter value={c.value / SAMPLE_TOTAL} color={look.color} />
              </View>
            </View>
          );
        })}
      </View>
    </View>
  );
};

export const FriendsVisual = () => {
  const { colors } = useTheme();
  const friends = [
    { name: 'Rahul Sharma', amount: '₹450', note: 'Owes you', color: colors.success },
    { name: 'Priya Nair', amount: '₹120', note: 'You owe', color: colors.danger },
    { name: 'Aman Gupta', amount: '', note: 'Settled up', color: colors.textSecondary },
  ];
  return (
    <View style={[styles.panel, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      {friends.map((f, i) => (
        <View key={f.name} style={[styles.person, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}>
          <Avatar name={f.name} size={40} />
          <View style={styles.flex}>
            <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{f.name}</Text>
            <Text style={[styles.meta, { color: f.color }]}>{f.note}</Text>
          </View>
          <Text style={[styles.amount, { color: colors.text }]}>{f.amount}</Text>
        </View>
      ))}
    </View>
  );
};

export const CardsVisual = () => {
  const room = useCardRoom();
  return (
    <ToneCard tone="blue" style={[styles.full, styles.tone]}>
      <View style={styles.cardHead}>
        <Text style={styles.cardName} numberOfLines={1}>Cashback card ••4321</Text>
        <Tag kind="peach" icon="calendar-clock" label="Due in 3 days" />
      </View>
      <View style={styles.dots}>
        <DotNumber value="₹12,480" color={ON_TONE.text} maxWidth={room} />
      </View>
      <View style={styles.tiles}>
        <Tile label="Not billed yet" value="₹3,150" />
        <Tile label="Rewards so far" value="≈ ₹312" />
      </View>
    </ToneCard>
  );
};

export const TabRecapVisual = () => {
  const { colors } = useTheme();
  const tabs = [
    { TabIcon: IconHome, name: 'Home', role: 'Where it went' },
    { TabIcon: IconReview, name: 'Review', role: 'Sort new ones' },
    { TabIcon: IconCards, name: 'Cards', role: 'Dues, rewards' },
    { TabIcon: IconFriends, name: 'Friends', role: 'Who owes whom' },
  ];
  return (
    <View style={styles.full}>
      <View style={[styles.tabBar, { backgroundColor: colors.tabBarBg, borderColor: colors.border }]}>
        {tabs.map(({ TabIcon, name, role }) => (
          <View key={name} style={styles.tabItem}>
            <TabIcon color={colors.tabBarActive} size={22} />
            <Text style={[styles.tabName, { color: colors.text }]} maxFontSizeMultiplier={1.2}>{name}</Text>
            <Text style={[styles.tabRole, { color: colors.textSecondary }]} numberOfLines={2} maxFontSizeMultiplier={1.2}>
              {role}
            </Text>
          </View>
        ))}
      </View>
      <View style={styles.gearRow}>
        <View style={[styles.gear, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <IconSettings color={colors.text} size={18} />
        </View>
        <Icon name="chevron-right" color={colors.textSecondary} size={16} />
        <Text style={[styles.gearText, { color: colors.textSecondary }]}>Settings, at the top of Home</Text>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  full: { width: '100%' },
  flex: { flex: 1, minWidth: 0 },
  tone: { marginBottom: 0 },
  toneSoft: { color: ON_TONE.soft, fontSize: 14.5 },
  dots: { marginVertical: 14 },
  bankRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 16 },
  bankChip: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 8, paddingVertical: 7 },
  smallNote: { fontSize: 13, lineHeight: 18, textAlign: 'center', marginTop: 10 },

  panel: { width: '100%', borderRadius: 26, borderWidth: 1, padding: 16 },
  name: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 1 },
  amount: { fontSize: 15.5, fontWeight: '700' },

  homeRow: { flexDirection: 'row', alignItems: 'center', gap: 18 },
  donutValue: { fontSize: 22, fontWeight: '700', letterSpacing: -0.5 },
  homeList: { flex: 1, minWidth: 0, gap: 11 },
  homeCategory: { flexDirection: 'row', alignItems: 'center', gap: 9 },

  person: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 9 },

  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardName: { flex: 1, color: ON_TONE.text, fontSize: 15.5, fontWeight: '600' },
  tiles: { flexDirection: 'row', gap: 7 },

  tabBar: { flexDirection: 'row', width: '100%', borderRadius: 28, borderWidth: 1, paddingVertical: 14, paddingHorizontal: 6 },
  tabItem: { flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  tabName: { fontSize: 13.5, fontWeight: '700', marginTop: 6 },
  tabRole: { fontSize: 12, lineHeight: 16, textAlign: 'center', marginTop: 2 },
  gearRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, marginTop: 14 },
  gear: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  gearText: { fontSize: 14 },
});
