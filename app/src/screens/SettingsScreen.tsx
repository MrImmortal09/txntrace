import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Linking, Platform, StyleSheet, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import SharedSMSStore from 'shared-sms-store';
import { db } from '../db/schema';
import {
  syncFromServer,
  syncCardsFromServer,
  syncFriendsToServer,
  syncSplitsFromServer,
  syncSplitsToServer,
  syncSettlementsToServer,
  syncSettlementsFromServer,
  checkServerBackupStatus,
  backupLocalToServer,
  restoreFromServer,
  getAuthToken,
  deleteServerAccount,
  PRIVACY_POLICY_URL,
  SOURCE_CODE_URL,
} from '../services/webSync';
import { reparseStoredMessages, sortStoredMessages } from '../services/reparseMessages';
import { checkForAppUpdate, useUpdateStatus } from '../services/playStoreUpdate';
import { useTheme } from '../theme/ThemeProvider';
import { OTPLoginModal } from '../components/OTPLoginModal';
import SmsAccessBanner from '../components/SmsAccessBanner';
import { useShowTutorial } from '../components/onboarding/TutorialContext';
import { useResetApp } from '../components/AppResetContext';
import { useReviewQueue } from '../services/reviewQueue';
import { CardHead, GlassCard, Headline, Icon, ListRow, Pill, ScrollScreen, Segmented, Tag, Text, TopBar } from '../components/ui';
import { APP_NAME, APP_NAME_FULL } from '../constants/appName';
import { formatDayTime } from '../utils/format';

// The SMS filter extension isn't embedded in the app, so its setup steps stay
// hidden until it ships again. App Review turns away a build whose instructions
// point at something it doesn't have.
const SHOW_SMS_FILTER_SETUP = false;

const THEMES: { value: 'system' | 'light' | 'dark'; label: string; accessibilityLabel: string }[] = [
  { value: 'system', label: 'Match phone', accessibilityLabel: 'Match the phone’s light or dark mode' },
  { value: 'light', label: 'Light', accessibilityLabel: 'Always light' },
  { value: 'dark', label: 'Dark', accessibilityLabel: 'Always dark' },
];

const AUTOMATION_STEPS = [
  'Open Shortcuts and go to the Automation tab.',
  'Tap +, then Message.',
  'Leave Sender and Message empty to catch every bank.',
  'Turn on Run Immediately and turn off Notify When Run.',
  'Add the action “Save Transaction SMS”.',
  'Set its Message field to Shortcut Input.',
  'To save places too, tap the arrow (›) on the action and set Location or Coordinates.',
];

const FILTER_STEPS = [
  'Open the Settings app.',
  'Go to Messages.',
  'Tap Unknown & Spam.',
  'Turn on TxnTraceSMSFilter under SMS Filtering.',
];

const tally = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const listOf = (parts: string[]) =>
  parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];

interface Outcome {
  ok: boolean;
  text: string;
}

/** How the last thing tapped in a card turned out. */
const OutcomeNote = ({ outcome }: { outcome: Outcome | null }) => {
  const { colors } = useTheme();
  if (!outcome) return null;
  const ink = outcome.ok ? colors.success : colors.danger;
  return (
    <View style={[styles.outcome, { backgroundColor: ink + '1A' }]} accessibilityLiveRegion="polite">
      <Icon name={outcome.ok ? 'check' : 'triangle-alert'} color={ink} size={17} strokeWidth={2.4} />
      <Text style={[styles.outcomeText, { color: colors.text }]}>{outcome.text}</Text>
    </View>
  );
};

const Steps = ({ steps }: { steps: string[] }) => {
  const { colors } = useTheme();
  return (
    <View style={styles.steps}>
      {steps.map((step, i) => (
        <View key={step} style={styles.step}>
          <View style={[styles.stepNumber, { backgroundColor: colors.primary }]}>
            <Text style={[styles.stepNumberText, { color: colors.onPrimary }]} maxFontSizeMultiplier={1.2}>{i + 1}</Text>
          </View>
          <Text style={[styles.stepText, { color: colors.text }]}>{step}</Text>
        </View>
      ))}
    </View>
  );
};

// Subscribes on its own so download progress doesn't re-render the whole screen
const UpdateRow = () => {
  const status = useUpdateStatus();
  const [checking, setChecking] = useState(false);
  const note =
    status.phase === 'ready'
      ? 'Downloaded. It installs when your phone is idle.'
      : status.phase === 'downloading'
        ? `Downloading${status.percent != null ? ` (${status.percent}%)` : ''}…`
        : 'Updates install by themselves when your phone is idle.';
  const check = async () => {
    setChecking(true);
    try {
      await checkForAppUpdate({ manual: true });
    } finally {
      setChecking(false);
    }
  };
  return <ListRow icon="refresh-cw" title="Check for updates" note={note} onPress={check} busy={checking} right={null} divided />;
};

const SettingsScreen = () => {
  const navigation = useNavigation<any>();
  const { colors, themePreference, setThemePreference } = useTheme();
  const [debugLog, setDebugLog] = useState<string[]>([]);
  // When the Shortcuts automation last handed over an SMS: 'never', or null
  // while that isn't known.
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [stepsOpen, setStepsOpen] = useState<boolean | null>(null);
  const [syncStep, setSyncStep] = useState('');
  const [syncOutcome, setSyncOutcome] = useState<Outcome | null>(null);
  const [reparseOutcome, setReparseOutcome] = useState<Outcome | null>(null);
  const [reparsing, setReparsing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [pendingAction, setPendingAction] = useState<'sync' | 'backup' | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const showTutorial = useShowTutorial();
  const resetApp = useResetApp();
  const { refresh: refreshQueue } = useReviewQueue();

  useEffect(() => {
    getAuthToken().then(token => setSignedIn(!!token)).catch(() => {});
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'ios') return;
      SharedSMSStore.getIngestStats()
        .then(stats => setLastRun(stats.shortcutLastRun))
        .catch(() => setLastRun(null));
    }, [])
  );

  const openPrivacyPolicy = () => {
    Linking.openURL(PRIVACY_POLICY_URL).catch(() => {
      Alert.alert('Could not open the privacy policy', `It’s at ${PRIVACY_POLICY_URL}`);
    });
  };

  const openSourceCode = () => {
    Linking.openURL(SOURCE_CODE_URL).catch(() => {
      Alert.alert('Could not open GitHub', `It’s at ${SOURCE_CODE_URL}`);
    });
  };

  const openShortcuts = () => {
    Linking.openURL('shortcuts://').catch(() => {
      Alert.alert('Could not open Shortcuts', 'Open it from your Home Screen instead.');
    });
  };

  const openMessagesSettings = () => {
    if (Platform.OS === 'ios') {
      Linking.openURL('App-Prefs:root=MESSAGES').catch(() => {
        Linking.openSettings();
      });
    }
  };

  const log = (msg: string) => {
    console.log('[TxnTrace Debug]', msg);
    setDebugLog(prev => [`[${new Date().toLocaleTimeString()}] ${msg}`, ...prev]);
  };

  const runDiagnostics = async () => {
    setDebugLog([]);
    log('--- Starting diagnostics ---');

    if (Platform.OS === 'ios') {
      // Step 1: Write/read test to confirm App Group works from main app
      try {
        const result = await SharedSMSStore.writeTestValue();
        log(`App Group write/read: ${result} ✅`);
      } catch (e: any) {
        log(`App Group FAILED ❌: ${e.message}`);
      }

      // Step 2: Per-path ingestion health
      try {
        const stats = await SharedSMSStore.getIngestStats();
        log(`Shortcut last ran: ${stats.shortcutLastRun}`);
        log(`Pending from Shortcut: ${stats.pendingFromShortcut}`);
        log(`Extension last ran: ${stats.extensionLastRun}`);
        log(`Pending from Extension: ${stats.pendingFromExtension}`);
        log(`Inbox file exists: ${stats.inboxExists ? 'yes ✅' : 'no'}`);
        if (stats.shortcutLastRun === 'never') {
          log('→ Automation has never fired. Check the steps under Bank messages.');
        }
      } catch (e: any) {
        log(`getIngestStats FAILED: ${e.message}`);
      }

      // Step 3: Peek at messages WITHOUT clearing them
      try {
        const messages = await SharedSMSStore.peekMessages();
        if (!Array.isArray(messages)) {
          log(`Messages in store: NOT AN ARRAY (${JSON.stringify(messages)})`);
        } else if (messages.length === 0) {
          log('Messages in store: none pending — nothing waiting to be drained.');
        } else {
          log(`Messages in store: ${messages.length} pending`);
          messages.forEach((m: any, i: number) => {
            log(`  [${i}] source=${m.source ?? 'unknown'} sender=${m.sender || '(none)'} at=${m.receivedAt || '?'}`);
            log(`      "${(m.body || '').slice(0, 140)}${(m.body || '').length > 140 ? '…' : ''}"`);
          });
        }
      } catch (e: any) {
        log(`peekMessages FAILED: ${e.message}`);
      }
    }

    // Step 4: Check DB
    try {
      const res = await db.execute('SELECT COUNT(*) as count FROM transactions');
      const rows: any = res.rows;
      const arr = rows?._array || rows || [];
      log(`Transactions in DB: ${arr[0]?.count ?? 'unknown'}`);
    } catch (e: any) {
      log(`DB check FAILED: ${e.message}`);
    }

    log('--- Diagnostics done ---');
  };

  const handleSync = async () => {
    const token = await getAuthToken();
    if (!token) {
      setPendingAction('sync');
      setShowLoginModal(true);
      return;
    }
    
    // Each step shows on the row and in the log, so a sync that stalls shows where.
    const step = (text: string) => {
      setSyncStep(`${text}…`);
      log(`Sync: ${text.toLowerCase()}…`);
    };
    setSyncing(true);
    setSyncOutcome(null);
    try {
      step('Getting transactions');
      const { imported } = await syncFromServer();
      step('Getting cards');
      const { count } = await syncCardsFromServer();

      // Friends only push one way (phone -> server): the names already in
      // splits and payments, never the rest of the phone's contacts.
      let contactsMsg = '';
      try {
        step('Sending friends’ names');
        const { count: friendCount } = await syncFriendsToServer();
        contactsMsg = `, ${friendCount} friend(s) pushed`;
      } catch (e: any) {
        log(`Friend push skipped: ${e.message}`);
      }

      // Pushed up before pulling down, so the web's Friends page reflects
      // splits/settlements from SMS-matching and the app's own manual-
      // expense flow, not just whatever was created directly on the web.
      step('Sending splits and payments');
      const { count: splitsPushed } = await syncSplitsToServer();
      const { count: settlementsPushed } = await syncSettlementsToServer();
      step('Getting splits and payments');
      const { imported: splitsImported } = await syncSplitsFromServer();
      const { imported: settlementsImported } = await syncSettlementsFromServer();
      log(
        `Synced from web ✅ — ${imported} new transaction(s), ${count} card(s)/account(s)${contactsMsg}, ` +
          `${splitsImported} new split(s), ${settlementsImported} new settlement(s), ` +
          `${splitsPushed} split(s) + ${settlementsPushed} settlement(s) pushed.`
      );
      // Statements imported on the web, or rows from another phone, may hold some.
      await sortStoredMessages().catch(e => log(`Sorting skipped: ${e.message}`));
      setSyncOutcome({
        ok: true,
        text:
          `In step with the web. New here: ${listOf([
            tally(imported, 'transaction'),
            tally(splitsImported, 'split'),
            tally(settlementsImported, 'payment'),
          ])}. ` + `Sent: ${listOf([tally(splitsPushed, 'split'), tally(settlementsPushed, 'payment')])}.`,
      });
    } catch (e: any) {
      log(`Sync FAILED ❌: ${e.message}`);
      setSyncOutcome({ ok: false, text: `Sync didn’t finish. ${e.message || ''}`.trim() });
    } finally {
      setSyncing(false);
      refreshQueue();
    }
  };

  const executePullServer = async () => {
    setRestoring(true);
    setSyncOutcome(null);
    try {
      const res = await restoreFromServer();
      // An older backup holds names and kinds as an older version read them.
      await reparseStoredMessages().catch(e => log(`Re-reading skipped: ${e.message}`));
      setSyncOutcome({
        ok: true,
        text: `Restored from the server: ${listOf([
          tally(res.transactions, 'transaction'),
          tally(res.splits, 'split'),
          tally(res.settlements, 'payment'),
          tally(res.cards, 'card'),
        ])}.`,
      });
      log(
        `Server data pulled ✅ — ${res.transactions} txn(s), ${res.splits} split(s), ` +
          `${res.settlements} settlement(s), ${res.cards} card(s)`
      );
    } catch (e: any) {
      setSyncOutcome({ ok: false, text: `Restore didn’t finish. ${e.message || ''}`.trim() });
      log(`Pull server FAILED ❌: ${e.message}`);
    } finally {
      setRestoring(false);
      refreshQueue();
    }
  };

  const executeBackupToServer = async (isOverwrite = true) => {
    setBackingUp(true);
    setSyncOutcome(null);
    try {
      const res = await backupLocalToServer({ overwrite: isOverwrite });

      setSyncOutcome({
        ok: true,
        text: `Backed up ${listOf([
          tally(res.transactions, 'transaction'),
          tally(res.splits, 'split'),
          tally(res.settlements, 'payment'),
          tally(res.cards, 'card'),
        ])}.`,
      });
      log(
        `Backup to server ✅ — ${res.transactions} transaction(s), ${res.splits} split(s), ` +
          `${res.settlements} settlement(s), ${res.cards} card(s)`
      );
    } catch (e: any) {
      setSyncOutcome({ ok: false, text: `Backup didn’t finish. ${e.message || ''}`.trim() });
      log(`Backup FAILED ❌: ${e.message}`);
    } finally {
      setBackingUp(false);
    }
  };

  const handleBackup = async () => {
    const token = await getAuthToken();
    if (!token) {
      setPendingAction('backup');
      setShowLoginModal(true);
      return;
    }

    setBackingUp(true);
    try {
      const status = await checkServerBackupStatus();
      if (status.exists) {
        setBackingUp(false);
        Alert.alert(
          'There’s already a backup',
          `The server has ${listOf([
            tally(status.transactionCount, 'transaction'),
            tally(status.splitCount, 'split'),
            tally(status.settlementCount, 'payment'),
          ])}.\n\nBring that to this phone, or replace it with what’s on this phone?`,
          [
            {
              text: 'Restore to This Phone',
              onPress: () => executePullServer(),
            },
            {
              text: 'Replace the Backup',
              style: 'destructive',
              onPress: () => executeBackupToServer(true),
            },
            {
              text: 'Cancel',
              style: 'cancel',
              onPress: () => setBackingUp(false),
            },
          ],
          { cancelable: true, onDismiss: () => setBackingUp(false) }
        );
      } else {
        await executeBackupToServer(false);
      }
    } catch (e: any) {
      setBackingUp(false);
      setSyncOutcome({ ok: false, text: `Could not check the server for an earlier backup. ${e.message || ''}`.trim() });
      log(`Backup check FAILED ❌: ${e.message}`);
    }
  };

  const confirmResetApp = () => {
    Alert.alert(
      'Reset app?',
      'All your data and transactions on this phone will be deleted: every transaction, friend split and balance, ' +
        'card with its dues and rewards, the SMS log, and your settings. You’ll be signed out of web sync, and the ' +
        `app starts over as if ${APP_NAME} was just installed.\n\n` +
        'Backups already on the server stay there. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Reset',
          style: 'destructive',
          // On success the app starts over and this screen goes with it.
          onPress: async () => {
            try {
              await resetApp();
            } catch (e: any) {
              log(`Reset FAILED: ${e.message}`);
              Alert.alert('Reset failed', e.message || 'Nothing was deleted.');
            }
          },
        },
      ]
    );
  };

  const deleteAccount = async () => {
    setDeletingAccount(true);
    try {
      await deleteServerAccount();
      setSignedIn(false);
      Alert.alert('Account deleted', 'Your account and everything on the server for it are gone.');
      log('Account deleted ✅');
    } catch (e: any) {
      // A rejected sign-in is cleared even though nothing was deleted
      setSignedIn(!!(await getAuthToken().catch(() => null)));
      Alert.alert('Delete failed', e.message || 'Nothing was deleted.');
      log(`Delete account FAILED ❌: ${e.message}`);
    } finally {
      setDeletingAccount(false);
    }
  };

  const confirmDeleteAccount = () => {
    Alert.alert(
      'Delete account?',
      'Your account and everything stored on the server for it will be deleted: transactions with their SMS text, ' +
        'cards, friends’ names, splits and settlements. You’ll be signed out here and on the website.\n\n' +
        'Data on this phone stays. To remove it too, use Reset app. This can’t be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete Account', style: 'destructive', onPress: deleteAccount },
      ]
    );
  };

  const runReparse = async () => {
    setReparsing(true);
    setReparseOutcome(null);
    log('--- Re-parsing stored messages ---');
    try {
      const { updated, matched, sorted } = await reparseStoredMessages();
      log(`Done ✅ — ${updated} transaction(s) corrected, ${matched} newly matched to a friend, ${sorted} sorted.`);
      setReparseOutcome({
        ok: true,
        text:
          updated || matched || sorted
            ? `${listOf([
                ...(updated ? [`${tally(updated, 'transaction')} corrected`] : []),
                ...(matched ? [`${matched} matched to a friend`] : []),
                ...(sorted ? [`${sorted} taken out of Review and spending`] : []),
              ])}.`
            : 'Everything was already right.',
      });
    } catch (e: any) {
      log(`Re-parse FAILED ❌: ${e.message}`);
      setReparseOutcome({ ok: false, text: `That didn’t finish. ${e.message || ''}`.trim() });
    } finally {
      setReparsing(false);
      refreshQueue();
    }
  };

  const isIOS = Platform.OS === 'ios';
  const busy = backingUp || restoring || syncing || deletingAccount;
  const notSetUp = lastRun === 'never';
  // Open on their own until the automation has run once.
  const showSteps = stepsOpen ?? notSetUp;

  return (
    <>
      <ScrollScreen>
        <TopBar onBack={() => navigation.goBack()} />
        <Headline title="Settings" remark={isIOS && notSetUp ? 'One thing left to set up.' : undefined} />

        <SmsAccessBanner />

        <GlassCard>
          <CardHead
            icon="message-square-text"
            title="Bank messages"
            note={
              !isIOS
                ? `${APP_NAME} reads bank SMS as they arrive.`
                : notSetUp
                  ? `iOS doesn’t let apps read messages, so a one-time automation in Shortcuts hands each bank SMS to ${APP_NAME_FULL}. It runs in the background and nothing opens.`
                  : lastRun
                    ? `Last SMS handed over: ${formatDayTime(lastRun)}`
                    : 'A Shortcuts automation hands each bank SMS over in the background.'
            }
            right={
              isIOS && lastRun ? <Tag kind={notSetUp ? 'peach' : 'lime'} label={notSetUp ? 'Not set up' : 'Set up'} /> : undefined
            }
          />
          {isIOS ? (
            <>
              {showSteps ? (
                <View style={[styles.setup, { backgroundColor: colors.field }]}>
                  <Steps steps={AUTOMATION_STEPS} />
                  <Text style={[styles.setupNote, { color: colors.textSecondary }]}>
                    Only messages that arrive after this are picked up. There’s no way to bring in older ones.
                  </Text>
                  <Pill label="Open Shortcuts" trailing="arrow-up-right" onPress={openShortcuts} />
                </View>
              ) : null}
              <ListRow
                icon="smartphone"
                title={showSteps ? 'Hide the setup steps' : 'Show the setup steps'}
                onPress={() => setStepsOpen(!showSteps)}
                right={<Icon name={showSteps ? 'x' : 'chevron-down'} color={colors.textSecondary} size={18} />}
              />
              {SHOW_SMS_FILTER_SETUP ? (
                <View style={[styles.setup, { backgroundColor: colors.field }]}>
                  <Text style={[styles.setupTitle, { color: colors.text }]}>Message filter (backup)</Text>
                  <Text style={[styles.setupNote, { color: colors.textSecondary }]}>
                    Optional. The filter sits in the message delivery path, so it misses less than an automation.
                  </Text>
                  <Steps steps={FILTER_STEPS} />
                  <Pill label="Open Messages settings" kind="soft" onPress={openMessagesSettings} />
                </View>
              ) : null}
            </>
          ) : null}
          <ListRow
            icon="mail"
            title="Message log"
            note="Every bank SMS seen, and whether it could be read"
            onPress={() => navigation.navigate('Logs')}
            divided={isIOS}
          />
          <ListRow
            icon="refresh-cw"
            title="Read saved messages again"
            note={reparsing ? 'Reading…' : 'Corrects old entries after an update'}
            onPress={runReparse}
            right={null}
            busy={reparsing}
            divided
          />
          <OutcomeNote outcome={reparseOutcome} />
        </GlassCard>

        <GlassCard>
          <CardHead icon="check" title="Sorted for you" note="These skip Review. Open one to correct it." />
          <ListRow
            icon="hand-coins"
            title="Salary"
            note="Who pays you, and what came in each month"
            onPress={() => navigation.navigate('Sorted', { kind: 'salary' })}
          />
          <ListRow
            icon="credit-card"
            title="Card bill payments"
            note="Paid from your bank, and not counted as spending"
            onPress={() => navigation.navigate('Sorted', { kind: 'card_payment' })}
            divided
          />
        </GlassCard>

        <GlassCard>
          <CardHead
            icon="cloud"
            title="Backup and sync"
            note="Optional. Your messages and spends stay on this phone until you use one of these."
          />
          <ListRow
            icon="shield-check"
            title="Back up"
            note={restoring ? 'Restoring…' : backingUp ? 'Backing up…' : 'Save a copy on the server, or restore one'}
            onPress={handleBackup}
            right={null}
            busy={backingUp || restoring}
            disabled={busy}
          />
          <ListRow
            icon="link"
            title="Sync with the web app"
            note={syncing ? syncStep : 'Brings statements, cards and splits into step'}
            onPress={handleSync}
            right={null}
            busy={syncing}
            disabled={busy}
            divided
          />
          {signedIn ? (
            <ListRow
              icon="trash-2"
              title="Delete account"
              note={deletingAccount ? 'Deleting…' : 'Removes everything on the server'}
              onPress={confirmDeleteAccount}
              right={null}
              busy={deletingAccount}
              disabled={busy}
              danger
              divided
            />
          ) : null}
          <OutcomeNote outcome={syncOutcome} />
        </GlassCard>

        <GlassCard>
          <CardHead icon="sun-moon" title="Appearance" />
          <Segmented options={THEMES} value={themePreference} onChange={setThemePreference} />
        </GlassCard>

        <GlassCard>
          <CardHead icon="book-open" title="Help" />
          <ListRow icon="lightbulb" title="Take the tour again" note="What each tab is for, with swipes to try" onPress={showTutorial} />
          <ListRow
            icon="lock"
            title="Privacy policy"
            note="What’s kept on this phone, and what goes to the server"
            onPress={openPrivacyPolicy}
            right={<Icon name="arrow-up-right" color={colors.textSecondary} size={18} />}
            divided
          />
          <ListRow
            icon="link"
            title="Source code"
            note="Public on GitHub, free for non-commercial use"
            onPress={openSourceCode}
            right={<Icon name="arrow-up-right" color={colors.textSecondary} size={18} />}
            divided
          />
          {Platform.OS === 'android' ? <UpdateRow /> : null}
        </GlassCard>

        <GlassCard>
          <CardHead icon="bug" title="Troubleshooting" />
          <ListRow
            icon="gauge"
            title="Run diagnostics"
            note="Try this if a bank SMS didn’t show up"
            onPress={runDiagnostics}
            right={null}
          />
          {debugLog.length > 0 ? (
            <View style={[styles.logBox, { backgroundColor: colors.field }]}>
              {debugLog.map((line, i) => (
                <Text key={i} style={[styles.logLine, { color: colors.textSecondary }]}>{line}</Text>
              ))}
            </View>
          ) : null}
          <ListRow
            icon="rotate-ccw"
            title="Reset app"
            note="Deletes everything on this phone"
            onPress={confirmResetApp}
            right={null}
            danger
            divided
          />
        </GlassCard>
      </ScrollScreen>

      <OTPLoginModal
        visible={showLoginModal}
        onClose={() => {
          setShowLoginModal(false);
          setPendingAction(null);
        }}
        onSuccess={() => {
          setShowLoginModal(false);
          setSignedIn(true);
          if (pendingAction === 'backup') {
            setPendingAction(null);
            handleBackup();
          } else {
            setPendingAction(null);
            handleSync();
          }
        }}
      />
    </>
  );
};

const styles = StyleSheet.create({
  setup: { borderRadius: 20, padding: 14, marginBottom: 6 },
  setupTitle: { fontSize: 15.5, fontWeight: '600', marginBottom: 4 },
  setupNote: { fontSize: 13.5, lineHeight: 19, marginBottom: 14 },
  steps: { gap: 11, marginBottom: 14 },
  step: { flexDirection: 'row', gap: 11 },
  stepNumber: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { fontSize: 13, fontWeight: '700' },
  stepText: { flex: 1, fontSize: 15, lineHeight: 21, paddingTop: 1 },
  outcome: { flexDirection: 'row', gap: 10, borderRadius: 16, padding: 12, marginTop: 6 },
  outcomeText: { flex: 1, fontSize: 14, lineHeight: 19 },
  logBox: { borderRadius: 16, padding: 12, marginBottom: 10 },
  logLine: { fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', fontSize: 11, lineHeight: 17 },
});

export default SettingsScreen;
