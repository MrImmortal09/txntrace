import React from 'react';
import { ActivityIndicator, StyleProp, StyleSheet, TouchableOpacity, View, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { ON_TONE } from '../../theme/colors';
import { Icon } from './Icon';
import type { IconName } from './iconPaths';
import { Text } from './Text';

type PillKind = 'solid' | 'soft' | 'danger' | 'onTone' | 'onToneSoft';

interface PillProps {
  label: string;
  onPress: () => void;
  kind?: PillKind;
  icon?: IconName;
  trailing?: IconName;
  small?: boolean;
  disabled?: boolean;
  busy?: boolean;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/** The app's button. `onTone` kinds are for use on a ToneCard. */
export const Pill = ({
  label,
  onPress,
  kind = 'solid',
  icon,
  trailing,
  small,
  disabled,
  busy,
  accessibilityLabel,
  style,
}: PillProps) => {
  const { colors } = useTheme();
  const off = !!(disabled || busy);
  const look = {
    solid: { bg: colors.primary, ink: colors.onPrimary },
    soft: { bg: colors.field, ink: colors.text },
    danger: { bg: colors.danger + '1F', ink: colors.danger },
    onTone: { bg: '#FFFFFF', ink: '#17133A' },
    onToneSoft: { bg: 'rgba(255, 255, 255, 0.18)', ink: ON_TONE.text },
  }[kind];
  return (
    <TouchableOpacity
      style={[styles.pill, small && styles.pillSmall, { backgroundColor: look.bg }, off && styles.dim, style]}
      onPress={onPress}
      disabled={off}
      activeOpacity={0.8}
      hitSlop={small ? { top: 6, bottom: 6, left: 4, right: 4 } : undefined}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled: off, busy: !!busy }}
    >
      {busy ? <ActivityIndicator size="small" color={look.ink} /> : null}
      {icon && !busy ? <Icon name={icon} color={look.ink} size={small ? 15 : 18} /> : null}
      <Text style={[styles.pillText, small && styles.pillTextSmall, { color: look.ink }]} numberOfLines={1}>
        {label}
      </Text>
      {trailing ? <Icon name={trailing} color={look.ink} size={small ? 15 : 18} /> : null}
    </TouchableOpacity>
  );
};

interface RoundProps {
  icon: IconName;
  onPress: () => void;
  accessibilityLabel: string;
  solid?: boolean;
  disabled?: boolean;
  size?: number;
}

export const RoundButton = ({ icon, onPress, accessibilityLabel, solid, disabled, size = 40 }: RoundProps) => {
  const { colors } = useTheme();
  return (
    <TouchableOpacity
      style={[
        styles.round,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: solid ? colors.primary : colors.glassStrong },
        disabled && styles.dim,
      ]}
      onPress={onPress}
      disabled={disabled}
      activeOpacity={0.8}
      hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Icon name={icon} color={solid ? colors.onPrimary : colors.text} size={size * 0.48} />
    </TouchableOpacity>
  );
};

interface TagProps {
  label: string;
  kind?: 'lime' | 'peach' | 'soft' | 'white' | 'danger';
  icon?: IconName;
}

export const Tag = ({ label, kind = 'soft', icon }: TagProps) => {
  const { colors } = useTheme();
  const look = {
    lime: { bg: ON_TONE.lime, ink: ON_TONE.onLime },
    peach: { bg: ON_TONE.peach, ink: ON_TONE.onPeach },
    white: { bg: 'rgba(255, 255, 255, 0.92)', ink: '#2B1270' },
    soft: { bg: colors.field, ink: colors.text },
    danger: { bg: colors.danger + '22', ink: colors.danger },
  }[kind];
  return (
    <View style={[styles.tag, { backgroundColor: look.bg }]}>
      {icon ? <Icon name={icon} color={look.ink} size={13} strokeWidth={2.4} /> : null}
      <Text style={[styles.tagText, { color: look.ink }]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {label}
      </Text>
    </View>
  );
};

interface ChipProps {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: IconName;
  iconColor?: string;
}

export const Chip = ({ label, selected, onPress, icon, iconColor }: ChipProps) => {
  const { colors } = useTheme();
  const ink = selected ? colors.onPrimary : colors.text;
  return (
    <TouchableOpacity
      style={[styles.chip, { backgroundColor: selected ? colors.primary : colors.field }]}
      onPress={onPress}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityState={{ selected }}
    >
      {icon ? <Icon name={icon} color={selected ? ink : iconColor || ink} size={15} /> : null}
      <Text style={[styles.chipText, { color: ink }]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
};

interface SegmentedProps<T extends string> {
  options: { value: T; label: string; accessibilityLabel?: string }[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}

export const Segmented = <T extends string>({ options, value, onChange, style }: SegmentedProps<T>) => {
  const { colors } = useTheme();
  return (
    <View style={[styles.segmented, { backgroundColor: colors.field }, style]}>
      {options.map(option => {
        const selected = option.value === value;
        return (
          <TouchableOpacity
            key={option.value}
            style={[styles.segment, selected && { backgroundColor: colors.primary }]}
            onPress={() => onChange(option.value)}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={option.accessibilityLabel}
            accessibilityState={{ selected }}
          >
            <Text
              style={[styles.segmentText, { color: selected ? colors.onPrimary : colors.textSecondary }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
            >
              {option.label}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
};

/** A tinted square holding an icon, as used for categories and settings rows. */
export const IconTile = ({ icon, color, size = 38 }: { icon: IconName; color: string; size?: number }) => {
  const { isDark } = useTheme();
  return (
    <View
      style={[
        styles.iconTile,
        { width: size, height: size, borderRadius: size * 0.32, backgroundColor: color + (isDark ? '57' : '26') },
      ]}
    >
      <Icon name={icon} color={isDark ? '#FFFFFF' : color} size={size * 0.5} />
    </View>
  );
};

/** A pale track with a coloured fill; `value` is 0 to 1. */
export const Meter = ({ value, color, height = 5, track }: { value: number; color: string; height?: number; track?: string }) => {
  const { colors } = useTheme();
  const share = Math.max(0, Math.min(1, value || 0));
  return (
    <View style={[styles.meter, { height, borderRadius: height / 2, backgroundColor: track || colors.field }]}>
      <View style={[styles.meterFill, { width: `${share * 100}%`, borderRadius: height / 2, backgroundColor: color }]} />
    </View>
  );
};

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    borderRadius: 99,
    paddingHorizontal: 20,
    paddingVertical: 10,
  },
  pillSmall: { minHeight: 34, paddingHorizontal: 14, paddingVertical: 6, gap: 6 },
  pillText: { fontSize: 15.5, fontWeight: '600', flexShrink: 1 },
  pillTextSmall: { fontSize: 13.5 },
  dim: { opacity: 0.5 },
  round: { alignItems: 'center', justifyContent: 'center' },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 99, paddingHorizontal: 11, paddingVertical: 5 },
  tagText: { fontSize: 13, fontWeight: '600' },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 99,
    minHeight: 36,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  chipText: { fontSize: 14, fontWeight: '600' },
  segmented: { flexDirection: 'row', borderRadius: 99, padding: 3 },
  segment: { flex: 1, minHeight: 34, borderRadius: 99, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  segmentText: { fontSize: 13.5, fontWeight: '600' },
  iconTile: { alignItems: 'center', justifyContent: 'center' },
  meter: { overflow: 'hidden' },
  meterFill: { height: '100%' },
});
