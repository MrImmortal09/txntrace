import React from 'react';
import { StyleSheet, View } from 'react-native';
import { TONES, ON_TONE, Tone } from '../../theme/colors';
import { Text } from './Text';

const ORDER: Tone[] = ['violet', 'teal', 'blue', 'plum'];

/** Initials on a gradient that stays the same for the same name. */
export const Avatar = ({ name, size = 42 }: { name: string; size?: number }) => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const initials = [words[0], words.length > 1 ? words[words.length - 1] : ''].map(w => Array.from(w || '')[0] || '').join('');
  const tone = ORDER[Array.from(name).reduce((sum, c) => sum + c.charCodeAt(0), 0) % ORDER.length];
  return (
    <View
      style={[
        styles.avatar,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          backgroundColor: TONES[tone].base,
          backgroundImage: TONES[tone].image,
        },
      ]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Text style={[styles.text, { fontSize: size * 0.36 }]} allowFontScaling={false}>
        {initials.toUpperCase() || '?'}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center' },
  text: { color: ON_TONE.text, fontWeight: '700' },
});
