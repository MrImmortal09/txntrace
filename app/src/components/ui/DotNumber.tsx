import React, { useMemo } from 'react';
import Svg, { Path } from 'react-native-svg';
import { View } from 'react-native';

/**
 * Headline amounts as a dot-matrix display. Drawn here rather than set in a
 * dotted font because none of the free ones has a ₹.
 */
const GLYPHS: Record<string, string[]> = {
  '0': ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
  '1': ['..#..', '.##..', '#.#..', '..#..', '..#..', '..#..', '#####'],
  '2': ['.###.', '#...#', '....#', '...#.', '..#..', '.#...', '#####'],
  '3': ['#####', '....#', '...#.', '..##.', '....#', '#...#', '.###.'],
  '4': ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.', '...#.'],
  '5': ['#####', '#....', '####.', '....#', '....#', '#...#', '.###.'],
  '6': ['.###.', '#....', '#....', '####.', '#...#', '#...#', '.###.'],
  '7': ['#####', '....#', '...#.', '..#..', '..#..', '.#...', '.#...'],
  '8': ['.###.', '#...#', '#...#', '.###.', '#...#', '#...#', '.###.'],
  '9': ['.###.', '#...#', '#...#', '.####', '....#', '....#', '.###.'],
  '₹': ['#####', '...#.', '#####', '...#.', '###..', '.#...', '..##.'],
  ',': ['..', '..', '..', '..', '..', '.#', '.#', '#.'],
  '.': ['.', '.', '.', '.', '.', '.', '#'],
  '-': ['...', '...', '...', '###', '...', '...', '...'],
  '%': ['#...#', '#..#.', '...#.', '..#..', '.#...', '.#..#', '#...#'],
  ' ': ['..', '..', '..', '..', '..', '..', '..'],
};

const ROWS = 8; // Seven for the figure, one for the comma's tail.

interface Props {
  value: string;
  color: string;
  /** Distance between dots. */
  pitch?: number;
  /** Shrinks the dots so a long amount still fits. */
  maxWidth?: number;
}

export const DotNumber = ({ value, color, pitch = 6.6, maxWidth }: Props) => {
  const { d, cols } = useMemo(() => {
    const r = 0.47;
    let x = 0;
    let path = '';
    for (const char of value) {
      const glyph = GLYPHS[char];
      if (!glyph) continue;
      glyph.forEach((row, y) => {
        for (let i = 0; i < row.length; i++) {
          if (row[i] !== '#') continue;
          path += `M${x + i + 0.5 - r} ${y + 0.5}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
        }
      });
      x += glyph[0].length + 1;
    }
    return { d: path, cols: Math.max(1, x - 1) };
  }, [value]);

  const size = maxWidth ? Math.min(pitch, maxWidth / cols) : pitch;
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={value}>
      <Svg width={cols * size} height={ROWS * size} viewBox={`0 0 ${cols} ${ROWS}`}>
        <Path d={d} fill={color} />
      </Svg>
    </View>
  );
};
