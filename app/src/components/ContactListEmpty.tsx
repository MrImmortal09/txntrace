import React from 'react';
import { ActivityIndicator, Linking, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { Icon, Pill, Text } from './ui';

interface Props {
  /** From useDeviceContacts: null while access is asked for and the list is read. */
  allowed: boolean | null;
  limited: boolean;
  failed: boolean;
  /** What was typed, when there are contacts but none match it. */
  search?: string;
  /** Asks for access if it's off, then reads the contacts again. */
  onRetry: () => void;
}

/** What a contact list with nobody in it shows: why, and what to do about it. */
const ContactListEmpty = ({ allowed, limited, failed, search, onRetry }: Props) => {
  const { colors } = useTheme();
  if (allowed === null) {
    return (
      <View style={styles.box}>
        <ActivityIndicator color={colors.primary} accessibilityLabel="Loading contacts" />
      </View>
    );
  }

  const message = (text: string) => <Text style={[styles.text, { color: colors.textSecondary }]}>{text}</Text>;
  if (search) return <View style={styles.box}>{message(`No contacts match “${search}”.`)}</View>;

  let text = 'No contacts came through from this phone. If you have some in the Contacts app, import them again.';
  let button = <Pill label="Import contacts again" onPress={onRetry} />;
  if (!allowed) {
    text = 'Contacts access is off, so there’s no one to pick from yet.';
    button = <Pill label="Allow contacts" onPress={onRetry} />;
  } else if (failed) {
    text = 'Your contacts couldn’t be read.';
  } else if (limited) {
    text =
      'You haven’t shared any contacts with TxnTrace. Open Settings, tap Contacts, then choose Full Access ' +
      'or pick who to share.';
    button = <Pill label="Open Settings" icon="settings" onPress={() => Linking.openSettings()} />;
  }
  return (
    <View style={styles.box}>
      <Icon name="users" color={colors.textSecondary} size={30} />
      {message(text)}
      {button}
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
