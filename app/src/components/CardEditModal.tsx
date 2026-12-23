import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, TouchableOpacity, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { CreditCard, deleteCreditCard, saveCreditCard } from '../services/creditCards';
import { REWARD_PRESETS, clonePresetProgram, findPreset } from '../services/rewards/presets';
import { RewardProgram, RewardTier, accelerationOf, effectivePercent, formatRupees } from '../services/rewards/engine';
import { Chip, Field, Icon, Input, Pill, SheetPage, Tag, Text, TextInput, ToggleRow } from './ui';

interface Props {
  visible: boolean;
  /** null = adding a new card. */
  card: CreditCard | null;
  onClose: () => void;
  onSaved: () => void;
}

// Tier rates are edited as strings so a half-typed "7." isn't clobbered.
interface TierDraft {
  tier: RewardTier;
  label: string;
  rate: string;
}

const numOrNull = (s: string): number | null => {
  const n = parseFloat(s.replace(/,/g, ''));
  return isNaN(n) ? null : n;
};

const toDrafts = (program: RewardProgram | null): TierDraft[] =>
  (program?.tiers || []).map(tier => ({ tier, label: tier.label, rate: String(tier.rate) }));

const CardEditModal = ({ visible, card, onClose, onSaved }: Props) => {
  const { colors } = useTheme();
  const [name, setName] = useState('');
  const [bank, setBank] = useState('');
  const [last4, setLast4] = useState('');
  const [statementDay, setStatementDay] = useState('');
  const [dueDay, setDueDay] = useState('');
  const [creditLimit, setCreditLimit] = useState('');
  const [forexMarkup, setForexMarkup] = useState('');
  const [presetId, setPresetId] = useState<string | null>(null);
  const [program, setProgram] = useState<RewardProgram | null>(null);
  const [tierDrafts, setTierDrafts] = useState<TierDraft[]>([]);
  const [pointValue, setPointValue] = useState('');
  const [blockSize, setBlockSize] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setName(card?.name || '');
    setBank(card?.bank || '');
    setLast4(card?.last4 || '');
    setStatementDay(card?.statement_day ? String(card.statement_day) : '');
    setDueDay(card?.due_day ? String(card.due_day) : '');
    setCreditLimit(card?.credit_limit ? String(card.credit_limit) : '');
    setForexMarkup(card?.forex_markup ? String(card.forex_markup) : '');
    setPresetId(card?.reward_preset || null);
    setProgram(card?.program || null);
    setTierDrafts(toDrafts(card?.program || null));
    setPointValue(card?.program ? String(card.program.pointValue) : '');
    setBlockSize(card?.program ? String(card.program.blockSize) : '');
  }, [visible, card]);

  const pickPreset = (id: string | null) => {
    setPresetId(id);
    const preset = findPreset(id);
    const next = preset ? clonePresetProgram(preset) : null;
    setProgram(next);
    setTierDrafts(toDrafts(next));
    setPointValue(next ? String(next.pointValue) : '');
    setBlockSize(next ? String(next.blockSize) : '');
    if (preset) {
      if (!name.trim()) setName(preset.name);
      if (!bank.trim() && preset.bank) setBank(preset.bank);
    }
  };

  const updateDraft = (index: number, patch: Partial<TierDraft>) =>
    setTierDrafts(prev => prev.map((d, i) => (i === index ? { ...d, ...patch } : d)));

  const removeDraft = (index: number) => setTierDrafts(prev => prev.filter((_, i) => i !== index));

  const addDraft = () =>
    setTierDrafts(prev => [
      ...prev,
      { tier: { id: `custom_${Date.now().toString(36)}`, label: '', rate: 0 }, label: '', rate: '' },
    ]);

  const buildProgram = (): RewardProgram | string | null => {
    if (!program) return null;
    const tiers: RewardTier[] = [];
    for (const draft of tierDrafts) {
      const rate = numOrNull(draft.rate);
      if (!draft.label.trim()) return 'Every reward tier needs a name.';
      if (rate === null || rate < 0) return `Enter a valid rate for "${draft.label}".`;
      tiers.push({ ...draft.tier, label: draft.label.trim(), rate });
    }
    if (tiers.length === 0) return 'Add at least one reward tier.';

    const pv = numOrNull(pointValue);
    const block = numOrNull(blockSize);
    if (program.kind === 'points') {
      if (!pv || pv <= 0) return 'Enter what one point is worth in ₹.';
      if (!block || block <= 0) return 'Enter the spend block (₹ per earning unit).';
    }
    const tierIds = new Set(tiers.map(t => t.id));
    return {
      ...program,
      pointValue: program.kind === 'points' ? pv! : 1,
      blockSize: program.kind === 'points' ? block! : 0,
      tiers,
      defaultTierId: tierIds.has(program.defaultTierId) ? program.defaultTierId : tiers[0].id,
      caps: program.caps
        .map(c => ({ ...c, tierIds: c.tierIds.filter(id => tierIds.has(id)) }))
        .filter(c => c.tierIds.length > 0),
    };
  };

  const save = async () => {
    const digits = last4.replace(/\D/g, '');
    const sDay = numOrNull(statementDay);
    const dDay = dueDay.trim() ? numOrNull(dueDay) : null;
    const limit = creditLimit.trim() ? numOrNull(creditLimit) : null;
    const markup = forexMarkup.trim() ? numOrNull(forexMarkup) : null;

    if (!name.trim()) return Alert.alert('Missing name', 'Give the card a name, e.g. "SBI Cashback".');
    // Accepts 2–6 digits: banks mask a different number of trailing digits in their SMS (e.g. "XX1234" vs "XXXXXX1234").
    if (digits.length < 2 || digits.length > 6) return Alert.alert('Card digits', 'Enter the last digits of the card, as they appear in your bank SMS.');
    if (!sDay || sDay < 1 || sDay > 31 || !Number.isInteger(sDay)) {
      return Alert.alert('Statement date', 'Enter the day of the month your statement is generated (1–31).');
    }
    if (dueDay.trim() && (!dDay || dDay < 1 || dDay > 31 || !Number.isInteger(dDay))) {
      return Alert.alert('Due date', 'Enter the payment due day of the month (1–31), or leave it empty.');
    }
    if (forexMarkup.trim() && (markup === null || markup < 0 || markup > 20)) {
      return Alert.alert('Forex markup', 'Enter the markup as a percent between 0 and 20, e.g. 3.5, or leave it empty.');
    }
    const built = buildProgram();
    if (typeof built === 'string') return Alert.alert('Rewards', built);

    setSaving(true);
    try {
      await saveCreditCard({
        id: card?.id,
        name: name.trim(),
        bank: bank.trim() || null,
        last4: digits,
        credit_limit: limit,
        statement_day: sDay,
        due_day: dDay,
        reward_preset: presetId,
        program: built,
        forex_markup: markup,
      });
      onSaved();
    } catch (e: any) {
      Alert.alert('Could not save card', e.message || String(e));
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    if (!card) return;
    Alert.alert('Delete card?', `Remove ${card.name} and its reward log? Transactions stay, just unlinked.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteCreditCard(card.id);
          onSaved();
        },
      },
    ]);
  };

  const liveProgram = program;
  const acceleration = accelerationOf(liveProgram);
  const points = liveProgram?.kind === 'points';

  return (
    <SheetPage
      visible={visible}
      title={card ? 'Edit card' : 'Add a card'}
      note={card ? undefined : 'Spends are matched to it by the last digits in your bank’s messages.'}
      onClose={onClose}
      closeLabel="Cancel"
      footer={<Pill style={styles.flex} label={card ? 'Save changes' : 'Add card'} onPress={save} busy={saving} />}
    >
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
        {card?.origin === 'web' ? (
          <Text style={[styles.callout, { backgroundColor: colors.field, color: colors.text }]}>
            This card comes from the web app, so its name, digits and limit are overwritten on the next web sync.
            Statement dates and rewards stay on this phone.
          </Text>
        ) : null}

        <Field label="Name" value={name} onChangeText={setName} placeholder="e.g. SBI Cashback" />
        <View style={styles.row}>
          <Field
            containerStyle={styles.flex}
            label="Last digits"
            value={last4}
            onChangeText={setLast4}
            placeholder="1234"
            keyboardType="number-pad"
            maxLength={6}
          />
          <Field containerStyle={styles.flex} label="Bank (optional)" value={bank} onChangeText={setBank} placeholder="HDFC Bank" />
        </View>
        <View style={styles.row}>
          <Field
            containerStyle={[styles.flex, styles.tight]}
            label="Statement day"
            value={statementDay}
            onChangeText={setStatementDay}
            placeholder="e.g. 15"
            keyboardType="number-pad"
            maxLength={2}
          />
          <Field
            containerStyle={[styles.flex, styles.tight]}
            label="Due day (optional)"
            value={dueDay}
            onChangeText={setDueDay}
            placeholder="e.g. 5"
            keyboardType="number-pad"
            maxLength={2}
          />
        </View>
        <Text style={[styles.help, { color: colors.textSecondary }]}>
          The day of the month each one falls on. Without a due day, payment is assumed due 20 days after the statement.
        </Text>

        <Field label="Credit limit (optional)" value={creditLimit} onChangeText={setCreditLimit} placeholder="₹" keyboardType="decimal-pad" />
        <Field
          label="Forex markup % (optional)"
          value={forexMarkup}
          onChangeText={setForexMarkup}
          placeholder="e.g. 3.5"
          keyboardType="decimal-pad"
          hint="Added to spends in another currency, on top of the day’s exchange rate. Banks charge 18% GST on the markup, so 3.5% really costs 4.13%: enter that to count the GST too. Changing it re-prices this card’s past foreign spends."
        />

        <Text style={[styles.section, { color: colors.text }]} accessibilityRole="header">
          Rewards
        </Text>
        <View style={styles.chips}>
          <Chip label="No rewards" selected={presetId === null} onPress={() => pickPreset(null)} />
          {REWARD_PRESETS.map(p => (
            <Chip key={p.id} label={p.name} selected={presetId === p.id} onPress={() => pickPreset(p.id)} />
          ))}
        </View>

        {liveProgram ? (
          <>
            {points ? (
              <View style={styles.row}>
                <Field
                  containerStyle={styles.flex}
                  label="1 point = ₹"
                  value={pointValue}
                  onChangeText={setPointValue}
                  keyboardType="decimal-pad"
                />
                <Field
                  containerStyle={styles.flex}
                  label="Earned per ₹"
                  value={blockSize}
                  onChangeText={setBlockSize}
                  keyboardType="number-pad"
                />
              </View>
            ) : null}
            {acceleration && points ? (
              <ToggleRow
                label="Round the whole spend"
                hint={`When a spend crosses ${formatRupees(acceleration.threshold)}: on rounds it into ₹${
                  blockSize || '?'
                } blocks once, off rounds the part below and the part above separately (can lose a few points).`}
                value={!!liveProgram.roundWholeSpend}
                onChange={v => setProgram({ ...liveProgram, roundWholeSpend: v })}
              />
            ) : null}
            <ToggleRow
              label="Credited automatically"
              hint="Off if you have to redeem it yourself. You’ll get a balance and a way to mark it redeemed."
              value={liveProgram.autoCredit}
              onChange={v => setProgram({ ...liveProgram, autoCredit: v })}
            />

            <Text style={[styles.section, { color: colors.text }]} accessibilityRole="header">
              Reward tiers
            </Text>
            <Text style={[styles.help, styles.helpHigh, { color: colors.textSecondary }]}>
              Rates are {points ? `points per ₹${blockSize || '?'}` : '% cashback'}. The default is used when a spend
              matches no other tier.
            </Text>
            {tierDrafts.map((draft, index) => {
              const isDefault = liveProgram.defaultTierId === draft.tier.id;
              const rate = numOrNull(draft.rate);
              const pct = rate !== null && points
                ? effectivePercent({ ...liveProgram, pointValue: numOrNull(pointValue) || 0, blockSize: numOrNull(blockSize) || 0 }, rate)
                : null;
              // The accelerating tier always counts toward its own threshold, so it gets no toggle.
              const showCounts = acceleration && !draft.tier.accelerateAfter;
              const counts = draft.tier.countsTowardThreshold ?? (rate !== null && rate > 0);
              return (
                <View
                  key={draft.tier.id}
                  style={[styles.tier, { backgroundColor: colors.field, borderColor: isDefault ? colors.primary : 'transparent' }]}
                >
                  <View style={styles.tierRow}>
                    <TextInput
                      style={[styles.tierLabel, { color: colors.text }]}
                      value={draft.label}
                      onChangeText={t => updateDraft(index, { label: t })}
                      placeholder="Category"
                      placeholderTextColor={colors.textSecondary}
                      accessibilityLabel="Tier name"
                      multiline
                    />
                    <Input
                      style={styles.rate}
                      value={draft.rate}
                      onChangeText={t => updateDraft(index, { rate: t })}
                      keyboardType="decimal-pad"
                      placeholder="0"
                      accessibilityLabel={`${draft.label || 'Tier'} rate`}
                    />
                    <Text style={[styles.unit, { color: colors.textSecondary }]}>
                      {points ? (pct !== null ? `≈${Math.round(pct * 100) / 100}%` : 'pts') : '%'}
                    </Text>
                  </View>
                  <View style={styles.tierFoot}>
                    {isDefault ? (
                      <Tag kind="lime" icon="check" label="Default" />
                    ) : (
                      <Pill
                        label="Make default"
                        kind="soft"
                        small
                        onPress={() => setProgram({ ...liveProgram, defaultTierId: draft.tier.id })}
                      />
                    )}
                    <View style={styles.flex} />
                    {!isDefault ? (
                      <TouchableOpacity
                        style={styles.remove}
                        onPress={() => removeDraft(index)}
                        hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${draft.label || 'tier'}`}
                      >
                        <Icon name="trash-2" color={colors.danger} size={18} />
                      </TouchableOpacity>
                    ) : null}
                  </View>
                  {showCounts ? (
                    <ToggleRow
                      label={`Counts toward ${formatRupees(acceleration.threshold)}`}
                      value={counts}
                      onChange={v => updateDraft(index, { tier: { ...draft.tier, countsTowardThreshold: v } })}
                    />
                  ) : null}
                </View>
              );
            })}
            <Pill label="Add a tier" icon="plus" kind="soft" onPress={addDraft} />
            {liveProgram.caps.length > 0 ? (
              <Text style={[styles.help, styles.caps, { color: colors.textSecondary }]}>
                Caps applied: {liveProgram.caps.map(c => `${c.label} ${points ? `${c.limit} pts` : `₹${c.limit}`}/${c.period}`).join(', ')}
              </Text>
            ) : null}
          </>
        ) : null}

        {card ? <Pill style={styles.delete} label="Delete card" icon="trash-2" kind="danger" onPress={confirmDelete} /> : null}
      </ScrollView>
    </SheetPage>
  );
};

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: 18, paddingBottom: 28 },
  callout: { borderRadius: 18, padding: 14, fontSize: 14, lineHeight: 20, marginBottom: 16 },
  row: { flexDirection: 'row', gap: 12 },
  tight: { marginBottom: 0 },
  help: { fontSize: 13, lineHeight: 18, marginTop: 6, marginBottom: 16 },
  helpHigh: { marginTop: -6, marginBottom: 12 },
  caps: { marginTop: 14, marginBottom: 0 },
  section: { fontSize: 18, fontWeight: '700', marginTop: 14, marginBottom: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  tier: { borderWidth: 1.5, borderRadius: 18, padding: 12, marginBottom: 10 },
  tierRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tierLabel: { flex: 1, fontSize: 15.5, fontWeight: '600', paddingVertical: 4 },
  rate: { width: 70, minHeight: 40, paddingVertical: 6, paddingHorizontal: 10, textAlign: 'right' },
  unit: { fontSize: 13, minWidth: 22 },
  tierFoot: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 10, minHeight: 34 },
  remove: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  delete: { marginTop: 26 },
});

export default CardEditModal;
