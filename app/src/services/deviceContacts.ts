import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import Contacts, { Contact } from 'react-native-contacts';
import { hasContactsAccess, requestContactsAccess } from './permissions';

interface ContactsRead {
  list: Contact[];
  /** iOS shares only some contacts ("Limited Access"). */
  limited: boolean;
  /** They were allowed but couldn't be read. */
  failed: boolean;
}

const readContacts = async (granted: boolean): Promise<ContactsRead> => {
  if (!granted) return { list: [], limited: false, failed: false };
  let list: Contact[] = [];
  let failed = false;
  try {
    // Pickers show initials; getAll() would save every contact's photo to disk first.
    list = await Contacts.getAllWithoutPhotos();
  } catch (error) {
    console.error('Failed to load contacts:', error);
    failed = true;
  }
  // Separate, so a failed status check only loses the note, never the list.
  let limited = false;
  try {
    limited = (await Contacts.checkPermission()) === 'limited';
  } catch {
    limited = false;
  }
  return { list, limited, failed };
};

export const contactName = (c: Contact) => c.displayName || `${c.givenName || ''} ${c.familyName || ''}`.trim();

/**
 * Most recently split-with first (recency from loadSplitRecency), then
 * alphabetical, so regulars don't get buried in a phone-wide contact list.
 */
export const sortByRecentSplit = (contacts: Contact[], recency: Record<string, string>) =>
  [...contacts].sort((a, b) => {
    const aUsed = recency[a.recordID];
    const bUsed = recency[b.recordID];
    if (aUsed && bUsed) return bUsed.localeCompare(aUsed);
    if (aUsed) return -1;
    if (bUsed) return 1;
    return contactName(a).localeCompare(contactName(b));
  });

/**
 * The phone's contacts for a picker, asked for each time it opens. `allowed`
 * is null until that's answered and the list is read, so the picker shows it's
 * loading rather than the last opening's list or a flash of "access is off".
 * `retry` asks and reads again, for the picker's buttons.
 */
export const useDeviceContacts = (open: boolean) => {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  // iOS "Limited Access": only the contacts the user picked are visible, and
  // the picker can't add more itself, so it points to Settings instead.
  const [limited, setLimited] = useState(false);
  const [failed, setFailed] = useState(false);
  // Only the latest ask may set state; an answer for a picker that has since
  // closed is dropped.
  const latest = useRef(0);
  const loading = useRef(false);

  const show = useCallback((granted: boolean, read: ContactsRead) => {
    setContacts(read.list);
    setAllowed(granted);
    setLimited(read.limited);
    setFailed(read.failed);
  }, []);

  const load = useCallback(async () => {
    const ask = ++latest.current;
    loading.current = true;
    setAllowed(null);
    // Never rejects: a failed request counts as not allowed.
    const granted = await requestContactsAccess();
    const read = await readContacts(granted);
    if (ask !== latest.current) return;
    loading.current = false;
    show(granted, read);
  }, [show]);

  // Back from Settings (where the limited-access note and the refused-access
  // alert send people): show what's shared now. Checks without asking, so a
  // refusal doesn't bring the alert straight back.
  useEffect(() => {
    if (!open) return;
    const sub = AppState.addEventListener('change', async state => {
      // The system's own prompt closing also lands here; load() has that answer.
      if (state !== 'active' || loading.current) return;
      const ask = ++latest.current;
      const granted = await hasContactsAccess();
      const read = await readContacts(granted);
      if (ask === latest.current) show(granted, read);
    });
    return () => sub.remove();
  }, [open, show]);

  useEffect(() => {
    if (!open) {
      latest.current++;
      loading.current = false;
      return;
    }
    setContacts([]);
    load();
  }, [open, load]);

  return { contacts, allowed, limited, failed, retry: load };
};
