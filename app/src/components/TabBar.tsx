import React, { useEffect, useState } from 'react';
import { Keyboard, Platform, StyleSheet, TouchableOpacity, View } from 'react-native';
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { useTheme } from '../theme/ThemeProvider';
import { useReviewQueue } from '../services/reviewQueue';
import { IconCards, IconFriends, IconHome, IconReview } from './TabIcons';
import { UpdateBanner } from './UpdateBanner';
import { TAB_BAR_HEIGHT, Text, useTabBarOffset } from './ui';

const TAB_ICONS: Record<string, React.ComponentType<{ color: string; size?: number }>> = {
  Home: IconHome,
  Review: IconReview,
  Cards: IconCards,
  Friends: IconFriends,
};

/** The floating bar. Screens scroll under it; useTabBarSpace() clears it. */
export const TabBar = ({ state, navigation }: BottomTabBarProps) => {
  const { colors } = useTheme();
  const offset = useTabBarOffset();
  const { txns, refresh } = useReviewQueue();
  const [typing, setTyping] = useState(false);

  // Other tabs can add to the queue or clear from it, so the count is re-read
  // on the way out of each one. Review reads it for itself.
  const current = state.routes[state.index].name;
  useEffect(() => {
    if (current !== 'Review') refresh();
  }, [current, refresh]);

  // Android resizes the window for the keyboard, which would lift the bar on
  // top of whatever is being typed. iOS lets the keyboard cover it.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  if (typing) return null;

  return (
    <>
      <View
        style={[styles.fade, { height: offset + TAB_BAR_HEIGHT + 22, backgroundImage: colors.tabBarFade }]}
        pointerEvents="none"
      />
      <View style={[styles.wrap, { bottom: offset }]} pointerEvents="box-none">
        <UpdateBanner />
        <View
          style={[
            styles.bar,
            { backgroundColor: colors.tabBarBg, borderColor: colors.edge, boxShadow: `0px 16px 34px -14px ${colors.cardShadow}` },
          ]}
          accessibilityRole="tablist"
        >
          {state.routes.map((route, index) => {
            const focused = state.index === index;
            const TabIcon = TAB_ICONS[route.name];
            const color = focused ? colors.tabBarActive : colors.tabBarInactive;
            const waiting = route.name === 'Review' ? txns.length : 0;
            return (
              <TouchableOpacity
                key={route.key}
                style={[styles.tab, focused && { backgroundColor: colors.field }]}
                activeOpacity={0.7}
                accessibilityRole="tab"
                accessibilityLabel={waiting ? `${route.name}, ${waiting} waiting` : route.name}
                accessibilityState={{ selected: focused }}
                onPress={() => {
                  const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                  if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params);
                }}
                onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              >
                <View>
                  {TabIcon ? <TabIcon color={color} size={22} /> : null}
                  {waiting ? (
                    <View style={[styles.badge, { backgroundColor: colors.primary, borderColor: colors.surface }]}>
                      <Text style={[styles.badgeText, { color: colors.onPrimary }]} allowFontScaling={false}>
                        {waiting > 99 ? '99+' : waiting}
                      </Text>
                    </View>
                  ) : null}
                </View>
                <Text style={[styles.label, { color }]} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                  {route.name}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
    </>
  );
};

const styles = StyleSheet.create({
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  wrap: { position: 'absolute', left: 12, right: 12 },
  bar: { flexDirection: 'row', height: TAB_BAR_HEIGHT, borderRadius: 30, borderWidth: 1, padding: 5, gap: 2 },
  tab: { flex: 1, borderRadius: 24, alignItems: 'center', justifyContent: 'center', gap: 3 },
  label: { fontSize: 12, fontWeight: '600' },
  badge: {
    position: 'absolute',
    top: -7,
    left: 12,
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontSize: 10.5, fontWeight: '700' },
});
