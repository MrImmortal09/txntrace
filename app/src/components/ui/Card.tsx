import React from 'react';
import { StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { ON_TONE, TONES, Tone } from '../../theme/colors';
import { Icon } from './Icon';
import type { IconName } from './iconPaths';
import { Text } from './Text';

interface GlassProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

/** The pale translucent card most content sits on. */
export const GlassCard = ({ children, style }: GlassProps) => {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        { backgroundColor: colors.glass, borderColor: colors.edge, boxShadow: `0px 20px 36px -26px ${colors.cardShadow}` },
        style,
      ]}
    >
      {children}
    </View>
  );
};

interface ToneProps extends GlassProps {
  tone: Tone;
  /** Drawn over the gradient and under the content, clipped to the card. */
  underlay?: React.ReactNode;
}

/** A deep gradient card for the one or two things a screen is about. */
export const ToneCard = ({ tone, children, underlay, style }: ToneProps) => {
  const { colors } = useTheme();
  return (
    <View
      style={[
        styles.card,
        styles.tone,
        {
          backgroundColor: TONES[tone].base,
          backgroundImage: TONES[tone].image,
          boxShadow: `0px 22px 36px -24px ${colors.cardShadow}`,
        },
        style,
      ]}
    >
      {underlay ? (
        <View style={styles.underlay} pointerEvents="none">
          {underlay}
        </View>
      ) : null}
      {children}
    </View>
  );
};

interface HeadProps {
  icon?: IconName;
  title: string;
  note?: string;
  /** Tag, button or figure at the right edge. */
  right?: React.ReactNode;
  onTone?: boolean;
}

export const CardHead = ({ icon, title, note, right, onTone }: HeadProps) => {
  const { colors } = useTheme();
  const ink = onTone ? ON_TONE.text : colors.text;
  return (
    <View style={styles.head}>
      <View style={styles.headRow}>
        {icon ? <Icon name={icon} color={ink} size={18} /> : null}
        <Text style={[styles.headTitle, { color: ink }]} accessibilityRole="header" numberOfLines={2}>
          {title}
        </Text>
        {right}
      </View>
      {note ? <Text style={[styles.headNote, { color: onTone ? ON_TONE.soft : colors.textSecondary }]}>{note}</Text> : null}
    </View>
  );
};

/** A small labelled figure on a ToneCard. */
export const Tile = ({ label, value, style }: { label: string; value: string; style?: StyleProp<ViewStyle> }) => (
  <View style={[styles.tile, style]} accessible accessibilityLabel={`${label}: ${value}`}>
    <Text style={styles.tileLabel} numberOfLines={1} maxFontSizeMultiplier={1.2}>
      {label}
    </Text>
    <Text style={styles.tileValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.2}>
      {value}
    </Text>
  </View>
);

const styles = StyleSheet.create({
  card: { borderRadius: 28, borderWidth: 1, padding: 20, marginBottom: 14 },
  tone: { borderColor: 'rgba(255, 255, 255, 0.16)' },
  underlay: { ...StyleSheet.absoluteFill, borderRadius: 27, overflow: 'hidden' },
  head: { marginBottom: 14 },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 28 },
  headTitle: { flex: 1, fontSize: 17, fontWeight: '600' },
  headNote: { fontSize: 14, marginTop: 4, lineHeight: 20 },
  tile: {
    flex: 1,
    minWidth: 0,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ON_TONE.tileEdge,
    backgroundColor: ON_TONE.tile,
    paddingHorizontal: 9,
    paddingVertical: 9,
  },
  tileLabel: { color: ON_TONE.soft, fontSize: 12.5 },
  tileValue: { color: ON_TONE.text, fontSize: 15, fontWeight: '700', marginTop: 2 },
});
