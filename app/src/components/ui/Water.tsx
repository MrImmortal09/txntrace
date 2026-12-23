import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';
import { useReduceMotion } from './useReduceMotion';
import { useSize } from './useSize';

const CREST = 14;
// Fixed so they don't jump on every render. x and y are shares of the water.
const BUBBLES = [
  { x: 0.08, y: 0.3, r: 3 },
  { x: 0.2, y: 0.72, r: 5 },
  { x: 0.33, y: 0.2, r: 2.5 },
  { x: 0.41, y: 0.86, r: 4 },
  { x: 0.55, y: 0.42, r: 5.5 },
  { x: 0.63, y: 0.78, r: 2.5 },
  { x: 0.74, y: 0.26, r: 4 },
  { x: 0.86, y: 0.62, r: 3 },
  { x: 0.94, y: 0.36, r: 2.5 },
];

/** Two waves side by side, so sliding left by one width loops cleanly. */
const wavePath = (width: number, height: number, flip: boolean) => {
  const q = width / 4;
  const up = flip ? CREST : 0;
  const down = flip ? 0 : CREST;
  let d = `M0 ${CREST / 2}`;
  for (let i = 0; i < 2; i++) {
    const x = i * width;
    d += ` Q${x + q} ${up} ${x + 2 * q} ${CREST / 2} Q${x + 3 * q} ${down} ${x + width} ${CREST / 2}`;
  }
  return `${d} V${height} H0 Z`;
};

const Wave = ({ width, height, flip, duration, still, children }: {
  width: number;
  height: number;
  flip: boolean;
  duration: number;
  still: boolean;
  children: (path: string) => React.ReactNode;
}) => {
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(slide, { toValue: 1, duration, easing: Easing.linear, useNativeDriver: true })
    );
    loop.start();
    return () => {
      loop.stop();
      slide.setValue(0);
    };
  }, [slide, duration, still]);

  const translateX = slide.interpolate({ inputRange: [0, 1], outputRange: flip ? [-width, 0] : [0, -width] });
  return (
    <Animated.View style={[styles.wave, { width: width * 2, height, transform: [{ translateX }] }]}>
      <Svg width={width * 2} height={height}>{children(wavePath(width, height, flip))}</Svg>
    </Animated.View>
  );
};

/** Fills a card from the bottom to `level` (0 to 1). Decorative; say the number too. */
export const Water = ({ level }: { level: number }) => {
  const { ref, onLayout, ...size } = useSize();
  const still = useReduceMotion();
  const share = Math.max(0, Math.min(1, level || 0));
  const width = Math.ceil(size.width);
  // Even an empty card keeps a little water, and a full one a little sky.
  const height = Math.round(size.height * (0.12 + share * 0.74));

  return (
    <View
      ref={ref}
      style={StyleSheet.absoluteFill}
      onLayout={onLayout}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {width > 0 ? (
        <>
          <Wave width={width} height={height + 6} flip duration={11000} still={still}>
            {d => <Path d={d} fill="rgba(96, 140, 255, 0.35)" />}
          </Wave>
          <Wave width={width} height={height} flip={false} duration={8000} still={still}>
            {d => (
              <>
                <Defs>
                  <LinearGradient id="water" x1="0" y1="0" x2="0" y2="1">
                    <Stop offset="0" stopColor="#2F5CE6" />
                    <Stop offset="1" stopColor="#1B2CA6" />
                  </LinearGradient>
                </Defs>
                <Path d={d} fill="url(#water)" />
              </>
            )}
          </Wave>
          <Svg width={width} height={height} style={styles.wave}>
            {BUBBLES.map((b, i) => (
              <Circle key={i} cx={b.x * width} cy={CREST * 1.6 + b.y * (height - CREST * 2)} r={b.r} fill="rgba(255, 255, 255, 0.16)" />
            ))}
          </Svg>
        </>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  wave: { position: 'absolute', left: 0, bottom: 0 },
});
