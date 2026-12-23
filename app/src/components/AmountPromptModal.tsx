import React, { useEffect, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { Dialog, Field, Pill, SheetHead } from './ui';

interface Props {
  visible: boolean;
  title: string;
  message?: string;
  label: string;
  initialValue?: number | null;
  submitLabel?: string;
  /** Shows a "Clear" action that submits null (e.g. drop a manual override). */
  clearLabel?: string;
  /** If set, tapping Clear asks for confirmation with this message first (e.g. when clearing deletes logged data rather than just reverting to an estimate). */
  confirmClear?: string;
  /** null only ever arrives via the Clear button (only shown when clearLabel is set) — Save always sends a valid number. */
  onSubmit: (value: number | null) => void;
  onClose: () => void;
}

/** A one-number prompt — Alert.prompt is iOS-only, and this app ships on Android too. */
const AmountPromptModal = ({
  visible,
  title,
  message,
  label,
  initialValue,
  submitLabel = 'Save',
  clearLabel,
  confirmClear,
  onSubmit,
  onClose,
}: Props) => {
  const [value, setValue] = useState('');

  useEffect(() => {
    if (visible) setValue(initialValue !== null && initialValue !== undefined ? String(Math.round(initialValue * 100) / 100) : '');
  }, [visible, initialValue]);

  const parsed = parseFloat(value.replace(/,/g, ''));
  const valid = !isNaN(parsed) && parsed >= 0;

  const handleClear = () => {
    if (!confirmClear) return onSubmit(null);
    Alert.alert(clearLabel || 'Clear', confirmClear, [
      { text: 'Cancel', style: 'cancel' },
      { text: clearLabel || 'Clear', style: 'destructive', onPress: () => onSubmit(null) },
    ]);
  };

  return (
    <Dialog visible={visible} onClose={onClose}>
      <SheetHead title={title} note={message} onClose={onClose} closeLabel="Cancel" />
      <Field
        label={label}
        placeholder="0"
        keyboardType="decimal-pad"
        value={value}
        onChangeText={setValue}
        autoFocus
      />
      <View style={styles.actions}>
        {clearLabel ? (
          <Pill style={styles.action} label={clearLabel} kind="danger" onPress={handleClear} />
        ) : (
          <Pill style={styles.action} label="Cancel" kind="soft" onPress={onClose} />
        )}
        <Pill style={styles.action} label={submitLabel} onPress={() => valid && onSubmit(parsed)} disabled={!valid} />
      </View>
    </Dialog>
  );
};

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  action: { flex: 1, paddingHorizontal: 12 },
});

export default AmountPromptModal;
