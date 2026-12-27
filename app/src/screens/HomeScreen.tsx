import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, RefreshControl, useWindowDimensions } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { db } from '../db/schema';
import { useTheme } from '../theme/ThemeProvider';
import { ON_TONE } from '../theme/colors';
import { categoryLook, formatCategoryName } from '../constants/categories';
import TransactionDetailModal, { TransactionRow } from '../components/TransactionDetailModal';
import TransactionItem from '../components/TransactionItem';
import SmsAccessBanner from '../components/SmsAccessBanner';
import {
  Bar,
  Bars,
  CardHead,
  Chip,
  Donut,
  DotNumber,
  Fact,
  Field,
  GlassCard,
  Headline,
  Icon,
  IconTile,
  Meter,
  Pill,
  Ring,
  RoundButton,
  ScrollScreen,
  Segmented,
  SheetPage,
  Tag,
  Text,
  Tile,
  ToneCard,
  Water,
} from '../components/ui';
import { useReviewQueue } from '../services/reviewQueue';
import { CreditCard, getCardOverview, loadCreditCards } from '../services/creditCards';
import { daysUntil } from '../services/rewards/engine';
import {
  compareWithPrevious,
  daysElapsed,
  spendOverTime,
  spendsIn,
  sumOf,
  totalsByCategory,
} from '../services/spendInsights';
import { formatDay, formatMoney, formatWhole, parseStoredDate } from '../utils/format';

export type DatePreset = 'this_month' | 'last_month' | 'last_30_days' | 'this_year' | 'all_time' | 'custom';
export type SortOption = 'category' | 'date' | 'amount';

interface DateRange {
  startDate: Date;
  endDate: Date;
  label: string;
}

interface FriendBalance {
  contact_id: string;
  contact_name: string;
  net: number;
}

interface CardDue {
  card: CreditCard;
  toPay: number;
  dueDate: Date;
}

const PRESETS: { value: DatePreset; label: string }[] = [
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'last_30_days', label: 'Last 30 days' },
  { value: 'this_year', label: 'This year' },
  { value: 'all_time', label: 'All time' },
];

const SORTS: { value: SortOption; label: string; accessibilityLabel: string }[] = [
  { value: 'category', label: 'Category', accessibilityLabel: 'Sort by Category' },
  { value: 'date', label: 'Newest', accessibilityLabel: 'Sort by Date' },
  { value: 'amount', label: 'Biggest', accessibilityLabel: 'Sort by Amount' },
];

// A year of spends is too many rows to draw at once.
const PAGE = 40;

const rowsOf = (res: any): any[] => res?.rows?._array || res?.rows || [];

const formatShortDate = (d: Date): string => {
  return `${d.toLocaleDateString([], { day: '2-digit', month: 'short', year: 'numeric' })}`;
};

const toYyyyMmDd = (d: Date): string => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const buildMonthRange = (year: number, month: number): DateRange => {
  const start = new Date(year, month, 1, 0, 0, 0, 0);
  const end = new Date(year, month + 1, 0, 23, 59, 59, 999);
  const label = start.toLocaleString([], { month: 'long', year: 'numeric' });
  return { startDate: start, endDate: end, label };
};

const categoryNameOf = (spend: { category: string | null }) => formatCategoryName(spend.category);

const HomeScreen = () => {
  const { colors } = useTheme();
  const navigation = useNavigation<any>();
  const { width } = useWindowDimensions();
  const { txns: waiting, loads, refresh } = useReviewQueue();

  // Dashboard state
  const [friends, setFriends] = useState<FriendBalance[]>([]);
  const [dues, setDues] = useState<CardDue[]>([]);
  const [hasCards, setHasCards] = useState(false);
  const [allMineSpends, setAllMineSpends] = useState<TransactionRow[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedTxn, setSelectedTxn] = useState<TransactionRow | null>(null);

  // Sorting state (default 'category' as requested)
  const [sortBy, setSortBy] = useState<SortOption>('category');
  // Tapping a category narrows the list below to it.
  const [pickedCategory, setPickedCategory] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);

  // Date navigation & adjustment state
  const now = useMemo(() => new Date(), []);
  const [navYear, setNavYear] = useState<number>(now.getFullYear());
  const [navMonth, setNavMonth] = useState<number>(now.getMonth());
  const [activePreset, setActivePreset] = useState<DatePreset>('this_month');

  // Custom date state
  const [customStartInput, setCustomStartInput] = useState(toYyyyMmDd(new Date(now.getFullYear(), now.getMonth(), 1)));
  const [customEndInput, setCustomEndInput] = useState(toYyyyMmDd(now));
  const [customRange, setCustomRange] = useState<{ start: Date; end: Date } | null>(null);

  // Date adjustment modal visibility
  const [dateModalVisible, setDateModalVisible] = useState(false);
  const [datesWrong, setDatesWrong] = useState(false);

  // Compute current effective DateRange
  const effectiveDateRange = useMemo<DateRange>(() => {
    const curYear = new Date().getFullYear();
    const curMonth = new Date().getMonth();

    if (activePreset === 'custom' && customRange) {
      return {
        startDate: customRange.start,
        endDate: customRange.end,
        label: `${formatShortDate(customRange.start)} - ${formatShortDate(customRange.end)}`,
      };
    }

    if (activePreset === 'last_month') {
      const start = new Date(curYear, curMonth - 1, 1, 0, 0, 0, 0);
      const end = new Date(curYear, curMonth, 0, 23, 59, 59, 999);
      return {
        startDate: start,
        endDate: end,
        label: start.toLocaleString([], { month: 'long', year: 'numeric' }),
      };
    }

    if (activePreset === 'last_30_days') {
      const today = new Date();
      const end = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 23, 59, 59, 999);
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29);
      return {
        startDate: start,
        endDate: end,
        label: 'Last 30 days',
      };
    }

    if (activePreset === 'this_year') {
      const start = new Date(curYear, 0, 1, 0, 0, 0, 0);
      const end = new Date(curYear, 11, 31, 23, 59, 59, 999);
      return {
        startDate: start,
        endDate: end,
        label: `${curYear}`,
      };
    }

    if (activePreset === 'all_time') {
      return {
        startDate: new Date(1970, 0, 1),
        endDate: new Date(2099, 11, 31),
        label: 'All time',
      };
    }

    // Default 'this_month' or Month Navigation
    return buildMonthRange(navYear, navMonth);
  }, [activePreset, navYear, navMonth, customRange]);

  const isCurrentMonth = useMemo(() => {
    const today = new Date();
    return (
      activePreset === 'this_month' &&
      navYear === today.getFullYear() &&
      navMonth === today.getMonth()
    );
  }, [activePreset, navYear, navMonth]);

  // Each card on the dashboard loads on its own, so one failing leaves the rest.
  const loadDashboardData = useCallback(async () => {
    const part = async (name: string, load: () => Promise<void>) => {
      try {
        await load();
      } catch (error) {
        console.error(`Failed to load dashboard ${name}`, error);
      }
    };
    await Promise.all([
      // All spends marked as mine (debits, reviewed = 1, not split with friends).
      // Paying a card bill isn't one: what the card bought is already here.
      part('spends', async () => {
        const res = await db.execute(`
        SELECT * FROM transactions 
        WHERE type = 'debit' 
          AND reviewed = 1 
          AND COALESCE(kind, '') NOT IN ('card_payment', 'ignored')
          AND id NOT IN (SELECT transaction_id FROM splits)
        ORDER BY date DESC
      `);
        setAllMineSpends(rowsOf(res));
      }),
      // Net of what they owe and what you owe them, as on the Friends tab.
      part('friends', async () => {
        const res = await db.execute(`
        SELECT contact_id, MAX(contact_name) as contact_name, SUM(amount) as net FROM (
          SELECT contact_id, contact_name, amount_owed as amount FROM splits WHERE settled = 0
          UNION ALL
          SELECT contact_id, contact_name, -unapplied_amount as amount FROM settlements WHERE unapplied_amount > 0
        ) GROUP BY contact_id
      `);
        setFriends(rowsOf(res).filter((f: FriendBalance) => Math.abs(f.net) >= 0.01));
      }),
      part('card dues', async () => {
        const cards = await loadCreditCards();
        const overviews = await Promise.all(cards.map(getCardOverview));
        setHasCards(cards.length > 0);
        setDues(
          cards
            .flatMap((card, i) => {
              const overview = overviews[i];
              return overview && overview.toPay > 0 ? [{ card, toPay: overview.toPay, dueDate: overview.dueDate }] : [];
            })
            .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())
        );
      }),
    ]);
  }, []);

  // `loads` goes up when the review queue is re-read, which is also when new
  // bank messages have been picked up.
  useFocusEffect(
    useCallback(() => {
      loadDashboardData();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loadDashboardData, loads])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    await loadDashboardData();
    setRefreshing(false);
  }, [refresh, loadDashboardData]);

  const periodSpends = useMemo(() => spendsIn(allMineSpends, effectiveDateRange), [allMineSpends, effectiveDateRange]);
  const total = useMemo(() => sumOf(periodSpends), [periodSpends]);
  const categories = useMemo(() => totalsByCategory(periodSpends), [periodSpends]);
  const comparison = useMemo(
    () => (activePreset === 'all_time' ? null : compareWithPrevious(allMineSpends, effectiveDateRange)),
    [allMineSpends, effectiveDateRange, activePreset]
  );
  const overTime = useMemo(() => spendOverTime(periodSpends, effectiveDateRange), [periodSpends, effectiveDateRange]);

  // A category picked last month may not exist in this one.
  const category = categories.some(c => c.category === pickedCategory) ? pickedCategory : null;
  useEffect(() => setShown(PAGE), [effectiveDateRange, sortBy, category]);

  const listed = useMemo(() => {
    const byDate = (a: TransactionRow, b: TransactionRow) =>
      (parseStoredDate(b.date)?.getTime() || 0) - (parseStoredDate(a.date)?.getTime() || 0);
    const items = category ? periodSpends.filter(s => categoryNameOf(s) === category) : [...periodSpends];
    if (sortBy === 'date') return items.sort(byDate);
    if (sortBy === 'amount') return items.sort((a, b) => (b.amount || 0) - (a.amount || 0));
    const order = new Map(categories.map((c, i) => [c.category, i]));
    return items.sort((a, b) => order.get(categoryNameOf(a))! - order.get(categoryNameOf(b))! || byDate(a, b));
  }, [periodSpends, category, categories, sortBy]);

  // Month navigation handlers
  const handlePrevMonth = () => {
    setActivePreset('this_month');
    setNavMonth(prev => {
      if (prev === 0) {
        setNavYear(y => y - 1);
        return 11;
      }
      return prev - 1;
    });
  };

  const handleNextMonth = () => {
    setActivePreset('this_month');
    setNavMonth(prev => {
      if (prev === 11) {
        setNavYear(y => y + 1);
        return 0;
      }
      return prev + 1;
    });
  };

  const handleResetCurrentMonth = () => {
    const today = new Date();
    setNavYear(today.getFullYear());
    setNavMonth(today.getMonth());
    setActivePreset('this_month');
  };

  const applyPreset = (preset: DatePreset) => {
    setActivePreset(preset);
    if (preset === 'this_month') {
      const today = new Date();
      setNavYear(today.getFullYear());
      setNavMonth(today.getMonth());
    }
    setDateModalVisible(false);
  };

  const openDates = () => {
    setDatesWrong(false);
    setDateModalVisible(true);
  };

  const applyCustomDates = () => {
    const start = parseStoredDate(`${customStartInput.trim()}T00:00:00`);
    const end = parseStoredDate(`${customEndInput.trim()}T23:59:59.999`);
    if (!start || !end || start > end) {
      setDatesWrong(true);
      return;
    }
    setCustomRange({ start, end });
    setActivePreset('custom');
    setDateModalVisible(false);
  };

  // Still has days to come after today.
  const running = daysElapsed(effectiveDateRange) < daysElapsed(effectiveDateRange, effectiveDateRange.endDate);
  const includesToday = effectiveDateRange.startDate <= new Date() && effectiveDateRange.endDate >= new Date();
  const elapsed = activePreset === 'all_time' && periodSpends.length
    ? daysElapsed({ startDate: parseStoredDate(periodSpends[periodSpends.length - 1].date) || now, endDate: now })
    : daysElapsed(effectiveDateRange);
  const perDay = elapsed > 0 ? total / elapsed : 0;
  const biggest = periodSpends.reduce<TransactionRow | null>((best, s) => (!best || s.amount > best.amount ? s : best), null);
  const today = sumOf(periodSpends.filter(s => parseStoredDate(s.date)?.toDateString() === new Date().toDateString()));
  const owedToYou = friends.reduce((sum, f) => sum + Math.max(0, f.net), 0);
  const youOwe = friends.reduce((sum, f) => sum + Math.max(0, -f.net), 0);
  const totalDue = dues.reduce((sum, d) => sum + d.toPay, 0);
  const top = categories[0];

  const period =
    activePreset === 'this_year'
      ? 'this year'
      : activePreset === 'all_time'
        ? 'in all'
        : activePreset === 'last_30_days'
          ? 'in 30 days'
          : activePreset === 'custom'
            ? 'in these dates'
            : `in ${effectiveDateRange.startDate.toLocaleString([], { month: 'long' })}`;

  const difference = comparison ? total - comparison.byNow : 0;
  // Within a couple of percent reads as the same.
  const level = !!comparison && Math.abs(difference) <= comparison.byNow * 0.02;
  const spendCount = `${periodSpends.length} ${periodSpends.length === 1 ? 'spend' : 'spends'}`;

  // The total is in the card below, so the headline says how it's going.
  const title =
    total <= 0
      ? `Nothing spent ${period}.`
      : !comparison
        ? `${spendCount} ${period}.`
        : level
          ? `Level with ${comparison.label}${running ? ' so far' : ''}.`
          : running
            ? `${difference > 0 ? 'Over' : 'Under'} ${comparison.label} so far.`
            : `${difference > 0 ? 'More' : 'Less'} than ${comparison.label}.`;
  const remark = !top
    ? waiting.length > 0
      ? 'Some are waiting in Review.'
      : 'New ones show up here.'
    : top.share >= 0.5
      ? `Most of it on ${top.category.toLowerCase()}.`
      : `${top.category} takes the most.`;
  const facts: Fact[] =
    comparison && total > 0
      ? [
          {
            parts: [
              '',
              formatWhole(difference),
              ` ${difference > 0 ? 'more' : 'less'} than ${running ? 'this time in ' : comparison.dated ? 'in ' : ''}${comparison.label}`,
            ],
          },
        ]
      : [];

  const bars: Bar[] = overTime.buckets.map(b => ({
    key: b.key,
    value: b.value,
    future: b.future,
    tick:
      overTime.size === 'day'
        ? String(b.start.getDate())
        : b.start.toLocaleDateString('en-IN', overTime.size === 'week' ? { day: 'numeric', month: 'short' } : { month: 'short' }),
    title:
      overTime.size === 'month'
        ? b.start.toLocaleDateString('en-IN', { month: 'short', year: '2-digit' })
        : overTime.size === 'week'
          ? `Week of ${b.start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}`
          : b.start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }),
  }));
  const peak = overTime.buckets.reduce((best, b) => (b.value > best ? b.value : best), 0);
  const quiet = overTime.buckets.filter(b => !b.future && b.value === 0).length;
  const unit = overTime.size;

  const picked = category ? categories.find(c => c.category === category) : null;
  const visible = listed.slice(0, shown);

  const openCard = (card: CreditCard) =>
    navigation.navigate('Cards', { screen: 'CardDetail', params: { cardId: card.id, title: card.name }, initial: false });

  return (
    <>
      <ScrollScreen
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.text} />}
      >
        <Headline
          eyebrow={new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' })}
          badge={
            waiting.length > 0 ? (
              <TouchableOpacity
                style={[styles.status, { backgroundColor: colors.glassStrong }]}
                onPress={() => navigation.navigate('Review')}
                activeOpacity={0.8}
                hitSlop={{ top: 8, bottom: 8 }}
                accessibilityRole="button"
              >
                <Text style={[styles.statusText, { color: colors.text }]} maxFontSizeMultiplier={1.3}>
                  {waiting.length} to review
                </Text>
                <Icon name="arrow-right" color={colors.text} size={15} />
              </TouchableOpacity>
            ) : undefined
          }
          action={<RoundButton icon="settings" onPress={() => navigation.navigate('Settings')} accessibilityLabel="Settings" />}
          title={title}
          remark={remark}
          facts={facts}
        />

        <SmsAccessBanner />

        <View style={[styles.period, { backgroundColor: colors.glassStrong, borderColor: colors.edge }]}>
          <RoundButton icon="chevron-left" onPress={handlePrevMonth} accessibilityLabel="Previous month" size={44} />
          <TouchableOpacity
            style={styles.periodCenter}
            onPress={openDates}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel={`${effectiveDateRange.label}. Adjust dates`}
          >
            <Icon name="calendar" color={colors.text} size={17} />
            <Text style={[styles.periodText, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {effectiveDateRange.label}
            </Text>
            <Icon name="chevron-down" color={colors.textSecondary} size={16} />
          </TouchableOpacity>
          <RoundButton icon="chevron-right" onPress={handleNextMonth} accessibilityLabel="Next month" size={44} />
        </View>
        {!isCurrentMonth && (
          <View style={styles.reset}>
            <Pill label="Back to this month" icon="rotate-ccw" kind="soft" small onPress={handleResetCurrentMonth} />
          </View>
        )}

        <ToneCard tone="blue" underlay={comparison ? <Water level={total / comparison.total} /> : null}>
          <CardHead
            icon="gauge"
            title="My spends"
            onTone
            right={comparison && total > 0 ? <Tag kind="white" label={spendCount} /> : undefined}
          />
          <View style={styles.heroRow}>
            <View style={styles.flex}>
              <DotNumber value={formatWhole(total)} color={ON_TONE.text} maxWidth={width - (comparison ? 204 : 72)} />
              <Text style={styles.heroNote}>
                {comparison ? `against ${formatWhole(comparison.total)} ${comparison.dated ? 'in ' : ''}${comparison.label}` : effectiveDateRange.label}
              </Text>
            </View>
            {comparison ? (
              <Ring
                value={total / comparison.total}
                label={`${Math.round((total / comparison.total) * 100)}%`}
                caption={comparison.dated ? `of ${comparison.short}` : 'of that'}
              />
            ) : null}
          </View>
          <View style={styles.tiles}>
            <Tile label="A day" value={formatWhole(perDay)} />
            <Tile label="Biggest" value={biggest ? formatWhole(biggest.amount) : '₹0'} />
            {includesToday ? <Tile label="Today" value={formatWhole(today)} /> : null}
          </View>
        </ToneCard>

        <GlassCard>
          <CardHead
            icon="calendar-clock"
            title="Coming up"
            note={
              dues.length > 0
                ? `${formatMoney(totalDue)} to pay on ${dues.length} ${dues.length === 1 ? 'card' : 'cards'}`
                : hasCards
                  ? 'No card bills waiting to be paid.'
                  : 'Add a credit card to see what’s due, and when.'
            }
          />
          {dues.map(({ card, toPay, dueDate }, i) => {
            const days = daysUntil(dueDate);
            const next = i === 0;
            return (
              <TouchableOpacity
                key={card.id}
                style={[styles.due, next && [styles.dueNext, { backgroundColor: colors.glassStrong }]]}
                onPress={() => openCard(card)}
                activeOpacity={0.7}
                accessibilityRole="button"
                accessibilityLabel={`${card.name}, ${formatMoney(toPay)}, due ${formatDay(dueDate)}`}
              >
                <View style={styles.dueWhen}>
                  {next || days < 0 ? (
                    <View style={[styles.dueChip, { backgroundColor: days < 0 ? colors.danger : colors.primary }]}>
                      <Text style={[styles.dueChipText, { color: colors.onPrimary }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                        {days < 0 ? 'Overdue' : days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `${days} days`}
                      </Text>
                    </View>
                  ) : (
                    <Text style={[styles.dueDate, { color: colors.textSecondary }]}>{formatDay(dueDate)}</Text>
                  )}
                </View>
                <View style={styles.flex}>
                  <Text style={[styles.rowTitle, { color: colors.text }]} numberOfLines={2}>{card.name}</Text>
                  {next || days < 0 ? (
                    <Text style={[styles.rowMeta, { color: colors.textSecondary }]}>{formatDay(dueDate)}</Text>
                  ) : null}
                </View>
                <Text style={[styles.rowAmount, { color: colors.text }]}>{formatMoney(toPay)}</Text>
                <Icon name="chevron-right" color={colors.textSecondary} size={18} />
              </TouchableOpacity>
            );
          })}
          {dues.length === 0 ? (
            <Pill
              label={hasCards ? 'See your cards' : 'Add a card'}
              icon="credit-card"
              kind="soft"
              onPress={() => navigation.navigate('Cards')}
            />
          ) : null}
        </GlassCard>

        <GlassCard>
          <CardHead
            icon="chart-pie"
            title="Where it goes"
            right={category ? <Pill label="Show all" kind="soft" small icon="x" onPress={() => setPickedCategory(null)} /> : undefined}
          />
          {categories.length > 0 ? (
            <>
              <View style={styles.donut}>
                <Donut
                  slices={categories.map(c => ({ key: c.category, value: c.total, color: categoryLook(c.category).color }))}
                  selected={category}
                >
                  <Text style={[styles.donutTotal, { color: colors.text }]} maxFontSizeMultiplier={1.1}>
                    {Math.round((picked || top).share * 100)}%
                  </Text>
                  <Text style={[styles.donutNote, { color: colors.textSecondary }]} maxFontSizeMultiplier={1.1}>
                    on {(picked || top).category.toLowerCase()}
                  </Text>
                </Donut>
              </View>
              {categories.map(c => {
                const look = categoryLook(c.category);
                return (
                  <TouchableOpacity
                    key={c.category}
                    style={[styles.category, category === c.category && { backgroundColor: colors.glassStrong }]}
                    onPress={() => setPickedCategory(category === c.category ? null : c.category)}
                    activeOpacity={0.7}
                    accessibilityRole="button"
                    accessibilityState={{ selected: category === c.category }}
                    accessibilityLabel={`${c.category}, ${formatMoney(c.total)}, ${Math.round(c.share * 100)} percent, ${c.count} ${c.count === 1 ? 'spend' : 'spends'}`}
                  >
                    <IconTile icon={look.icon} color={look.color} size={34} />
                    <View style={styles.flex}>
                      <View style={styles.categoryLine}>
                        <Text style={[styles.rowTitle, styles.flex, { color: colors.text }]} numberOfLines={1}>{c.category}</Text>
                        <Text style={[styles.rowAmount, { color: colors.text }]}>
                          {formatWhole(c.total)}
                          <Text style={[styles.share, { color: colors.textSecondary }]}>  {Math.round(c.share * 100)}%</Text>
                        </Text>
                      </View>
                      <Meter value={c.share} color={look.color} />
                    </View>
                  </TouchableOpacity>
                );
              })}
            </>
          ) : (
            <Text style={[styles.empty, { color: colors.textSecondary }]}>No spends recorded for this period.</Text>
          )}
        </GlassCard>

        {bars.length > 0 ? (
          <ToneCard tone="plum">
            <CardHead
              title={unit === 'day' ? 'Day by day' : unit === 'week' ? 'Week by week' : 'Month by month'}
              onTone
              right={quiet > 0 ? <Tag kind="lime" label={`${quiet} ${unit}${quiet === 1 ? '' : 's'} at ₹0`} /> : undefined}
            />
            <View style={styles.peakRow}>
              <DotNumber value={formatWhole(peak)} color={ON_TONE.text} pitch={5} maxWidth={width * 0.5} />
              <Text style={styles.peakNote}>on your biggest {unit}</Text>
            </View>
            <Bars
              bars={bars}
              formatValue={formatWhole}
              accessibilityLabel={`Spending by ${unit}. The most was ${formatWhole(peak)}.`}
            />
          </ToneCard>
        ) : null}

        <ToneCard tone="violet">
          <CardHead
            icon="users"
            title="Owed to you"
            onTone
            right={youOwe > 0 ? <Tag kind="peach" label={`You owe ${formatWhole(youOwe)}`} /> : undefined}
          />
          <View style={styles.friendsRow}>
            <DotNumber value={formatWhole(owedToYou)} color={ON_TONE.text} pitch={5.6} maxWidth={width * 0.45} />
            <Pill label="Friends" trailing="arrow-right" kind="onTone" small onPress={() => navigation.navigate('Friends')} />
          </View>
          {friends.length > 0 ? (
            <View style={styles.tiles}>
              {[...friends]
                .sort((a, b) => Math.abs(b.net) - Math.abs(a.net))
                .slice(0, 3)
                .map(f => (
                  <TouchableOpacity
                    key={f.contact_id}
                    style={styles.friend}
                    onPress={() =>
                      navigation.navigate('Friends', {
                        screen: 'FriendDetail',
                        params: { contactId: f.contact_id, contactName: f.contact_name },
                        initial: false,
                      })
                    }
                    activeOpacity={0.8}
                    accessibilityRole="button"
                    accessibilityLabel={`${f.contact_name} ${f.net > 0 ? 'owes you' : 'is owed'} ${formatMoney(f.net)}`}
                  >
                    <Text style={styles.friendName} numberOfLines={1}>{(f.contact_name || 'Friend').split(' ')[0]}</Text>
                    <Text style={styles.friendAmount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                      {formatWhole(f.net)}
                    </Text>
                    <Text style={styles.friendNote}>{f.net > 0 ? 'owes you' : 'you owe'}</Text>
                  </TouchableOpacity>
                ))}
            </View>
          ) : (
            <Text style={styles.toneNote}>Split a spend and your friend’s share shows up here.</Text>
          )}
        </ToneCard>

        <GlassCard>
          <CardHead
            icon="receipt-text"
            title={category ? `${category} spends` : 'All my spends'}
            right={listed.length > 0 ? <Tag label={`${listed.length}`} /> : undefined}
          />
          <Segmented options={SORTS} value={sortBy} onChange={setSortBy} style={styles.sort} />
          {listed.length === 0 ? (
            <Text style={[styles.empty, { color: colors.textSecondary }]}>
              Spends you mark as yours in Review appear here.
            </Text>
          ) : null}
          {visible.map((item, i) => {
            const name = categoryNameOf(item);
            const heading = sortBy === 'category' && !category && (i === 0 || categoryNameOf(visible[i - 1]) !== name);
            const group = heading ? categories.find(c => c.category === name) : null;
            return (
              <React.Fragment key={item.id}>
                {group ? (
                  <View style={[styles.groupHead, { borderBottomColor: colors.border }]}>
                    <Text style={[styles.groupTitle, { color: colors.textSecondary }]}>{name}</Text>
                    <Text style={[styles.groupTitle, { color: colors.text }]}>{formatWhole(group.total)}</Text>
                  </View>
                ) : null}
                <TransactionItem
                  item={item}
                  onPress={() => setSelectedTxn(item)}
                  hideCategory={sortBy === 'category' || !!category}
                  divided={i > 0 && !heading}
                />
              </React.Fragment>
            );
          })}
          {listed.length > shown ? (
            <Pill
              label={`Show more (${listed.length - shown} left)`}
              kind="soft"
              onPress={() => setShown(n => n + PAGE)}
              style={styles.more}
            />
          ) : null}
        </GlassCard>
      </ScrollScreen>

      <SheetPage visible={dateModalVisible} title="Which dates?" onClose={() => setDateModalVisible(false)}>
        <ScrollView contentContainerStyle={styles.sheet} keyboardShouldPersistTaps="handled">
          <View style={styles.presets}>
            {PRESETS.map(p => (
              <Chip key={p.value} label={p.label} selected={activePreset === p.value} onPress={() => applyPreset(p.value)} />
            ))}
          </View>

          <Text style={[styles.sheetLabel, { color: colors.textSecondary }]}>Or pick your own</Text>
          <View style={styles.customRow}>
            <Field
              label="From"
              containerStyle={styles.flex}
              value={customStartInput}
              onChangeText={setCustomStartInput}
              placeholder="YYYY-MM-DD"
              accessibilityLabel="From date, year month day"
              maxLength={10}
            />
            <Field
              label="To"
              containerStyle={styles.flex}
              value={customEndInput}
              onChangeText={setCustomEndInput}
              placeholder="YYYY-MM-DD"
              accessibilityLabel="To date, year month day"
              maxLength={10}
            />
          </View>
          {datesWrong ? (
            <Text style={[styles.datesWrong, { color: colors.danger }]} accessibilityLiveRegion="polite">
              Write dates like {toYyyyMmDd(now)}, with the earlier one first.
            </Text>
          ) : null}
          <Pill label="Show these dates" trailing="arrow-right" onPress={applyCustomDates} />
        </ScrollView>
      </SheetPage>

      {/* Transaction Detail Modal - Shows full info on click */}
      <TransactionDetailModal
        transaction={selectedTxn}
        onClose={() => setSelectedTxn(null)}
        onSorted={() => {
          setSelectedTxn(null);
          loadDashboardData();
        }}
        onEdited={updated => {
          setSelectedTxn(updated);
          // Only category and note change, so patch the one row in place;
          // the chart and grouping recompute from it.
          setAllMineSpends(prev => prev.map(t => (t.id === updated.id ? updated : t)));
        }}
      />
    </>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 7, borderRadius: 99, paddingHorizontal: 12, paddingVertical: 5 },
  statusText: { fontSize: 14, fontWeight: '600' },

  period: { flexDirection: 'row', alignItems: 'center', borderRadius: 99, borderWidth: 1, padding: 4, marginBottom: 14 },
  periodCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 44 },
  periodText: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  reset: { alignItems: 'center', marginTop: -4, marginBottom: 14 },

  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 116 },
  heroNote: { color: ON_TONE.text, fontSize: 14.5, lineHeight: 20, marginTop: 8 },
  tiles: { flexDirection: 'row', gap: 7, marginTop: 16 },

  due: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, paddingVertical: 8 },
  dueNext: { marginHorizontal: -10, paddingHorizontal: 10, minHeight: 66, borderRadius: 18 },
  dueWhen: { width: 86, alignItems: 'flex-start' },
  dueChip: { borderRadius: 99, paddingHorizontal: 10, paddingVertical: 5 },
  dueChipText: { fontSize: 13, fontWeight: '600' },
  dueDate: { fontSize: 14 },
  rowTitle: { fontSize: 15.5, fontWeight: '600' },
  rowMeta: { fontSize: 13, marginTop: 2 },
  rowAmount: { fontSize: 15.5, fontWeight: '700' },

  donut: { alignItems: 'center', marginTop: 4, marginBottom: 16 },
  donutTotal: { fontSize: 28, fontWeight: '700', letterSpacing: -0.8 },
  donutNote: { fontSize: 14, marginTop: 2 },
  category: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: -8, padding: 8, borderRadius: 16 },
  categoryLine: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  share: { fontSize: 13.5, fontWeight: '500' },
  empty: { fontSize: 14.5, lineHeight: 21 },

  peakRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 12 },
  peakNote: { flex: 1, color: ON_TONE.soft, fontSize: 14.5, lineHeight: 19 },

  friendsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  friend: {
    flex: 1,
    minWidth: 0,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ON_TONE.tileEdge,
    backgroundColor: ON_TONE.tile,
    padding: 12,
  },
  friendName: { color: ON_TONE.soft, fontSize: 13.5 },
  friendAmount: { color: ON_TONE.text, fontSize: 17, fontWeight: '700', marginTop: 3 },
  friendNote: { color: ON_TONE.soft, fontSize: 12.5, marginTop: 1 },
  toneNote: { color: ON_TONE.soft, fontSize: 14.5, lineHeight: 20, marginTop: 10 },

  sort: { marginBottom: 6 },
  groupHead: { flexDirection: 'row', justifyContent: 'space-between', borderBottomWidth: 1, paddingTop: 16, paddingBottom: 7 },
  groupTitle: { fontSize: 13.5, fontWeight: '600' },
  more: { marginTop: 10 },

  sheet: { paddingHorizontal: 18, paddingBottom: 40 },
  presets: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sheetLabel: { fontSize: 15, fontWeight: '600', marginTop: 26, marginBottom: 12 },
  customRow: { flexDirection: 'row', gap: 10 },
  datesWrong: { fontSize: 14, lineHeight: 20, marginBottom: 14 },
});

export default HomeScreen;
