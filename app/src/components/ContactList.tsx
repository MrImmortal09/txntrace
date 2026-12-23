import React, { useEffect, useState } from 'react';
import { FlatList, StyleSheet, TouchableOpacity, View } from 'react-native';
import { Contact } from 'react-native-contacts';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { contactName, useDeviceContacts } from '../services/deviceContacts';
import { useTheme } from '../theme/ThemeProvider';
import ContactListEmpty, { LimitedContactsNote } from './ContactListEmpty';
import { Avatar, Icon, Input, Tag, Text } from './ui';

export interface SplitShare {
  id: string;
  name: string;
  amountOwed: number;
}

interface Props {
  /** From useDeviceContacts, in the order to show them. */
  source: ReturnType<typeof useDeviceContacts>;
  onPress: (contact: Contact) => void;
  /** Contacts split with before, tagged "Recent". */
  recency?: Record<string, string>;
  /** Given for a split: ticks the people picked and shows each one's share. */
  shares?: SplitShare[];
  onShareChange?: (id: string, amount: number) => void;
}

/** Holds the typed text, so a half-typed "12." isn't turned into "12". */
const ShareInput = ({ name, amount, onChange }: { name: string; amount: number; onChange: (amount: number) => void }) => {
  const [text, setText] = useState(String(amount || ''));
  useEffect(() => {
    // Only when the amount changed from outside, as when the split is redone.
    setText(current => (Number(current) === amount ? current : String(amount || '')));
  }, [amount]);
  return (
    <Input
      style={styles.shareInput}
      keyboardType="decimal-pad"
      value={text}
      onChangeText={value => {
        const clean = value.replace(/[^0-9.]/g, '');
        if (isNaN(Number(clean))) return;
        setText(clean);
        onChange(Number(clean));
      }}
      accessibilityLabel={`${name}’s share in rupees`}
    />
  );
};

/** Searchable phone contacts, for picking one person or several to split with. */
const ContactList = ({ source, onPress, recency, shares, onShareChange }: Props) => {
  const { colors } = useTheme();
  const { bottom } = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const { contacts, allowed, limited, failed, retry } = source;

  const filtered = query
    ? contacts.filter(c => contactName(c).toLowerCase().includes(query.toLowerCase()))
    : contacts;

  return (
    <>
      <View style={styles.search}>
        <Input
          placeholder="Search contacts"
          accessibilityLabel="Search contacts"
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
        />
      </View>
      <FlatList
        data={filtered}
        keyExtractor={item => item.recordID}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ paddingHorizontal: 18, paddingBottom: bottom + 24 }}
        extraData={shares}
        renderItem={({ item }) => {
          const name = contactName(item);
          const share = shares?.find(s => s.id === item.recordID);
          return (
            <View style={[styles.row, { borderBottomColor: colors.border }]}>
              <TouchableOpacity
                style={styles.person}
                onPress={() => onPress(item)}
                activeOpacity={0.7}
                accessibilityRole={shares ? 'checkbox' : 'button'}
                accessibilityState={shares ? { checked: !!share } : undefined}
                accessibilityLabel={name}
              >
                <Avatar name={name} size={40} />
                <Text style={[styles.name, { color: colors.text }]} numberOfLines={1}>{name}</Text>
                {recency?.[item.recordID] && !share ? <Tag label="Recent" /> : null}
                {shares ? (
                  <View
                    style={[
                      styles.tick,
                      share
                        ? { backgroundColor: colors.primary, borderColor: colors.primary }
                        : { borderColor: colors.textSecondary },
                    ]}
                  >
                    {share ? <Icon name="check" color={colors.onPrimary} size={15} strokeWidth={3} /> : null}
                  </View>
                ) : null}
              </TouchableOpacity>
              {share ? (
                <View style={styles.share}>
                  <Text style={[styles.rupee, { color: colors.textSecondary }]}>₹</Text>
                  <ShareInput
                    name={name}
                    amount={share.amountOwed}
                    onChange={amount => onShareChange?.(item.recordID, amount)}
                  />
                </View>
              ) : null}
            </View>
          );
        }}
        ListHeaderComponent={<LimitedContactsNote limited={limited && contacts.length > 0} />}
        ListEmptyComponent={
          <ContactListEmpty
            allowed={allowed}
            limited={limited}
            failed={failed}
            search={contacts.length > 0 ? query : undefined}
            onRetry={retry}
          />
        }
      />
    </>
  );
};

const styles = StyleSheet.create({
  search: { paddingHorizontal: 18, paddingBottom: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, borderBottomWidth: 1, minHeight: 64 },
  person: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  name: { flex: 1, fontSize: 16, fontWeight: '600' },
  tick: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  share: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  rupee: { fontSize: 16, fontWeight: '600' },
  shareInput: { width: 92, minHeight: 42, paddingVertical: 6, textAlign: 'right' },
});

export default ContactList;
