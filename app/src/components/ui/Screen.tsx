import React, { createContext, useContext } from 'react';
import { ScrollView, ScrollViewProps, StyleProp, StyleSheet, TouchableOpacity, View, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { Icon } from './Icon';
import { SerifText, Text } from './Text';

export const TAB_BAR_HEIGHT = 66;

/** How far the floating tab bar sits off the bottom of the screen. */
export const useTabBarOffset = () => {
  const { bottom } = useSafeAreaInsets();
  return bottom > 0 ? Math.max(bottom - 10, 10) : 12;
};

/** True for screens under the tab bar, false for ones pushed over it, like Settings. */
export const TabBarShown = createContext(false);

/** Bottom padding that lets a screen's last row scroll clear of the tab bar, where there is one. */
export const useTabBarSpace = () => {
  const { bottom } = useSafeAreaInsets();
  const offset = useTabBarOffset();
  return useContext(TabBarShown) ? offset + TAB_BAR_HEIGHT + 20 : bottom + 28;
};

/** Fills its parent with the page wash. */
export const Backdrop = () => {
  const { colors } = useTheme();
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: colors.background, backgroundImage: colors.page }]}
    />
  );
};

/** Page wash plus top safe area, for screens that bring their own list. */
export const Screen = ({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) => {
  const { top } = useSafeAreaInsets();
  return (
    <View style={styles.fill}>
      <Backdrop />
      <View style={[styles.fill, { paddingTop: top }, style]}>{children}</View>
    </View>
  );
};

/** A Screen whose content scrolls clear of the tab bar. */
export const ScrollScreen = ({ children, contentContainerStyle, ...props }: ScrollViewProps) => {
  const bottom = useTabBarSpace();
  return (
    <Screen>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        {...props}
        contentContainerStyle={[styles.content, { paddingBottom: bottom }, contentContainerStyle]}
      >
        {children}
      </ScrollView>
    </Screen>
  );
};

export interface Fact {
  /** Plain text and bold figures, alternating: ['About ', '₹420', ' a day']. */
  parts: string[];
}

interface HeadlineProps {
  eyebrow?: string;
  /** Sits beside the eyebrow, usually a status pill. */
  badge?: React.ReactNode;
  /** Button at the right edge, level with the eyebrow. */
  action?: React.ReactNode;
  title: string;
  /** The italic line that says what to make of the title. */
  remark?: string;
  facts?: Fact[];
  children?: React.ReactNode;
}

/** The sentence at the top of a screen that says what it adds up to. */
export const Headline = ({ eyebrow, badge, action, title, remark, facts, children }: HeadlineProps) => {
  const { colors } = useTheme();
  return (
    <View style={styles.headline}>
      {eyebrow || badge || action ? (
        <View style={styles.eyebrowRow}>
          <View style={styles.eyebrowText}>
            {eyebrow ? <Text style={[styles.eyebrow, { color: colors.textSecondary }]}>{eyebrow}</Text> : null}
            {badge}
          </View>
          {action}
        </View>
      ) : null}
      <Text style={[styles.title, { color: colors.text }]} accessibilityRole="header" maxFontSizeMultiplier={1.25}>
        {title}
      </Text>
      {remark ? (
        <SerifText style={[styles.remark, { color: colors.link }]} maxFontSizeMultiplier={1.25}>
          {remark}
        </SerifText>
      ) : null}
      {facts?.length ? (
        <View style={styles.facts}>
          {facts.map((fact, i) => (
            <Text key={i} style={[styles.fact, { color: colors.textSecondary }]}>
              {fact.parts.map((part, j) =>
                j % 2 ? (
                  <Text key={j} style={[styles.factStrong, { color: colors.text }]}>
                    {part}
                  </Text>
                ) : (
                  part
                )
              )}
            </Text>
          ))}
        </View>
      ) : null}
      {children}
    </View>
  );
};

/** Back button and optional action, in place of the native header. */
export const TopBar = ({ onBack, right }: { onBack: () => void; right?: React.ReactNode }) => {
  const { colors } = useTheme();
  return (
    <View style={styles.topBar}>
      <TouchableOpacity
        style={[styles.back, { backgroundColor: colors.glassStrong }]}
        onPress={onBack}
        activeOpacity={0.8}
        accessibilityRole="button"
        accessibilityLabel="Back"
      >
        <Icon name="chevron-left" color={colors.text} size={20} />
        <Text style={[styles.backText, { color: colors.text }]}>Back</Text>
      </TouchableOpacity>
      {right}
    </View>
  );
};

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { paddingHorizontal: 14, paddingTop: 12 },
  headline: { paddingHorizontal: 6, marginBottom: 18 },
  eyebrowRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8, minHeight: 28 },
  eyebrowText: { flex: 1, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  eyebrow: { fontSize: 15 },
  title: { fontSize: 37, lineHeight: 40, fontWeight: '600', letterSpacing: -1.3 },
  remark: { fontSize: 37, lineHeight: 42, letterSpacing: -1 },
  facts: { marginTop: 14, gap: 5 },
  fact: { fontSize: 15.5, lineHeight: 21 },
  factStrong: { fontWeight: '700' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    marginBottom: 14,
    minHeight: 40,
  },
  back: { flexDirection: 'row', alignItems: 'center', gap: 2, height: 40, borderRadius: 20, paddingLeft: 10, paddingRight: 16 },
  backText: { fontSize: 15, fontWeight: '600' },
});
