import React, { useCallback, useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import DocumentPicker from 'react-native-document-picker';
import { BankId, ParsedTransaction } from '../types';
import { useTheme } from '../theme/ThemeProvider';
import { CardHead, Chip, FieldLabel, GlassCard, Headline, Pill, ScrollScreen, Tag, Text, TopBar } from '../components/ui';
import { formatSigned } from '../utils/format';
import { extractTextFromPdf } from '../utils/PdfExtractor';
import { parseStatement } from '../parsers/statements';
import { CreditCard, loadCreditCards } from '../services/creditCards';
import { PlannedRow, previewStatementImport, saveStatementImport } from '../services/statementImport';
import { formatShortDate } from '../services/rewards/engine';
import { useReviewQueue } from '../services/reviewQueue';

const BANKS: { id: BankId; name: string }[] = [
  { id: 'hdfc', name: 'HDFC Bank' },
  { id: 'icici', name: 'ICICI Bank' },
  { id: 'sbi', name: 'State Bank of India' },
  { id: 'axis', name: 'Axis Bank' },
  { id: 'indusind', name: 'IndusInd Bank' },
  { id: 'yesbank', name: 'Yes Bank' },
  { id: 'idfcfirst', name: 'IDFC First Bank' },
];

/** First word of the bank name ("IDFC", "HDFC") — enough to pre-pick the matching card. */
const bankWord = (name: string | null | undefined) => (name || '').trim().split(/\s+/)[0]?.toLowerCase() || '';

/** iOS-only prompt, which is fine: PDF extraction is only implemented natively on iOS. */
const askPassword = (message: string): Promise<string | null> =>
  new Promise(resolve =>
    Alert.prompt(
      'Statement password',
      message,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
        { text: 'Open', onPress: (value?: string) => resolve(value || null) },
      ],
      'secure-text'
    )
  );

/** Asks for the password until the PDF opens or the user gives up. */
const readPdf = async (uri: string): Promise<string | null> => {
  let password: string | undefined;
  for (;;) {
    try {
      return await extractTextFromPdf(uri, password);
    } catch (e: any) {
      if (e?.code !== 'ERR_PDF_LOCKED' && e?.code !== 'ERR_PDF_PASSWORD') throw e;
      const next = await askPassword(
        e.code === 'ERR_PDF_PASSWORD'
          ? 'That password didn\'t work. Try again.'
          : 'This statement is locked. Banks usually use part of your name plus your date of birth — check the statement email.'
      );
      if (next === null) return null;
      password = next;
    }
  }
};

const StatementsScreen = () => {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const { refresh: refreshQueue } = useReviewQueue();
  const [selectedBank, setSelectedBank] = useState<BankId | null>(null);
  const [cards, setCards] = useState<CreditCard[]>([]);
  // undefined = not chosen yet; null = not a credit card (bank account statement).
  const [cardId, setCardId] = useState<string | null | undefined>(undefined);
  const [plan, setPlan] = useState<PlannedRow[]>([]);
  const [loading, setLoading] = useState(false);

  useFocusEffect(
    useCallback(() => {
      loadCreditCards()
        .then(setCards)
        .catch(e => console.error('Failed to load cards:', e));
    }, [])
  );

  const bankName = BANKS.find(b => b.id === selectedBank)?.name || '';

  const pickBank = (id: BankId) => {
    setSelectedBank(id);
    setPlan([]);
    const word = bankWord(BANKS.find(b => b.id === id)?.name);
    const matching = cards.filter(c => bankWord(c.bank) === word || bankWord(c.name) === word);
    setCardId(matching.length === 1 ? matching[0].id : undefined);
  };

  const handlePickDocument = async () => {
    if (!selectedBank) {
      Alert.alert('Select bank', 'Pick the bank first.');
      return;
    }
    if (cardId === undefined) {
      Alert.alert('Select card', 'Pick which card this statement is for, or "Bank account".');
      return;
    }

    try {
      const res = await DocumentPicker.pickSingle({
        type: [DocumentPicker.types.pdf, DocumentPicker.types.csv, DocumentPicker.types.xls, DocumentPicker.types.xlsx],
        presentationStyle: 'fullScreen',
        // A local copy, so the native PDF reader isn't blocked by the picker's security-scoped URL.
        copyTo: 'cachesDirectory',
      });
      const uri = res.fileCopyUri || res.uri;

      setLoading(true);
      const lowerName = res.name?.toLowerCase() || '';
      const isPdf = lowerName.endsWith('.pdf') || res.type === 'application/pdf';
      const isCsv = lowerName.endsWith('.csv') || res.type === 'text/csv';
      const isXls = lowerName.endsWith('.xls') || lowerName.endsWith('.xlsx');

      let rawText: string | null = '';
      if (isPdf) {
        rawText = await readPdf(uri);
        if (rawText === null) return;
      } else if (isCsv || isXls) {
        const response = await fetch(uri);
        rawText = await response.text();
      } else {
        throw new Error('Unsupported file format');
      }

      const parsed: ParsedTransaction[] = parseStatement(selectedBank, rawText, !!(isCsv || isXls));
      if (parsed.length === 0) {
        Alert.alert('No transactions found', `Couldn't read any transactions from this ${bankName} statement.`);
      }
      setPlan(await previewStatementImport(parsed, cardId, bankName));
    } catch (err) {
      if (!DocumentPicker.isCancel(err)) {
        console.error(err);
        Alert.alert('Error', 'Failed to read the document.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSave = async () => {
    if (cardId === undefined) return;
    try {
      setLoading(true);
      const added = await saveStatementImport(plan, cardId);
      refreshQueue();
      Alert.alert('Imported', added === 0 ? 'Everything on this statement was already tracked.' : `Added ${added} transaction${added === 1 ? '' : 's'}.`);
      setPlan([]);
    } catch (error) {
      console.error(error);
      Alert.alert('Could not save', 'Failed to save transactions.');
    } finally {
      setLoading(false);
    }
  };

  const newCount = plan.filter(p => !p.matchedId).length;

  const pickCard = (id: string | null) => {
    setCardId(id);
    setPlan([]);
  };

  return (
    <ScrollScreen>
      <TopBar onBack={() => navigation.goBack()} />
      <Headline
        title="Import a statement."
        remark="Fills in what was missed."
        facts={[{ parts: ['Anything already here from a bank message is skipped.'] }]}
      />

      <GlassCard>
        <FieldLabel>Which bank is it from?</FieldLabel>
        <View style={styles.chips}>
          {BANKS.map(b => (
            <Chip key={b.id} label={b.name} selected={selectedBank === b.id} onPress={() => pickBank(b.id)} />
          ))}
        </View>
        <FieldLabel>What is it for?</FieldLabel>
        <View style={styles.chips}>
          <Chip label="Bank account" icon="landmark" selected={cardId === null} onPress={() => pickCard(null)} />
          {cards.map(c => (
            <Chip
              key={c.id}
              label={`${c.name}${c.last4 ? ` ••${c.last4}` : ''}`}
              icon="credit-card"
              selected={cardId === c.id}
              onPress={() => pickCard(c.id)}
            />
          ))}
        </View>
        <Pill
          label={loading ? 'Reading it…' : 'Choose the file'}
          icon="file-text"
          onPress={handlePickDocument}
          disabled={!selectedBank || cardId === undefined}
          busy={loading}
        />
        <Text style={[styles.hint, { color: colors.textSecondary }]}>PDF, CSV or Excel, as your bank sent it.</Text>
      </GlassCard>

      {plan.length > 0 ? (
        <GlassCard>
          <CardHead
            icon="receipt-text"
            title={newCount === 0 ? 'Nothing new on it' : `${newCount} new on it`}
            note={`${plan.length - newCount} already here from your bank’s messages.`}
          />
          {plan.map(({ id, row, matchedId }, i) => (
            <View
              key={id}
              style={[styles.row, i > 0 && { borderTopWidth: 1, borderTopColor: colors.border }]}
              accessible
              accessibilityLabel={`${row.merchant || 'Unknown'}, ${formatSigned(row.amount, row.type)}, ${matchedId ? 'already here' : 'new'}`}
            >
              <View style={styles.flex}>
                <Text style={[styles.merchant, { color: matchedId ? colors.textSecondary : colors.text }]} numberOfLines={1}>
                  {row.merchant || 'Unknown'}
                </Text>
                <Text style={[styles.meta, { color: colors.textSecondary }]}>
                  {formatShortDate(new Date(row.timestamp))}
                  {matchedId ? ' · already here' : ''}
                </Text>
              </View>
              {matchedId ? null : <Tag kind="lime" label="New" />}
              <Text
                style={[
                  styles.amount,
                  { color: matchedId ? colors.textSecondary : row.type === 'credit' ? colors.success : colors.text },
                ]}
              >
                {formatSigned(row.amount, row.type)}
              </Text>
            </View>
          ))}
          <Pill
            style={styles.save}
            label={newCount === 0 ? 'Nothing new to add' : `Add ${newCount} transaction${newCount === 1 ? '' : 's'}`}
            onPress={handleSave}
            disabled={loading || newCount === 0}
          />
        </GlassCard>
      ) : null}
    </ScrollScreen>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 18 },
  hint: { fontSize: 13, textAlign: 'center', marginTop: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, minHeight: 56 },
  merchant: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 2 },
  amount: { fontSize: 15, fontWeight: '700' },
  save: { marginTop: 14 },
});

export default StatementsScreen;
