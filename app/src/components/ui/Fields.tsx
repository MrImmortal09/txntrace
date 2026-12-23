import React, { useState } from 'react';
import { StyleProp, StyleSheet, Switch, TextInputProps, View, ViewStyle } from 'react-native';
import { useTheme } from '../../theme/ThemeProvider';
import { Text, TextInput } from './Text';

/** The app's text box. */
export const Input = ({ style, onFocus, onBlur, ...props }: TextInputProps) => {
  const { colors, isDark } = useTheme();
  const [focused, setFocused] = useState(false);
  return (
    <TextInput
      placeholderTextColor={colors.textSecondary}
      keyboardAppearance={isDark ? 'dark' : 'light'}
      {...props}
      onFocus={e => {
        setFocused(true);
        onFocus?.(e);
      }}
      onBlur={e => {
        setFocused(false);
        onBlur?.(e);
      }}
      style={[
        styles.input,
        props.multiline && styles.multiline,
        { backgroundColor: colors.field, color: colors.text, borderColor: focused ? colors.link : 'transparent' },
        style,
      ]}
    />
  );
};

export const FieldLabel = ({ children }: { children: React.ReactNode }) => {
  const { colors } = useTheme();
  return <Text style={[styles.label, { color: colors.text }]}>{children}</Text>;
};

interface FieldProps extends TextInputProps {
  label: string;
  hint?: string;
  containerStyle?: StyleProp<ViewStyle>;
}

/** An Input with its label above and an optional hint below. */
export const Field = ({ label, hint, containerStyle, ...props }: FieldProps) => {
  const { colors } = useTheme();
  return (
    <View style={[styles.field, containerStyle]}>
      <FieldLabel>{label}</FieldLabel>
      <Input accessibilityLabel={label} {...props} />
      {hint ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{hint}</Text> : null}
    </View>
  );
};

interface ToggleProps {
  label: string;
  hint?: string;
  value: boolean;
  onChange: (value: boolean) => void;
  disabled?: boolean;
}

export const ToggleRow = ({ label, hint, value, onChange, disabled }: ToggleProps) => {
  const { colors } = useTheme();
  return (
    <View style={styles.toggle}>
      <View style={styles.toggleText}>
        <Text style={[styles.toggleLabel, { color: colors.text }]}>{label}</Text>
        {hint ? <Text style={[styles.hint, { color: colors.textSecondary }]}>{hint}</Text> : null}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        trackColor={{ true: colors.accent, false: colors.border }}
        ios_backgroundColor={colors.field}
        accessibilityLabel={label}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  input: { minHeight: 48, borderRadius: 14, borderWidth: 1.5, paddingHorizontal: 14, paddingVertical: 11, fontSize: 16 },
  multiline: { minHeight: 84, textAlignVertical: 'top', lineHeight: 22 },
  field: { marginBottom: 14 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 7 },
  hint: { fontSize: 13, lineHeight: 18, marginTop: 6 },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 6 },
  toggleText: { flex: 1 },
  toggleLabel: { fontSize: 15, fontWeight: '600' },
});
