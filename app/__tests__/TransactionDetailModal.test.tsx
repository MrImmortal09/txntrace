import React from 'react';
import { Clipboard } from 'react-native';
import ReactTestRenderer from 'react-test-renderer';
import TransactionDetailModal, { TransactionRow } from '../src/components/TransactionDetailModal';

jest.mock('../src/theme/ThemeProvider', () => ({
  useTheme: () => ({
    colors: {
      background: '#F9FAFB',
      surface: '#FFFFFF',
      text: '#111827',
      textSecondary: '#6B7280',
      primary: '#2563EB',
      accent: '#10B981',
      border: '#E5E7EB',
      danger: '#EF4444',
      warning: '#F59E0B',
      success: '#10B981',
      cardShadow: 'rgba(0, 0, 0, 0.05)',
    },
    isDark: false,
  }),
}));

// The edit form's category list and save.
jest.mock('../src/services/transactionEdits', () => ({
  loadCategories: jest.fn(async () => []),
  updateTransactionDetails: jest.fn(async () => {}),
}));

jest.mock('../src/utils/maps', () => ({
  openLocationInGoogleMaps: jest.fn(),
}));

// The real module pulls in the native SQLite module.
jest.mock('../src/services/webSync', () => ({
  getAuthToken: jest.fn(async () => 'token'),
  reportParseProblem: jest.fn(async () => {}),
}));

// So do these.
jest.mock('../src/services/transactionKinds', () => ({
  setTransactionKind: jest.fn(async () => {}),
  unsortTransaction: jest.fn(async () => {}),
}));
jest.mock('../src/components/confirmSalary', () => ({ confirmSalary: jest.fn() }));

// The real service pulls in the native SQLite module.
jest.mock('../src/services/creditCards', () => {
  const { findPreset, clonePresetProgram } = jest.requireActual('../src/services/rewards/presets');
  const program = clonePresetProgram(findPreset('hdfc_swiggy_blck'));
  return {
    getTransactionReward: jest.fn(async () => ({
      card: { id: 'card_1', name: 'Swiggy BLCK' },
      program,
      tier: program.tiers[0],
      isExplicit: false,
      reward: { tierId: 'swiggy', units: 85.05, uncappedUnits: 85.05, value: 85.05 },
    })),
    setTransactionRewardTier: jest.fn(async () => {}),
  };
});

describe('TransactionDetailModal Hold to Copy', () => {
  const sampleTxn: TransactionRow = {
    id: 'txn_123',
    bank: 'HDFC',
    amount: 850.5,
    type: 'debit',
    merchant_raw: 'SWIGGY BANGALORE',
    date: '2026-09-13T14:30:00.000Z',
    source: 'sms',
    category: 'Food',
    note: 'Dinner with friends',
    reference: 'UPI1234567890',
    account_last4: '4321',
    balance: 24500,
    sender: 'VM-HDFCBK',
    sms_body: 'Rs 850.50 debited from a/c **4321 on 13-09-26 to SWIGGY BANGALORE UPI Ref 1234567890. Avl bal: Rs 24,500.00.',
    card_id: null,
    location: 'Koramangala, Bangalore',
    latitude: 12.9352,
    longitude: 77.6245,
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  test('holding the received SMS message content automatically copies it to clipboard', async () => {
    let renderer: any;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <TransactionDetailModal transaction={sampleTxn} onClose={jest.fn()} />
      );
      await Promise.resolve();
    });

    const root = renderer.root;

    // Find message touchable
    const messageTouchable = root.find(
      (n: any) =>
        n.props.accessibilityLabel &&
        n.props.accessibilityLabel.includes('Received SMS Message')
    );
    expect(messageTouchable).toBeDefined();

    // Trigger onLongPress
    await ReactTestRenderer.act(async () => {
      messageTouchable.props.onLongPress();
      await Promise.resolve();
    });

    // Check Clipboard.setString was called with the exact sms_body
    expect(Clipboard.setString).toHaveBeenCalledWith(sampleTxn.sms_body);

    // Verify toast feedback is displayed
    const texts = root.findAllByType('Text').map((t: any) => t.props.children).flat().join(' ');
    expect(texts).toContain('Copied Message to clipboard');
  });

  test('tapping the message also copies the message content', async () => {
    let renderer: any;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <TransactionDetailModal transaction={sampleTxn} onClose={jest.fn()} />
      );
      await Promise.resolve();
    });

    const root = renderer.root;

    const messageTouchable = root.find(
      (n: any) =>
        n.props.accessibilityLabel &&
        n.props.accessibilityLabel.includes('Received SMS Message')
    );

    await ReactTestRenderer.act(async () => {
      messageTouchable.props.onPress();
      await Promise.resolve();
    });

    expect(Clipboard.setString).toHaveBeenCalledWith(sampleTxn.sms_body);
  });

  test('holding merchant name, amount, or other fields automatically copies them', async () => {
    let renderer: any;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <TransactionDetailModal transaction={sampleTxn} onClose={jest.fn()} />
      );
      await Promise.resolve();
    });

    const root = renderer.root;

    // 1. Merchant name
    const merchantTouchable = root.find(
      (n: any) =>
        n.props.accessibilityLabel &&
        n.props.accessibilityLabel.includes('SWIGGY BANGALORE')
    );
    expect(merchantTouchable).toBeDefined();

    await ReactTestRenderer.act(async () => {
      merchantTouchable.props.onLongPress();
      await Promise.resolve();
    });
    expect(Clipboard.setString).toHaveBeenCalledWith('SWIGGY BANGALORE');

    // 2. Amount
    const amountTouchable = root.find(
      (n: any) =>
        n.props.accessibilityLabel &&
        n.props.accessibilityLabel.includes('850.50')
    );
    expect(amountTouchable).toBeDefined();

    await ReactTestRenderer.act(async () => {
      amountTouchable.props.onLongPress();
      await Promise.resolve();
    });
    expect(Clipboard.setString).toHaveBeenCalledWith('850.50');

    // 3. Reference field
    const refTouchable = root.find(
      (n: any) =>
        n.props.accessibilityLabel &&
        n.props.accessibilityLabel.includes('Reference')
    );
    expect(refTouchable).toBeDefined();

    await ReactTestRenderer.act(async () => {
      refTouchable.props.onLongPress();
      await Promise.resolve();
    });
    expect(Clipboard.setString).toHaveBeenCalledWith('UPI1234567890');
  });

  test('modal returns null when transaction is null', () => {
    let renderer: any;
    ReactTestRenderer.act(() => {
      renderer = ReactTestRenderer.create(
        <TransactionDetailModal transaction={null} onClose={jest.fn()} />
      );
    });
    expect(renderer.toJSON()).toBeNull();
  });
  test('shows the reward earned on a credit card spend', async () => {
    let renderer: any;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <TransactionDetailModal transaction={{ ...sampleTxn, card_id: 'card_1' }} onClose={jest.fn()} />
      );
      await Promise.resolve();
    });

    const rewardRow = renderer.root.find(
      (n: any) => n.props.accessibilityLabel && n.props.accessibilityLabel.startsWith('Reward tier:')
    );
    expect(rewardRow.props.accessibilityLabel).toContain('Swiggy');
    const texts = renderer.root.findAllByType('Text').map((t: any) => t.props.children).flat().join(' ');
    expect(texts).toContain('₹85.05');
  });

  test('does not show a reward row for a transaction without a card', async () => {
    let renderer: any;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <TransactionDetailModal transaction={sampleTxn} onClose={jest.fn()} />
      );
      await Promise.resolve();
    });

    const rows = renderer.root.findAll(
      (n: any) => n.props.accessibilityLabel && String(n.props.accessibilityLabel).startsWith('Reward tier:')
    );
    expect(rows.length).toBe(0);
  });
});

describe('TransactionDetailModal parse report', () => {
  const { reportParseProblem, getAuthToken } = jest.requireMock('../src/services/webSync');
  const { Alert } = jest.requireActual('react-native');

  const dueReminder: TransactionRow = {
    id: 'sms_due',
    bank: 'ICICI Bank',
    amount: 36483,
    type: 'debit',
    merchant_raw: 'Unknown ICICI Merchant',
    date: '2026-11-08T10:00:00.000Z',
    source: 'sms',
    category: null,
    note: null,
    reference: null,
    account_last4: null,
    balance: null,
    sender: 'AX-ICICIT',
    sms_body: 'Total Amount of INR 36,483.00 is due on ICICI Bank Credit Card XX5008. Please ignore if paid.',
    card_id: null,
  };

  const render = async (txn: TransactionRow) => {
    let renderer: any;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(<TransactionDetailModal transaction={txn} onClose={jest.fn()} />);
      await Promise.resolve();
    });
    return renderer.root;
  };
  const press = async (node: any) => {
    await ReactTestRenderer.act(async () => {
      await node.props.onPress();
    });
  };
  const byLabel = (root: any, label: string) => root.find((n: any) => n.props.accessibilityLabel === label);
  const buttonWithText = (root: any, text: string) =>
    root.find(
      (n: any) =>
        typeof n.props.onPress === 'function' &&
        n.findAllByType('Text').some((t: any) => [t.props.children].flat().join('') === text)
    );

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  });

  test('sends the message, what was read from it, and the chosen reason', async () => {
    const root = await render(dueReminder);
    await press(byLabel(root, 'Report that this message was read wrong'));
    await press(buttonWithText(root, 'Not a transaction'));
    await press(buttonWithText(root, 'Send report'));

    expect(reportParseProblem).toHaveBeenCalledWith({
      transactionId: 'sms_due',
      sender: 'AX-ICICIT',
      smsBody: dueReminder.sms_body,
      parsed: {
        bank: 'ICICI Bank',
        amount: 36483,
        type: 'debit',
        merchant: 'Unknown ICICI Merchant',
        date: dueReminder.date,
        currency: 'INR',
        original_amount: null,
      },
      reason: 'not_transaction',
      note: null,
    });
  });

  test('asks to sign in instead of opening the form when signed out', async () => {
    getAuthToken.mockResolvedValueOnce(null);
    const root = await render(dueReminder);
    await press(byLabel(root, 'Report that this message was read wrong'));

    expect(Alert.alert).toHaveBeenCalledWith('Sign in to send reports', expect.any(String));
    expect(root.findAll((n: any) => n.props.children === 'Send report')).toHaveLength(0);
  });

  test('shows the original currency and rate for a foreign spend', async () => {
    const root = await render({
      ...dueReminder,
      amount: 93.15,
      original_currency: 'USD',
      original_amount: 1,
      fx_rate: 90,
      fx_markup: 3.5,
    });
    const texts = root.findAllByType('Text').map((t: any) => [t.props.children].flat().join('')).join(' | ');
    expect(texts).toContain('USD 1.00 at ₹90.00 + 3.5% card markup');
  });
});

describe('sorting from the details', () => {
  const { setTransactionKind, unsortTransaction } = jest.requireMock('../src/services/transactionKinds');
  const { confirmSalary } = jest.requireMock('../src/components/confirmSalary');
  const row = { id: 't1', bank: 'ICICI Bank', amount: 500, merchant_raw: 'SOMEONE', date: '2026-11-20T12:00:00.000Z', source: 'sms', card_id: null };

  const open = async (over: object, onSorted?: jest.Mock) => {
    let renderer: any;
    await ReactTestRenderer.act(async () => {
      renderer = ReactTestRenderer.create(
        <TransactionDetailModal transaction={{ ...row, ...over } as any} onClose={jest.fn()} onSorted={onSorted} />
      );
    });
    const pill = (label: string) =>
      renderer.root.findAll((n: any) => n.props.label === label && typeof n.props.onPress === 'function')[0];
    return { pill, unmount: () => ReactTestRenderer.act(() => renderer.unmount()) };
  };

  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['salary', 'credit', 'Not salary'],
    ['card_payment', 'debit', 'Not a bill'],
  ])('a %s can be un-marked', async (kind, type, label) => {
    const onSorted = jest.fn();
    const { pill, unmount } = await open({ kind, type }, onSorted);
    await ReactTestRenderer.act(async () => pill(label).props.onPress());
    expect(unsortTransaction).toHaveBeenCalledWith('t1');
    expect(onSorted).toHaveBeenCalledWith(['t1']);
    unmount();
  });

  it('money out can be called a card bill, and money in a salary', async () => {
    const onSorted = jest.fn();
    const out = await open({ type: 'debit' }, onSorted);
    await ReactTestRenderer.act(async () => out.pill('This paid a card bill').props.onPress());
    expect(setTransactionKind).toHaveBeenCalledWith('t1', 'card_payment');
    out.unmount();

    const into = await open({ type: 'credit' }, onSorted);
    await ReactTestRenderer.act(async () => into.pill('This is my salary').props.onPress());
    expect(confirmSalary).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), onSorted);
    into.unmount();
  });

  it('offers neither for a card’s own spend, or where the row can’t change', async () => {
    const card = await open({ type: 'debit', card_id: 'card_1' }, jest.fn());
    expect(card.pill('This paid a card bill')).toBeUndefined();
    card.unmount();
    const fixed = await open({ type: 'credit' });
    expect(fixed.pill('This is my salary')).toBeUndefined();
    fixed.unmount();
  });
});
