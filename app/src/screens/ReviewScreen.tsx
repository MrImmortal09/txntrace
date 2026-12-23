import React, { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import PasteSMSModal from '../components/PasteSMSModal';
import ReviewCards from '../components/ReviewCards';
import ReviewList from '../components/ReviewList';
import SmsAccessBanner from '../components/SmsAccessBanner';
import { CardHead, GlassCard, Headline, Pill, RoundButton, Screen, Segmented, Text, useTabBarSpace } from '../components/ui';
import { getSetting, setSetting } from '../services/appSettings';
import { useReviewQueue } from '../services/reviewQueue';
import { useTheme } from '../theme/ThemeProvider';

type Mode = 'list' | 'cards';

const MODE_SETTING = 'review_mode';

/**
 * Everything not sorted yet. The list is for getting through it quickly; one
 * by one adds a category, a note and a reward tier. Both work on the same
 * queue, so switching between them loses nothing.
 */
const ReviewScreen = () => {
  const { colors } = useTheme();
  const { txns, refresh } = useReviewQueue();
  const bottomSpace = useTabBarSpace();
  const [mode, setMode] = useState<Mode>('list');
  const [pasting, setPasting] = useState(false);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh])
  );

  useEffect(() => {
    getSetting(MODE_SETTING)
      .then(saved => saved === 'cards' && setMode('cards'))
      .catch(() => {});
  }, []);

  const changeMode = (next: Mode) => {
    setMode(next);
    setSetting(MODE_SETTING, next).catch(e => console.warn('Could not save the review mode:', e));
  };

  return (
    <Screen>
      {txns.length > 0 ? (
        <>
          <View style={styles.bar}>
            <Segmented
              style={styles.flex}
              options={[
                { value: 'list', label: 'List' },
                { value: 'cards', label: 'One by one' },
              ]}
              value={mode}
              onChange={changeMode}
            />
            <RoundButton icon="plus" onPress={() => setPasting(true)} accessibilityLabel="Add from a bank message" />
          </View>
          {mode === 'list' ? <ReviewList /> : <ReviewCards />}
        </>
      ) : (
        <ScrollView contentContainerStyle={[styles.empty, { paddingBottom: bottomSpace }]}>
          <Headline eyebrow="Review" title="All caught up." remark="Nothing is waiting on you." />
          <SmsAccessBanner />
          <GlassCard>
            <CardHead icon="message-square-text" title="What happens next" />
            <Text style={[styles.emptyText, { color: colors.textSecondary }]}>
              New bank messages land here on their own. If one is missing, copy it and add it yourself.
            </Text>
            <Pill label="Add from a bank message" icon="plus" onPress={() => setPasting(true)} />
          </GlassCard>
        </ScrollView>
      )}

      <PasteSMSModal visible={pasting} onClose={() => setPasting(false)} onSuccess={refresh} />
    </Screen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10 },
  empty: { paddingHorizontal: 14, paddingTop: 12 },
  emptyText: { fontSize: 15, lineHeight: 22, marginBottom: 16 },
});

export default ReviewScreen;
