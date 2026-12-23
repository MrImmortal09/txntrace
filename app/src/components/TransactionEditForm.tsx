import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, View } from 'react-native';
import { Category, loadCategories, updateTransactionDetails } from '../services/transactionEdits';
import { categoryLook } from '../constants/categories';
import type { TransactionRow } from './TransactionDetailModal';
import { Chip, Field, FieldLabel, Pill } from './ui';

interface Props {
  transaction: TransactionRow;
  onCancel: () => void;
  onSaved: (updated: TransactionRow) => void;
  /** Whether anything differs from what's saved, so closing can ask first. */
  onDirtyChange?: (dirty: boolean) => void;
}

// Older rows may hold a category's name rather than its id.
const matches = (stored: string | null, category: Category) =>
  !!stored && (stored === category.id || stored.toLowerCase() === category.name.toLowerCase());

/** Category and note for a spend that's already been cleared, shown inside the detail sheet. */
const TransactionEditForm = ({ transaction, onCancel, onSaved, onDirtyChange }: Props) => {
  const [categories, setCategories] = useState<Category[]>([]);
  // Starts as what's saved, so a Save before the list loads (or if it fails
  // to) can't wipe the category.
  const [saved, setSaved] = useState(transaction.category);
  const [category, setCategory] = useState(transaction.category);
  const [note, setNote] = useState(transaction.note ?? '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    loadCategories()
      .then(list => {
        setCategories(list);
        // Point at the chip's id even when the row holds the category's name.
        const id = list.find(c => matches(transaction.category, c))?.id ?? transaction.category;
        setSaved(id);
        setCategory(current => (current === transaction.category ? id : current));
      })
      .catch(e => console.error('Failed to load categories:', e));
  }, [transaction.category]);

  const dirty = category !== saved || note.trim() !== (transaction.note ?? '').trim();
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const save = async () => {
    setSaving(true);
    const fields = { category, note: note.trim() || null };
    try {
      await updateTransactionDetails(transaction.id, fields);
      onSaved({ ...transaction, ...fields });
    } catch (e: any) {
      console.error('Failed to save transaction edits:', e);
      Alert.alert('Couldn’t save', e?.message || 'Your changes weren’t saved. Try again.');
      setSaving(false);
    }
  };

  return (
    <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <FieldLabel>Category</FieldLabel>
      <View style={styles.chips}>
        {categories.map(c => {
          const look = categoryLook(c.name);
          return (
            <Chip
              key={c.id}
              label={c.name}
              icon={look.icon}
              iconColor={look.color}
              selected={category === c.id}
              // Tapping the picked one again clears it back to Other.
              onPress={() => setCategory(category === c.id ? null : c.id)}
            />
          );
        })}
      </View>

      <Field label="Note" value={note} onChangeText={setNote} placeholder="What was this for?" multiline />

      <View style={styles.buttons}>
        <Pill style={styles.button} label="Cancel" kind="soft" onPress={onCancel} disabled={saving} />
        <Pill style={styles.button} label="Save" onPress={save} busy={saving} />
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  buttons: { flexDirection: 'row', gap: 10 },
  button: { flex: 1 },
});

export default TransactionEditForm;
