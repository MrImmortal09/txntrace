import React, { useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeProvider';
import { ON_TONE } from '../../theme/colors';
import { Text } from './Text';
import { useSize } from './useSize';

interface RingProps {
  /** 0 to 1; anything over fills the ring. */
  value: number;
  label: string;
  caption: string;
  size?: number;
}

/** A progress ring for ToneCards. */
export const Ring = ({ value, label, caption, size = 108 }: RingProps) => {
  const stroke = 9;
  const r = (size - stroke) / 2 - 4;
  const length = 2 * Math.PI * r;
  const share = Math.max(0, Math.min(1, value || 0));
  return (
    <View style={[styles.center, { width: size, height: size }]} accessible accessibilityLabel={`${label} ${caption}`}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={ON_TONE.track} strokeWidth={stroke} fill="none" />
          {share > 0 ? (
            <Circle
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke="#FFFFFF"
              strokeWidth={stroke}
              strokeLinecap="round"
              strokeDasharray={`${share * length} ${length}`}
              fill="none"
            />
          ) : null}
        </G>
      </Svg>
      <Text style={styles.ringLabel} maxFontSizeMultiplier={1.1}>{label}</Text>
      <Text style={styles.ringCaption} numberOfLines={1} maxFontSizeMultiplier={1.1}>{caption}</Text>
    </View>
  );
};

export interface Slice {
  key: string;
  value: number;
  color: string;
}

interface DonutProps {
  slices: Slice[];
  /** Dims every slice but this one. */
  selected?: string | null;
  size?: number;
  children?: React.ReactNode;
}

/** Category shares. Always pair it with a legend that gives names and figures. */
export const Donut = ({ slices, selected, size = 190, children }: DonutProps) => {
  const { colors } = useTheme();
  const stroke = 20;
  const gap = 4;
  const r = (size - stroke) / 2;
  const length = 2 * Math.PI * r;

  const arcs = useMemo(() => {
    const live = slices.filter(s => s.value > 0);
    const total = live.reduce((sum, s) => sum + s.value, 0);
    if (!total) return [];
    if (live.length === 1) return [{ ...live[0], start: 0, dash: length }];
    // The rounded ends need room, so a sliver gets a dot's width and the
    // bigger slices give up the difference.
    const least = stroke + gap;
    const small = live.filter(s => (s.value / total) * length < least);
    const bigTotal = total - small.reduce((sum, s) => sum + s.value, 0);
    const room = length - small.length * least;
    let at = 0;
    return live.map(s => {
      const span = small.includes(s) ? least : (s.value / bigTotal) * room;
      const arc = { ...s, start: at + (stroke + gap) / 2, dash: Math.max(0.1, span - stroke - gap) };
      at += span;
      return arc;
    });
  }, [slices, length]);

  return (
    <View style={[styles.center, { width: size, height: size }]}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <G rotation={-90} origin={`${size / 2}, ${size / 2}`}>
          <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.field} strokeWidth={stroke} fill="none" />
          {arcs.map(arc => (
            <Circle
              key={arc.key}
              cx={size / 2}
              cy={size / 2}
              r={r}
              stroke={arc.color}
              strokeOpacity={selected && selected !== arc.key ? 0.22 : 1}
              strokeWidth={stroke}
              strokeLinecap={arcs.length === 1 ? 'butt' : 'round'}
              strokeDasharray={`${arc.dash} ${length}`}
              strokeDashoffset={-arc.start}
              fill="none"
            />
          ))}
        </G>
      </Svg>
      {children}
    </View>
  );
};

export interface Bar {
  key: string;
  value: number;
  /** Under the axis, e.g. "12". */
  tick: string;
  /** In the callout, e.g. "12 Dec". */
  title: string;
  /** Not happened yet: drawn as a stub, and can't be the peak. */
  future?: boolean;
}

interface BarsProps {
  bars: Bar[];
  formatValue: (value: number) => string;
  /** Read out in place of the plot. */
  accessibilityLabel: string;
  height?: number;
}

/**
 * Columns for a ToneCard. Opens with the tallest called out; tap or drag
 * along the plot to read any other.
 */
export const Bars = ({ bars, formatValue, accessibilityLabel, height = 116 }: BarsProps) => {
  const { ref, onLayout, width } = useSize();
  const [picked, setPicked] = useState<string | null>(null);
  const peak = useMemo(() => bars.reduce((best, b, i) => (b.value > bars[best].value ? i : best), 0), [bars]);
  const pickedIndex = bars.findIndex(b => b.key === picked);
  const active = pickedIndex >= 0 ? pickedIndex : peak;
  const max = Math.max(1, ...bars.map(b => b.value));
  const slot = bars.length ? width / bars.length : 0;
  const thick = Math.min(22, Math.max(2, slot - 3));

  const pick = (x: number) => {
    if (!slot) return;
    const index = Math.max(0, Math.min(bars.length - 1, Math.floor(x / slot)));
    setPicked(bars[index].key);
  };
  const pickRef = useRef(pick);
  pickRef.current = pick;

  const step = (by: number) => setPicked(bars[Math.max(0, Math.min(bars.length - 1, active + by))].key);

  if (!bars.length) return null;
  const current = bars[active];
  // About five ticks, always counting from the first bar.
  const every = Math.max(1, Math.ceil(bars.length / 6));
  const calloutWidth = 150;
  const calloutLeft = Math.max(0, Math.min(width - calloutWidth, slot * (active + 0.5) - calloutWidth / 2));

  return (
    <View
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={{ text: `${current.title}, ${formatValue(current.value)}` }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={e => step(e.nativeEvent.actionName === 'increment' ? 1 : -1)}
    >
      <View style={styles.calloutRow}>
        {width > 0 ? (
          <View style={[styles.callout, { left: calloutLeft, width: calloutWidth }]}>
            <Text style={styles.calloutText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {current.title} <Text style={styles.calloutValue}>{formatValue(current.value)}</Text>
            </Text>
          </View>
        ) : null}
      </View>
      <View
        ref={ref}
        style={{ height }}
        onLayout={onLayout}
        onStartShouldSetResponder={() => true}
        onMoveShouldSetResponder={() => false}
        onResponderGrant={e => pickRef.current(e.nativeEvent.locationX)}
        onResponderMove={e => pickRef.current(e.nativeEvent.locationX)}
        onResponderTerminationRequest={() => true}
      >
        {width > 0 ? (
          <Svg width={width} height={height} pointerEvents="none">
            {bars.map((bar, i) => {
              const h = bar.value > 0 ? Math.max(4, (bar.value / max) * (height - 4)) : 2;
              const x = slot * i + (slot - thick) / 2;
              const cap = Math.min(4, thick / 2, h);
              return (
                <Path
                  key={bar.key}
                  d={`M${x} ${height}V${height - h + cap}Q${x} ${height - h} ${x + cap} ${height - h}H${x + thick - cap}Q${x + thick} ${height - h} ${x + thick} ${height - h + cap}V${height}Z`}
                  fill="#FFFFFF"
                  fillOpacity={i === active ? 1 : bar.future ? 0.16 : 0.38}
                />
              );
            })}
          </Svg>
        ) : null}
      </View>
      <View style={styles.ticks}>
        {width > 0
          ? bars.map((bar, i) =>
              i % every === 0 ? (
                <Text
                  key={bar.key}
                  style={[styles.tick, { left: Math.max(0, Math.min(width - 40, slot * (i + 0.5) - 20)) }]}
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.1}
                >
                  {bar.tick}
                </Text>
              ) : null
            )
          : null}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  ringLabel: { color: '#FFFFFF', fontSize: 22, fontWeight: '700', letterSpacing: -0.5 },
  ringCaption: { color: ON_TONE.soft, fontSize: 12.5, maxWidth: 74 },
  calloutRow: { height: 32, marginBottom: 8 },
  callout: {
    position: 'absolute',
    height: 30,
    borderRadius: 15,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  calloutText: { color: '#3B0A30', fontSize: 13.5 },
  calloutValue: { fontWeight: '700' },
  ticks: { height: 18, marginTop: 8 },
  tick: { position: 'absolute', width: 40, textAlign: 'center', color: ON_TONE.soft, fontSize: 12.5 },
});
