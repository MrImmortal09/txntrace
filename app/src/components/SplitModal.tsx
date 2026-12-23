import React, { useEffect, useState } from 'react';
import { Contact } from 'react-native-contacts';
import { db } from '../db/schema';
import { createSplit, loadSplitRecency } from '../services/settlements';
import { contactName, sortByRecentSplit, useDeviceContacts } from '../services/deviceContacts';
import { formatMoney } from '../utils/format';
import ContactList, { SplitShare } from './ContactList';
import { Pill, SheetPage } from './ui';

interface Props {
  visible: boolean;
  transactionId: string;
  amount: number;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Used by the Review list's per-row "Split" action. Commits immediately on
 * Done (splits saved, transaction marked reviewed) — unlike ReviewScreen's
 * own split sheet, which defers the write until the whole card is
 * swiped so category/note/splits land together. Kept separate rather than
 * shared since those are genuinely different commit semantics, not just
 * duplicated code.
 */
const SplitModal = ({ visible, transactionId, amount, onClose, onSaved }: Props) => {
  const source = useDeviceContacts(visible);
  const [recency, setRecency] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<SplitShare[]>([]);

  useEffect(() => {
    if (!visible) return;
    loadSplitRecency()
      .then(setRecency)
      .catch(error => console.error('Failed to load contact recency:', error));
  }, [visible]);

  const toggleContact = (contact: Contact) => {
    const exists = selected.find(c => c.id === contact.recordID);
    let next: SplitShare[];
    if (exists) {
      next = selected.filter(c => c.id !== contact.recordID);
    } else {
      next = [...selected, { id: contact.recordID, name: contactName(contact), amountOwed: 0 }];
    }
    if (next.length > 0) {
      // Divided only among selected contacts — not assuming the payer is
      // also part of the split. Add yourself (you're in your own Contacts)
      // if this expense should include you too.
      const splitAmount = amount / next.length;
      next = next.map(c => ({ ...c, amountOwed: Number(splitAmount.toFixed(2)) }));
    }
    setSelected(next);
  };

  const handleDone = async () => {
    try {
      for (const split of selected) {
        await createSplit(transactionId, split.id, split.name, split.amountOwed);
      }
      await db.execute('UPDATE transactions SET reviewed = 1, updated_at = ? WHERE id = ?', [
        new Date().toISOString(),
        transactionId,
      ]);
    } catch (error) {
      console.error('Failed to save split:', error);
    }
    setSelected([]);
    onSaved();
  };

  return (
    <SheetPage
      visible={visible}
      title={`Split ${formatMoney(amount)}`}
      note="Divided equally between the people you pick. Add yourself to keep a share."
      onClose={() => {
        setSelected([]);
        onClose();
      }}
      closeLabel="Cancel"
      footer={
        <Pill
          style={{ flex: 1 }}
          label={
            selected.length === 0 ? 'Pick who to split with' : `Split with ${selected.length} ${selected.length === 1 ? 'person' : 'people'}`
          }
          onPress={handleDone}
          disabled={selected.length === 0}
        />
      }
    >
      <ContactList
        source={{ ...source, contacts: sortByRecentSplit(source.contacts, recency) }}
        recency={recency}
        shares={selected}
        onPress={toggleContact}
        onShareChange={(id, amountOwed) => setSelected(prev => prev.map(c => (c.id === id ? { ...c, amountOwed } : c)))}
      />
    </SheetPage>
  );
};

export default SplitModal;
