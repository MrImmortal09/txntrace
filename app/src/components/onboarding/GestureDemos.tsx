import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, PanResponder, StyleSheet, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { ON_TONE } from '../../theme/colors';
import { categoryLook } from '../../constants/categories';
import BankIcon from '../BankIcon';
import { Chip, DotNumber, Icon, Pill, Tag, Text, ToneCard, useReduceMotion } from '../ui';
import { ROW_SWIPE_THRESHOLD } from '../../constants/gestures';
import { APP_NAME } from '../../constants/appName';
import { formatMoney } from '../../utils/format';

/**
 * Practice versions of the app's real gestures for the first-run tutorial.
 * They copy the thresholds and motion of SwipeableRow (the Review list) and
 * ReviewCards, but only ever change their own sample data.
 *
 * Every demo sits inside the tutorial's own swipe-between-slides pager, an
 * ancestor responder that keeps asking for the gesture on each move — so each
 * demo refuses to hand a drag over once it has started.
 */

// The real Review card uses 100; the practice card is narrower.
const CARD_SWIPE_THRESHOLD = 80;

/**
 * Loops a "this is how you do it" animation while `enabled`. The returned
 * stop() is for when the user grabs the demo: it leaves the values where they
 * are so the drag picks up from there. Being disabled any other way (the
 * slide scrolled off) runs `reset` instead, so nothing is left mid-nudge.
 */
const useHintLoop = (enabled: boolean, build: () => Animated.CompositeAnimation, reset: () => void) => {
  const loopRef = useRef<Animated.CompositeAnimation | null>(null);

  useEffect(() => {
    if (!enabled) return;
    const loop = Animated.loop(build());
    loopRef.current = loop;
    loop.start();
    return () => {
      if (loopRef.current === loop) {
        loop.stop();
        loopRef.current = null;
        reset();
      }
    };
  }, [enabled, build, reset]);

  return useCallback(() => {
    loopRef.current?.stop();
    loopRef.current = null;
  }, []);
};

/** setTimeout that's cleared if the demo unmounts first. */
const useTimers = () => {
  const ids = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => {
    const pending = ids.current;
    return () => pending.forEach(clearTimeout);
  }, []);
  return useRef({
    later: (fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      ids.current.push(id);
      return id;
    },
  }).current;
};

// The swipe demos stay on the JS driver: a drag takes over mid-hint by reading
// the value back synchronously from stopAnimation, which a native-driven value
// can only answer asynchronously. Animations nobody can grab pass `native`.
const timing = (value: Animated.Value, toValue: number, duration: number, native = false) =>
  Animated.timing(value, { toValue, duration, easing: Easing.out(Easing.cubic), useNativeDriver: native });

const Caption = ({ text, success }: { text: string; success?: boolean }) => {
  const { colors } = useTheme();
  return (
    <View style={styles.captionBox}>
      {success ? <Icon name="check" color={colors.success} size={16} strokeWidth={2.6} /> : null}
      <Text
        style={[styles.caption, { color: success ? colors.success : colors.textSecondary }]}
        accessibilityLiveRegion="polite"
      >
        {text}
      </Text>
    </View>
  );
};

/** A fingertip that rides along with a hint animation. */
const Finger = ({ x, opacity, style }: { x: Animated.Value; opacity: Animated.Value; style?: object }) => {
  const { colors } = useTheme();
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.finger,
        style,
        { backgroundColor: colors.text + '30', borderColor: colors.text + '55', opacity, transform: [{ translateX: x }] },
      ]}
    />
  );
};

// ─── Review list: swipe right to mark as mine ───────────────────────────────

const LIST_CAPTIONS = {
  idle: 'Try it: swipe the top row to the right.',
  mine: 'Marked as yours, and off the list.',
  tap: 'A tap opens the details, with the bank’s own message.',
  split: 'Split shares it with friends. They’ll owe you their part.',
  received: 'Mine: money that’s yours, like a refund or your salary.',
  friend: 'Friend: someone paying you back. It clears what they owe you.',
};
type ListCaption = keyof typeof LIST_CAPTIONS;

export const SwipeRowDemo = ({ active }: { active: boolean }) => {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  const timers = useTimers();
  const [caption, setCaption] = useState<ListCaption>('idle');
  const [tried, setTried] = useState(false);

  const pan = useRef(new Animated.Value(0)).current;
  const rowOpacity = useRef(new Animated.Value(1)).current;
  const finger = useRef(new Animated.Value(0)).current;
  const dragStart = useRef(0);
  const busy = useRef(false);

  const buildHint = useCallback(
    () =>
      Animated.sequence([
        Animated.delay(900),
        timing(finger, 1, 200),
        timing(pan, 90, 650),
        Animated.delay(350),
        Animated.parallel([
          Animated.spring(pan, { toValue: 0, useNativeDriver: false }),
          timing(finger, 0, 250),
        ]),
        Animated.delay(600),
      ]),
    [pan, finger]
  );
  const resetHint = useCallback(() => {
    pan.setValue(0);
    finger.setValue(0);
  }, [pan, finger]);
  const stopHint = useHintLoop(active && !tried && !reduceMotion, buildHint, resetHint);

  const springBack = () => Animated.spring(pan, { toValue: 0, useNativeDriver: false }).start();

  // Ends the hint for good. A drag (settle = false) picks up from wherever
  // the hint left the row; a tap puts the row back first.
  const takeOver = (settle = true) => {
    stopHint();
    finger.setValue(0);
    setTried(true);
    if (settle && !busy.current) springBack();
  };

  const markMine = () => {
    if (busy.current) return;
    busy.current = true;
    Animated.parallel([timing(pan, 400, 200), timing(rowOpacity, 0, 200)]).start(() => {
      setCaption('mine');
      // Bring the sample back so it can be tried again.
      timers.later(() => {
        pan.setValue(0);
        timing(rowOpacity, 1, 250).start(() => {
          busy.current = false;
        });
      }, 900);
    });
  };

  const explain = (which: ListCaption) => {
    if (busy.current) return;
    takeOver();
    setCaption(which);
  };

  // Only rightward drags are claimed, so swiping left over the row still
  // moves on to the next slide. The handlers only touch refs, Animated values
  // and state setters, so the first render's closures stay valid.
  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => !busy.current && g.dx > 4 && Math.abs(g.dx) > Math.abs(g.dy) * 1.2,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        takeOver(false);
        pan.stopAnimation(value => {
          dragStart.current = value;
        });
      },
      onPanResponderMove: (_, g) => pan.setValue(Math.max(0, dragStart.current + g.dx)),
      onPanResponderRelease: (_, g) => {
        if (dragStart.current + g.dx > ROW_SWIPE_THRESHOLD) markMine();
        else springBack();
      },
      onPanResponderTerminate: springBack,
    })
  ).current;

  const rowStyle = [styles.row, { backgroundColor: colors.surface, borderColor: colors.border }];
  const mark = () => {
    if (busy.current) return;
    takeOver(false);
    markMine();
  };

  return (
    <View style={styles.demo}>
      <View style={styles.swipeWrap}>
        <View style={[styles.swipeBackground, { backgroundColor: colors.accent }]}>
          <Icon name="check" color={ON_TONE.text} size={19} strokeWidth={2.6} />
          <Text style={styles.swipeBackgroundText}>Mine</Text>
        </View>
        <Animated.View style={{ opacity: rowOpacity, transform: [{ translateX: pan }] }} {...panResponder.panHandlers}>
          <View style={rowStyle}>
            <TouchableOpacity
              style={styles.rowTop}
              onPress={() => explain('tap')}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Sample spend: Swiggy, 349 rupees"
              accessibilityHint="Opens the details. Use the Mark as mine action to mark it as yours."
              accessibilityActions={[{ name: 'markMine', label: 'Mark as mine' }]}
              onAccessibilityAction={e => {
                if (e.nativeEvent.actionName === 'markMine') mark();
              }}
            >
              <View style={[styles.bank, { backgroundColor: colors.logoTile }]}>
                <BankIcon bank="HDFC Bank" size={22} />
              </View>
              <View style={styles.rowMiddle}>
                <Text style={[styles.merchant, { color: colors.text }]} numberOfLines={1}>Swiggy</Text>
                <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>Today · 1:42 pm</Text>
              </View>
              <Text style={[styles.amount, { color: colors.text }]}>−₹349</Text>
            </TouchableOpacity>
            <View style={styles.rowActions}>
              <Pill label="Mine" icon="check" kind="soft" small onPress={mark} />
              <Pill label="Split" icon="users" small onPress={() => explain('split')} />
            </View>
          </View>
        </Animated.View>
        <Finger x={pan} opacity={finger} style={styles.rowFinger} />
      </View>

      <View style={rowStyle}>
        <View style={styles.rowTop}>
          <View style={[styles.bank, { backgroundColor: colors.logoTile }]}>
            <BankIcon bank="ICICI Bank" size={22} />
          </View>
          <View style={styles.rowMiddle}>
            <Text style={[styles.merchant, { color: colors.text }]} numberOfLines={1}>Rahul Sharma</Text>
            <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>Today · 9:15 am</Text>
          </View>
          <Text style={[styles.amount, { color: colors.success }]}>+₹450</Text>
        </View>
        <View style={styles.rowActions}>
          <Pill label="Mine" icon="check" kind="soft" small onPress={() => explain('received')} />
          <Pill label="Friend" icon="users" small onPress={() => explain('friend')} />
        </View>
      </View>

      <Caption text={LIST_CAPTIONS[caption]} success={caption === 'mine'} />
    </View>
  );
};

// ─── One by one: swipe to browse, Save & next to save ───────────────────────

interface SampleCard {
  id: string;
  bank: string;
  merchant: string;
  amount: number;
  when: string;
}

const SAMPLE_QUEUE: SampleCard[] = [
  { id: 'a', bank: 'ICICI Bank', merchant: 'Amazon', amount: 1249, when: 'Spent today · 11:20 am' },
  { id: 'b', bank: 'SBI', merchant: 'Uber', amount: 186, when: 'Spent yesterday · 9:05 pm' },
  { id: 'c', bank: 'Axis Bank', merchant: 'DMart', amount: 2310, when: 'Spent 15 Oct · 6:40 pm' },
];
const SAMPLE_CATEGORIES = ['Food', 'Transport', 'Shopping'];
const REVIEW_IDLE = 'Try it: swipe the card. Swiping saves nothing.';

export const ReviewCardDemo = ({ active }: { active: boolean }) => {
  const reduceMotion = useReduceMotion();
  const timers = useTimers();
  // Far enough that the card is fully out of the slide before it's swapped.
  const { width: exitDistance } = useWindowDimensions();
  const cardWidth = exitDistance - 48;
  const [queue, setQueue] = useState(SAMPLE_QUEUE);
  const [index, setIndex] = useState(0);
  const [category, setCategory] = useState<string | null>(null);
  const [caption, setCaption] = useState({ text: REVIEW_IDLE, success: false });
  const [tried, setTried] = useState(false);

  const pan = useRef(new Animated.Value(0)).current;
  const finger = useRef(new Animated.Value(0)).current;
  const dragStart = useRef(0);
  const animating = useRef(false);

  const card = queue[index];

  const buildHint = useCallback(
    () =>
      Animated.sequence([
        Animated.delay(900),
        timing(finger, 1, 200),
        timing(pan, -60, 500),
        Animated.delay(250),
        timing(pan, 0, 300),
        Animated.delay(150),
        timing(pan, 60, 500),
        Animated.delay(250),
        timing(pan, 0, 300),
        timing(finger, 0, 200),
        Animated.delay(700),
      ]),
    [pan, finger]
  );
  const resetHint = useCallback(() => {
    pan.setValue(0);
    finger.setValue(0);
  }, [pan, finger]);
  const stopHint = useHintLoop(active && !tried && !reduceMotion, buildHint, resetHint);

  const springBack = () => Animated.spring(pan, { toValue: 0, useNativeDriver: false }).start();

  // Ends the hint for good. A drag or the fly-off (settle = false) moves the
  // card itself; a tap puts it back where the hint left it.
  const takeOver = (settle = true) => {
    stopHint();
    finger.setValue(0);
    setTried(true);
    if (settle && !animating.current) springBack();
  };

  // Taps wait out a fly-off, so the card that lands can't have its caption or
  // category overwritten by one picked mid-animation.
  const tap = (action: () => void) => () => {
    if (animating.current) return;
    takeOver();
    action();
  };

  // Same motion as ReviewCards.browse: out one side, in from the other.
  const browse = (step: 1 | -1) => {
    if (animating.current) return;
    if (queue.length < 2) {
      springBack();
      return;
    }
    animating.current = true;
    const exitX = -step * exitDistance;
    setCaption({
      text: step === 1 ? 'The next one. Swiping only looks, nothing was saved.' : 'Back to the one before.',
      success: false,
    });
    timing(pan, exitX, 160).start(() => {
      setIndex(i => (i + step + queue.length) % queue.length);
      setCategory(null);
      pan.setValue(-exitX);
      timing(pan, 0, 160).start(() => {
        animating.current = false;
      });
    });
  };

  const saveAndNext = () => {
    if (animating.current || !card) return;
    takeOver(false);
    animating.current = true;
    timing(pan, exitDistance, 200).start(() => {
      const remaining = queue.filter(c => c.id !== card.id);
      setCaption({
        text: `Saved ${card.merchant}${category ? ` under ${category}` : ''}.`,
        success: true,
      });
      setQueue(remaining);
      setIndex(i => (remaining.length ? i % remaining.length : 0));
      setCategory(null);
      pan.setValue(0);
      animating.current = false;
      if (remaining.length === 0) {
        timers.later(() => {
          setQueue(SAMPLE_QUEUE);
          setIndex(0);
          setCaption({ text: 'All sorted. The samples are back if you want another go.', success: false });
        }, 1800);
      }
    });
  };

  const actionsRef = useRef({ takeOver, browse });
  useEffect(() => {
    actionsRef.current = { takeOver, browse };
  });

  const panResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) =>
        !animating.current && Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        actionsRef.current.takeOver(false);
        pan.stopAnimation(value => {
          dragStart.current = value;
        });
      },
      onPanResponderMove: (_, g) => pan.setValue(dragStart.current + g.dx),
      onPanResponderRelease: (_, g) => {
        const dx = dragStart.current + g.dx;
        if (Math.abs(dx) > CARD_SWIPE_THRESHOLD) actionsRef.current.browse(dx < 0 ? 1 : -1);
        else springBack();
      },
      onPanResponderTerminate: springBack,
    })
  ).current;

  const rotate = pan.interpolate({ inputRange: [-150, 0, 150], outputRange: ['-10deg', '0deg', '10deg'], extrapolate: 'clamp' });

  return (
    <View style={styles.demo}>
      <View>
        <Animated.View style={{ transform: [{ translateX: pan }, { rotate }] }} {...panResponder.panHandlers}>
          <ToneCard tone={card ? 'blue' : 'teal'} style={styles.card}>
            {card ? (
              <>
                <View style={styles.cardHead}>
                  <Text style={styles.cardBank} numberOfLines={1}>{card.bank}</Text>
                  <Tag kind="white" label={`${index + 1} of ${queue.length}`} />
                </View>
                <TouchableOpacity
                  activeOpacity={0.9}
                  onPress={tap(() => setCaption({ text: 'A tap opens the details, with the bank’s own message.', success: false }))}
                  accessibilityRole="button"
                  accessibilityLabel={`Sample card: ${card.merchant}, ${card.amount} rupees`}
                >
                  <DotNumber value={formatMoney(card.amount)} color={ON_TONE.text} pitch={5.4} maxWidth={cardWidth - 40} />
                  <Text style={styles.cardMerchant} numberOfLines={1}>{card.merchant}</Text>
                  <Text style={styles.cardDate}>{card.when}</Text>
                </TouchableOpacity>
              </>
            ) : (
              <View style={styles.cardDone}>
                <Icon name="check" color={ON_TONE.text} size={26} strokeWidth={2.4} />
                <Text style={styles.cardMerchant}>All sorted</Text>
              </View>
            )}
          </ToneCard>
        </Animated.View>
        <Finger x={pan} opacity={finger} style={styles.cardFinger} />
      </View>

      <View style={styles.chipRow}>
        {SAMPLE_CATEGORIES.map(name => (
          <Chip
            key={name}
            label={name}
            icon={categoryLook(name).icon}
            iconColor={categoryLook(name).color}
            selected={category === name}
            onPress={tap(() => {
              if (!card) return;
              setCategory(name);
              setCaption({ text: `${name} it is. Save & next keeps it.`, success: false });
            })}
          />
        ))}
      </View>

      <View style={styles.buttonRow}>
        <Pill
          style={styles.flex}
          label="Split"
          icon="users"
          kind="soft"
          disabled={!card}
          onPress={tap(() => setCaption({ text: 'Pick friends and it’s divided equally. You can change each share.', success: false }))}
        />
        <Pill style={styles.flex} label="Save & next" icon="check" disabled={!card} onPress={saveAndNext} />
      </View>

      <Caption text={caption.text} success={caption.success} />
    </View>
  );
};

// ─── How SMS arrive: message → parsed transaction ───────────────────────────

export const SmsFlowDemo = ({ active }: { active: boolean }) => {
  const { colors } = useTheme();
  const reduceMotion = useReduceMotion();
  // The SMS is there from the start, so the slide never looks empty while it's
  // being swiped in. The first time the slide lands, the parsed row appears
  // under it once and then stays put, even if the slide is visited again.
  const arrow = useRef(new Animated.Value(0)).current;
  const result = useRef(new Animated.Value(0)).current;
  const played = useRef(false);

  useEffect(() => {
    if (!active || played.current) return;
    played.current = true;
    if (reduceMotion) {
      arrow.setValue(1);
      result.setValue(1);
      return;
    }
    // Not stopped if the slide is swiped away early, so it's never left half-drawn.
    Animated.sequence([
      Animated.delay(500),
      timing(arrow, 1, 250, true),
      timing(result, 1, 350, true),
    ]).start();
  }, [active, reduceMotion, arrow, result]);

  const rise = (v: Animated.Value) => ({
    opacity: v,
    transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [10, 0] }) }],
  });
  const strong = { color: colors.text, fontWeight: '700' as const };

  return (
    <View style={styles.demo}>
      <View style={[styles.smsBubble, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Text style={[styles.smsSender, { color: colors.textSecondary }]}>VM-HDFCBK</Text>
        <Text style={[styles.smsText, { color: colors.textSecondary }]}>
          Sent <Text style={strong}>Rs.349.00</Text> from HDFC Bank A/c <Text style={strong}>XX1234</Text> to{' '}
          <Text style={strong}>SWIGGY</Text> on 17-10-26. UPI Ref <Text style={strong}>529817364012</Text>
        </Text>
      </View>

      <Animated.View style={[styles.arrowRow, { opacity: arrow }]}>
        <Icon name="chevron-down" color={colors.link} size={18} strokeWidth={2.4} />
        <Text style={[styles.arrowText, { color: colors.link }]}>{APP_NAME} reads the parts in bold</Text>
      </Animated.View>

      <Animated.View style={[styles.row, { backgroundColor: colors.surface, borderColor: colors.border }, rise(result)]}>
        <View style={styles.rowTop}>
          <View style={[styles.bank, { backgroundColor: colors.logoTile }]}>
            <BankIcon bank="HDFC Bank" size={22} />
          </View>
          <View style={styles.rowMiddle}>
            <Text style={[styles.merchant, { color: colors.text }]} numberOfLines={1}>Swiggy</Text>
            <Text style={[styles.meta, { color: colors.textSecondary }]} numberOfLines={1}>17 Oct · account ••1234</Text>
          </View>
          <Text style={[styles.amount, { color: colors.text }]}>−₹349</Text>
        </View>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, paddingHorizontal: 12 },
  demo: { width: '100%' },
  captionBox: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 8,
    marginTop: 6,
  },
  caption: { flexShrink: 1, fontSize: 14, textAlign: 'center', lineHeight: 19, fontWeight: '500' },
  finger: { position: 'absolute', width: 30, height: 30, borderRadius: 15, borderWidth: 2 },
  rowFinger: { left: 60, top: 18 },
  cardFinger: { left: '50%', marginLeft: -15, top: 80 },

  swipeWrap: { marginBottom: 10 },
  swipeBackground: {
    ...StyleSheet.absoluteFill,
    borderRadius: 22,
    margin: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 20,
  },
  swipeBackgroundText: { color: ON_TONE.text, fontWeight: '700', fontSize: 16 },
  row: { borderRadius: 22, borderWidth: 1, padding: 12 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  bank: { width: 44, height: 40, borderRadius: 13, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  rowMiddle: { flex: 1, minWidth: 0 },
  merchant: { fontSize: 16, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 2 },
  amount: { fontSize: 16, fontWeight: '700' },
  rowActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 },

  card: { height: 176, justifyContent: 'space-between', marginBottom: 0, padding: 18 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardBank: { flex: 1, color: ON_TONE.soft, fontSize: 14, fontWeight: '600' },
  cardMerchant: { color: ON_TONE.text, fontSize: 18, fontWeight: '600', marginTop: 10 },
  cardDate: { color: ON_TONE.soft, fontSize: 13.5, marginTop: 2 },
  cardDone: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 14 },
  buttonRow: { flexDirection: 'row', gap: 10, marginTop: 12 },

  smsBubble: { borderRadius: 22, borderTopLeftRadius: 6, borderWidth: 1, padding: 14 },
  smsSender: { fontSize: 12, fontWeight: '700', marginBottom: 4, letterSpacing: 0.4 },
  smsText: { fontSize: 14, lineHeight: 20 },
  arrowRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginVertical: 12 },
  arrowText: { fontSize: 14, fontWeight: '600' },
});
