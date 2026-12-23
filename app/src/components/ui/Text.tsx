import React, { createContext, useContext } from 'react';
import {
  StyleSheet,
  Text as RNText,
  TextInput as RNTextInput,
  TextInputProps,
  TextProps,
  TextStyle,
} from 'react-native';
import { FONT, faceForWeight } from '../../theme/fonts';

const Nested = createContext(false);

/** Swaps fontWeight for the bundled face of that weight. */
const withFace = (style: TextProps['style'], inherit: boolean): TextStyle => {
  const { fontWeight, fontStyle, ...rest } = (StyleSheet.flatten(style) || {}) as TextStyle;
  if (rest.fontFamily) return { ...rest, fontWeight, fontStyle };
  // Inside another Text, no weight of its own means the parent's.
  if (inherit && fontWeight === undefined) return rest;
  return { ...rest, fontFamily: faceForWeight(fontWeight) };
};

/** React Native's Text in the app's typeface. Use this one everywhere. */
export const Text = ({ style, ...props }: TextProps) => {
  const nested = useContext(Nested);
  const text = <RNText {...props} style={withFace(style, nested)} />;
  return nested ? text : <Nested.Provider value={true}>{text}</Nested.Provider>;
};

/** The light italic line under a headline. */
export const SerifText = ({ style, ...props }: TextProps) => (
  <Text {...props} style={[style, { fontFamily: FONT.serif }]} />
);

export const TextInput = ({ style, ...props }: TextInputProps) => (
  <RNTextInput {...props} style={withFace(style, false)} />
);
