import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Animated, PanResponder, ScrollView, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { Contact } from 'react-native-contacts';
import { db } from '../db/schema';
import {
  createSplit,
  autoMatchCreditTransaction,
  matchCreditToContact,
  loadSplitRecency,
} from '../services/settlements';
import { contactName, sortByRecentSplit, useDeviceContacts } from '../services/deviceContacts';
import { Category, loadCategories } from '../services/transactionEdits';
import {
  CardRewardContext,
  loadCardRewardContext,
  rewardInfoFor,
  setTransactionRewardTier,
} from '../services/creditCards';
import { formatShortRate, formatUnits } from '../services/rewards/engine';
import { useReviewQueue } from '../services/reviewQueue';
import { alertAwaitingRate, isAwaitingRate } from '../services/exchangeRates';
import { openLocationInGoogleMaps } from '../utils/maps';
import { formatDayTime, formatMoney } from '../utils/format';
import { categoryLook } from '../constants/categories';
import { ON_TONE } from '../theme/colors';
import { useTheme } from '../theme/ThemeProvider';
import { confirmSalary } from './confirmSalary';
import ContactList, { SplitShare } from './ContactList';
import TransactionDetailModal, { TransactionRow } from './TransactionDetailModal';
import { Chip, DotNumber, FieldLabel, GlassCard, Icon, Input, Pill, SheetPage, Tag, Text, ToneCard, useTabBarSpace } from './ui';

const SWIPE_THRESHOLD = 100;

type Transaction = TransactionRow;

/** The review queue one card at a time, with a category, note and reward tier for each. */
const ReviewCards = () => {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const bottomSpace = useTabBarSpace();
  const { txns, loads, remove } = useReviewQueue();
  const [categories, setCategories] = useState<Category[]>([]);
  const [detailTxn, setDetailTxn] = useState<Transaction | null>(null);

  // Held by id, so messages arriving above it don't shift the card you're
  // on. When that card leaves the queue, the one behind it takes its place.
  const [currentId, setCurrentId] = useState<string | null>(null);
  const placeRef = useRef(0);
  const found = txns.findIndex(t => t.id === currentId);
  const currentIndex = found >= 0 ? found : txns.length ? placeRef.current % txns.length : 0;
  const currentTxn: Transaction | undefined = txns[currentIndex];
  useEffect(() => {
    placeRef.current = currentIndex;
    setCurrentId(currentTxn?.id ?? null);
  }, [currentIndex, currentTxn?.id]);

  // Form state for current card
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [note, setNote] = useState('');

  // Split state
  const [splitModalVisible, setSplitModalVisible] = useState(false);
  const contactSource = useDeviceContacts(splitModalVisible);
  const [contactRecency, setContactRecency] = useState<Record<string, string>>({});
  const [selectedContacts, setSelectedContacts] = useState<SplitShare[]>([]);

  // The current transaction's card and that card's history, for reward math.
  // Held per card rather than per transaction, so browsing between spends on
  // one card neither reloads it nor makes the reward row blink out and back.
  // Bumping cardCtxVersion reloads it (queue refresh, detail sheet closed).
  const [cardCtx, setCardCtx] = useState<CardRewardContext | null>(null);
  const [cardCtxVersion, setCardCtxVersion] = useState(0);
  // Only set by tapping a chip — null means "leave the tier as it is".
  const [selectedTierId, setSelectedTierId] = useState<string | null>(null);
  // Scrolling is only a fallback for screens too short to fit everything.
  const [viewportHeight, setViewportHeight] = useState(0);
  const [contentHeight, setContentHeight] = useState(0);

  const pan = useRef(new Animated.ValueXY()).current;
  const isAnimatingRef = useRef(false);

  // The form belongs to whichever card is showing — browsing to another card
  // (or the queue reloading underneath) starts it from what that one has saved.
  useEffect(() => {
    setSelectedCategoryId(currentTxn?.category ?? null);
    setNote(currentTxn?.note ?? '');
    setSelectedContacts([]);
    setSelectedTierId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTxn?.id]);

  const currentTxnId = currentTxn?.id ?? null;
  const currentCardId = currentTxn?.card_id ?? null;
  useEffect(() => {
    if (!currentCardId) return;
    let cancelled = false;
    loadCardRewardContext(currentCardId)
      .then(ctx => {
        if (!cancelled) setCardCtx(ctx);
      })
      .catch(e => console.error('Failed to load card for review:', e));
    return () => {
      cancelled = true;
    };
  }, [currentCardId, cardCtxVersion]);

  const linkedCard = cardCtx && cardCtx.card.id === currentCardId ? cardCtx.card : null;

  // Tier chips for a credit-card spend. The tier in effect (picked earlier
  // from the detail sheet, else the auto one) starts selected; the auto tier
  // (merchant keyword, else card default) leads the row.
  const reward = useMemo(() => {
    if (!linkedCard || !cardCtx || !currentTxnId) return null;
    const info = rewardInfoFor(linkedCard, cardCtx.txns, currentTxnId);
    // Empty when the engine skips the spend (zero amount, unreadable date) —
    // a row of "₹0.00" chips would wrongly say it earns nothing.
    if (!info || info.byTier.size === 0) return null;
    const autoTier = info.program.tiers.find(t => t.id === info.autoTierId)!;
    return { ...info, tiers: [autoTier, ...info.program.tiers.filter(t => t.id !== info.autoTierId)] };
  }, [linkedCard, cardCtx, currentTxnId]);

  const activeTierId = selectedTierId ?? reward?.tier.id ?? null;
  const activeReward = activeTierId ? reward?.byTier.get(activeTierId) : undefined;

  useEffect(() => {
    loadCategories()
      .then(setCategories)
      .catch(e => console.error('Failed to load categories:', e));
  }, []);

  // The queue is re-read on focus, which is also when card edits made on
  // another tab, and spends that just arrived, should count toward rewards.
  useEffect(() => {
    setCardCtxVersion(v => v + 1);
  }, [loads]);

  // Reviewed cards leave the queue, so the card behind slides into the same
  // place (wrapping to the start if it was the last one).
  const removeFromQueue = useCallback(
    (id: string) => {
      remove(id);
      pan.setValue({ x: 0, y: 0 });
    },
    [remove, pan]
  );

  const handleReview = async (txn: Transaction) => {
    try {
      await db.execute(
        'UPDATE transactions SET category = ?, note = ?, reviewed = 1, needs_contact_match = 0, updated_at = ? WHERE id = ?',
        [selectedCategoryId, note, new Date().toISOString(), txn.id]
      );

      // Save splits if any
      for (const split of selectedContacts) {
        await createSplit(txn.id, split.id, split.name, split.amountOwed);
      }
    } catch (error) {
      console.error('Failed to update transaction', error);
    }

    // Written only when a chip was tapped, so an untouched spend keeps what it
    // had — including a tier picked in the detail sheet after the chips were
    // drawn. The auto chip stores NULL so the spend keeps following the
    // card's keywords/default if those are edited later. Kept apart from the
    // block above: a failure here mustn't cost the splits.
    const tierId = selectedTierId;
    if (tierId && reward && txn.id === currentTxnId) {
      const stored = tierId === reward.autoTierId ? null : tierId;
      try {
        await setTransactionRewardTier(txn.id, stored);
        // Later spends on this card are valued against this one's caps.
        setCardCtx(prev =>
          prev && { ...prev, txns: prev.txns.map(t => (t.id === txn.id ? { ...t, reward_tier: stored } : t)) }
        );
      } catch (error) {
        console.error('Failed to save reward tier', error);
      }
    }
  };

  // Replaces react-native-deck-swiper: that library sizes its card/gesture
  // layer off Dimensions.get('window') at module load, ignoring the actual
  // (smaller) space its parent gets once the category/note form below it
  // takes its share — the oversized invisible layer swallowed taps meant for
  // that form. A single plain-PanResponder card, same pattern as
  // SwipeableRow, doesn't have that problem since it's sized by normal flow.
  const reviewAndNext = () => {
    const txn = txns[currentIndex];
    if (!txn || isAnimatingRef.current) return;
    isAnimatingRef.current = true;
    Animated.timing(pan, {
      toValue: { x: 500, y: 0 },
      duration: 200,
      useNativeDriver: false,
    }).start(() => {
      handleReview(txn);
      removeFromQueue(txn.id);
      isAnimatingRef.current = false;
    });
  };

  const springBack = () => {
    Animated.spring(pan, { toValue: { x: 0, y: 0 }, useNativeDriver: false }).start();
  };

  // Swiping only browses the queue (left = next, right = previous) — nothing
  // is marked reviewed until Save & next, so a run of careless flicks can't
  // clear every pending transaction.
  const browse = (step: 1 | -1) => {
    if (isAnimatingRef.current) return;
    if (txns.length < 2) {
      springBack();
      return;
    }
    isAnimatingRef.current = true;
    const exitX = -step * 500;
    Animated.timing(pan, { toValue: { x: exitX, y: 0 }, duration: 180, useNativeDriver: false }).start(() => {
      setCurrentId(txns[(currentIndex + step + txns.length) % txns.length].id);
      // The incoming card enters from the opposite edge.
      pan.setValue({ x: -exitX, y: 0 });
      Animated.timing(pan, { toValue: { x: 0, y: 0 }, duration: 180, useNativeDriver: false }).start(() => {
        isAnimatingRef.current = false;
      });
    });
  };

  // The PanResponder is created once, so it reaches the latest render's
  // browse() through a ref rather than the stale first-render closure.
  const browseRef = useRef(browse);
  useEffect(() => {
    browseRef.current = browse;
  });

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, gesture) =>
        Math.abs(gesture.dx) > 8 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 2,
      onPanResponderMove: (_, gesture) => {
        pan.setValue({ x: gesture.dx, y: 0 });
      },
      onPanResponderRelease: (_, gesture) => {
        if (Math.abs(gesture.dx) > SWIPE_THRESHOLD) {
          browseRef.current(gesture.dx < 0 ? 1 : -1);
        } else {
          springBack();
        }
      },
      onPanResponderTerminate: () => springBack(),
    })
  ).current;

  // The sheet asks for contacts access itself, and offers to again if refused.
  const openSplitModal = async () => {
    if (currentTxn && isAwaitingRate(currentTxn)) return alertAwaitingRate();
    setSplitModalVisible(true);
    try {
      setContactRecency(await loadSplitRecency());
    } catch (error) {
      console.error('Failed to load contact recency:', error);
    }
  };

  const handleMarkCreditForFriend = async () => {
    const txn = txns[currentIndex];
    if (!txn) return;
    if (isAwaitingRate(txn)) return alertAwaitingRate();
    try {
      const result = await autoMatchCreditTransaction(txn);
      if (result.matched) {
        Alert.alert('Auto-Matched', `Matched to ${result.contactName}`);
        removeFromQueue(txn.id);
        return;
      }
    } catch (err) {
      console.error('Auto match check failed:', err);
    }
    openSplitModal();
  };

  const toggleContactSelection = async (contact: Contact) => {
    if (currentTxn && currentTxn.type === 'credit') {
      const name = contactName(contact);
      try {
        await matchCreditToContact(
          currentTxn.id,
          currentTxn.merchant_raw,
          contact.recordID,
          name,
          currentTxn.amount
        );
      } catch (err) {
        console.error('Failed to match credit:', err);
      }
      setSplitModalVisible(false);
      removeFromQueue(currentTxn.id);
      return;
    }

    const exists = selectedContacts.find(c => c.id === contact.recordID);
    let newSelection;
    if (exists) {
      newSelection = selectedContacts.filter(c => c.id !== contact.recordID);
    } else {
      newSelection = [...selectedContacts, { id: contact.recordID, name: contactName(contact), amountOwed: 0 }];
    }

    // Auto equal split — divided only among selected contacts, not assuming
    // the payer is also part of the split. Add yourself (you're in your own
    // Contacts) if this expense should include you too.
    if (newSelection.length > 0 && currentTxn) {
      const splitAmount = currentTxn.amount / newSelection.length;
      newSelection = newSelection.map(c => ({ ...c, amountOwed: Number(splitAmount.toFixed(2)) }));
    }

    setSelectedContacts(newSelection);
  };

  if (!currentTxn) return null;

  const credit = currentTxn.type === 'credit';
  const bankLine = `${currentTxn.bank || 'Bank'}${
    linkedCard ? ` · ${linkedCard.name}${linkedCard.last4 ? ` ••${linkedCard.last4}` : ''}` : ''
  }`;

  return (
    <>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: bottomSpace - 8 }]}
        scrollEnabled={contentHeight > viewportHeight + 1}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        onLayout={e => setViewportHeight(e.nativeEvent.layout.height)}
        onContentSizeChange={(_, h) => setContentHeight(h)}
      >
        <Animated.View
          style={[
            styles.cardWrap,
            {
              transform: [
                ...pan.getTranslateTransform(),
                {
                  rotate: pan.x.interpolate({
                    inputRange: [-200, 0, 200],
                    outputRange: ['-10deg', '0deg', '10deg'],
                    extrapolate: 'clamp',
                  }),
                },
              ],
            },
          ]}
          {...panResponder.panHandlers}
        >
          <ToneCard tone={credit ? 'teal' : 'blue'} style={styles.card}>
            <View style={styles.cardHead}>
              <Text style={styles.bank} numberOfLines={1}>{bankLine}</Text>
              <Tag kind="white" label={`${currentIndex + 1} of ${txns.length}`} />
            </View>
            <TouchableOpacity
              style={styles.cardBody}
              activeOpacity={0.85}
              onPress={() => setDetailTxn(currentTxn)}
              accessibilityRole="button"
              accessibilityLabel={`${credit ? 'Received' : 'Spent'} ${formatMoney(currentTxn.amount)}, ${currentTxn.merchant_raw || 'Unknown'}, ${formatDayTime(currentTxn.date)}`}
              accessibilityHint="Opens the details"
            >
              <DotNumber value={formatMoney(currentTxn.amount)} color={ON_TONE.text} maxWidth={width - 80} />
              <Text style={styles.merchant} numberOfLines={2}>{currentTxn.merchant_raw || 'Unknown'}</Text>
              <Text style={styles.when}>
                {credit ? 'Received' : 'Spent'} {formatDayTime(currentTxn.date).replace(/^(Today|Yesterday)/, day => day.toLowerCase())}
              </Text>
            </TouchableOpacity>
            <View style={styles.cardFoot}>
              {currentTxn.location ? (
                <TouchableOpacity
                  style={styles.location}
                  onPress={() => openLocationInGoogleMaps(currentTxn.location, currentTxn.latitude, currentTxn.longitude)}
                  activeOpacity={0.7}
                  hitSlop={{ top: 8, bottom: 8 }}
                  accessibilityRole="link"
                  accessibilityLabel={`${currentTxn.location}. Opens Maps.`}
                >
                  <Icon name="map-pin" color={ON_TONE.text} size={15} />
                  <Text style={styles.locationText} numberOfLines={1}>{currentTxn.location}</Text>
                </TouchableOpacity>
              ) : (
                <View style={styles.flex} />
              )}
              {txns.length > 1 ? (
                <View style={styles.steps}>
                  <Step icon="chevron-left" label="Previous" onPress={() => browse(-1)} />
                  <Step icon="chevron-right" label="Skip to the next" onPress={() => browse(1)} />
                </View>
              ) : null}
            </View>
          </ToneCard>
        </Animated.View>

        <GlassCard style={styles.form}>
          {reward ? (
            <>
              <View style={styles.labelRow}>
                <FieldLabel>Reward</FieldLabel>
                <Text
                  style={[
                    styles.earned,
                    { color: activeReward && activeReward.units > 0 ? colors.success : colors.textSecondary },
                  ]}
                >
                  {formatUnits(reward.program, activeReward?.units ?? 0)}
                  {activeReward && activeReward.units < activeReward.uncappedUnits ? ' (capped)' : ''}
                </Text>
              </View>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.scroller}
                contentContainerStyle={styles.chips}
              >
                {reward.tiers.map(tier => {
                  const selected = tier.id === activeTierId;
                  const ink = selected ? colors.onPrimary : colors.text;
                  return (
                    <TouchableOpacity
                      key={tier.id}
                      style={[styles.tier, { backgroundColor: selected ? colors.primary : colors.field }]}
                      onPress={() => setSelectedTierId(tier.id)}
                      activeOpacity={0.8}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                    >
                      <Text style={[styles.tierLabel, { color: ink }]} numberOfLines={1}>{tier.label}</Text>
                      <Text style={[styles.tierMeta, { color: ink }]} numberOfLines={1}>
                        {formatShortRate(reward.program, tier)} · {formatUnits(reward.program, reward.byTier.get(tier.id)?.units ?? 0)}
                        {tier.id === reward.autoTierId ? ' · auto' : ''}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </ScrollView>
            </>
          ) : null}

          <FieldLabel>Category</FieldLabel>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            style={styles.scroller}
            contentContainerStyle={styles.chips}
          >
            {categories.map(cat => {
              const look = categoryLook(cat.name);
              return (
                <Chip
                  key={cat.id}
                  label={cat.name}
                  icon={look.icon}
                  iconColor={look.color}
                  selected={selectedCategoryId === cat.id}
                  onPress={() => setSelectedCategoryId(selectedCategoryId === cat.id ? null : cat.id)}
                />
              );
            })}
          </ScrollView>

          <Input
            style={styles.note}
            placeholder="Note: what was this for?"
            accessibilityLabel="Note"
            value={note}
            onChangeText={setNote}
          />

          <View style={styles.actions}>
            {credit ? (
              <>
                <Pill style={styles.action} label="Friend" kind="soft" onPress={handleMarkCreditForFriend} />
                {currentTxn.card_id ? null : (
                  <Pill
                    style={styles.action}
                    label="Salary"
                    kind="soft"
                    onPress={() => confirmSalary(currentTxn, ids => ids.forEach(removeFromQueue))}
                  />
                )}
              </>
            ) : (
              <Pill
                style={styles.action}
                label={selectedContacts.length ? `Split with ${selectedContacts.length}` : 'Split'}
                icon="users"
                kind="soft"
                onPress={openSplitModal}
              />
            )}
            <Pill style={styles.action} label={credit ? 'Mine' : 'Save & next'} icon="check" onPress={reviewAndNext} />
          </View>
        </GlassCard>
      </ScrollView>

      <SheetPage
        visible={splitModalVisible}
        title={credit ? `Who sent ${formatMoney(currentTxn.amount)}?` : `Split ${formatMoney(currentTxn.amount)}`}
        note={
          credit
            ? 'Pick someone from your contacts.'
            : 'Divided equally between the people you pick. Add yourself to keep a share.'
        }
        onClose={() => setSplitModalVisible(false)}
        footer={credit ? undefined : <Pill style={styles.flex} label="Done" onPress={() => setSplitModalVisible(false)} />}
      >
        <ContactList
          source={{ ...contactSource, contacts: sortByRecentSplit(contactSource.contacts, contactRecency) }}
          recency={contactRecency}
          shares={credit ? undefined : selectedContacts}
          onPress={toggleContactSelection}
          onShareChange={(id, amountOwed) =>
            setSelectedContacts(prev => prev.map(c => (c.id === id ? { ...c, amountOwed } : c)))
          }
        />
      </SheetPage>

      <TransactionDetailModal
        transaction={detailTxn}
        onSorted={ids => {
          setDetailTxn(null);
          ids.forEach(removeFromQueue);
        }}
        onClose={() => {
          setDetailTxn(null);
          // The sheet can change the reward tier: redraw the chips from what's
          // stored now, and drop any chip tap made before it was opened.
          setSelectedTierId(null);
          setCardCtxVersion(v => v + 1);
        }}
      />
    </>
  );
};

/** The swipe as a button, on the card's own tint. */
const Step = ({ icon, label, onPress }: { icon: 'chevron-left' | 'chevron-right'; label: string; onPress: () => void }) => (
  <TouchableOpacity
    style={styles.step}
    onPress={onPress}
    activeOpacity={0.7}
    hitSlop={{ top: 5, bottom: 5, left: 2, right: 2 }}
    accessibilityRole="button"
    accessibilityLabel={label}
  >
    <Icon name={icon} color={ON_TONE.text} size={19} />
  </TouchableOpacity>
);

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 14 },
  // Grows into whatever the form leaves over, up to a point, so the card,
  // reward tiers and buttons all fit without scrolling. On screens too short
  // even for that, the ScrollView turns scrolling on instead of clipping.
  cardWrap: { flex: 1, minHeight: 236, maxHeight: 330, marginBottom: 12 },
  card: { flex: 1, marginBottom: 0 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  bank: { flex: 1, color: ON_TONE.soft, fontSize: 14.5, fontWeight: '600' },
  cardBody: { flex: 1, justifyContent: 'center' },
  merchant: { color: ON_TONE.text, fontSize: 21, lineHeight: 26, fontWeight: '600', letterSpacing: -0.3, marginTop: 14 },
  when: { color: ON_TONE.soft, fontSize: 14.5, marginTop: 3 },
  cardFoot: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 38 },
  location: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 },
  locationText: { flexShrink: 1, color: ON_TONE.text, fontSize: 14, fontWeight: '600' },
  steps: { flexDirection: 'row', gap: 8 },
  step: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ON_TONE.tile,
    borderWidth: 1,
    borderColor: ON_TONE.tileEdge,
  },

  form: { padding: 16, marginBottom: 0 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  earned: { fontSize: 14, fontWeight: '700' },
  scroller: { flexGrow: 0, marginHorizontal: -16, marginBottom: 14 },
  chips: { gap: 8, paddingHorizontal: 16 },
  tier: { borderRadius: 16, paddingHorizontal: 13, paddingVertical: 8, maxWidth: 210 },
  tierLabel: { fontSize: 14, fontWeight: '600' },
  tierMeta: { fontSize: 12.5, marginTop: 1 },
  note: { marginBottom: 12 },
  actions: { flexDirection: 'row', gap: 10 },
  action: { flex: 1, paddingHorizontal: 12 },
});

export default ReviewCards;
