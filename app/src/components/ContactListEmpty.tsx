import React from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Icon, Pill, Text } from './ui';

interface Props {
  /** From useDeviceContacts: null while access is being asked for. */
  allowed: boolean | null;
  onAllow: () => void;
}

/**
 * What an empty contact list shows: nothing while access is being asked for,
 * a way to allow it if it was refused, and otherwise that nothing matched.
 */
const ContactListEmpty = ({ allowed, onAllow }: Props) => {
  const { colors } = useTheme();
  if (allowed === null) return null;
  if (allowed) {
    return (
      <View style={styles.box}>
        <Text style={[styles.text, { color: colors.textSecondary }]}>No contacts found.</Text>
      </View>
    );
  }
  return (
    <View style={styles.box}>
      <Icon name="users" color={colors.textSecondary} size={30} />
      <Text style={[styles.text, { color: colors.textSecondary }]}>
        Contacts access is off, so there’s no one to pick from yet.
      </Text>
      <Pill label="Allow contacts" onPress={onAllow} />
    </View>
  );
};

/**
 * Shown above the list when iOS shares only some contacts ("Limited Access").
 * The app can't widen that itself, so it says where to.
 */
export const LimitedContactsNote = ({ limited }: { limited: boolean }) => {
  const { colors } = useTheme();
  if (!limited) return null;
  return (
    <View style={[styles.note, { backgroundColor: colors.field }]}>
      <Text style={[styles.noteText, { color: colors.textSecondary }]}>
        TxnTrace can only see the contacts you chose to share. To add more, open Settings, tap Contacts, then
        Edit Selected Contacts, or choose Full Access.
      </Text>
      <Pill label="Open Settings" icon="settings" small style={styles.noteButton} onPress={() => Linking.openSettings()} />
    </View>
  );
};

const styles = StyleSheet.create({
  note: { borderRadius: 18, padding: 14, marginVertical: 8 },
  noteText: { fontSize: 14, lineHeight: 20 },
  noteButton: { alignSelf: 'flex-start', marginTop: 12 },
  box: { alignItems: 'center', gap: 16, marginTop: 48, paddingHorizontal: 24 },
  text: { textAlign: 'center', fontSize: 15.5, lineHeight: 22 },
});

export default ContactListEmpty;
