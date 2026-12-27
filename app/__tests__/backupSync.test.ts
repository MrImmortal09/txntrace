import {
  checkServerBackupStatus,
  backupLocalToServer,
  restoreFromServer,
  syncFromServer,
  syncSplitsFromServer,
  syncSettlementsFromServer,
  syncCardsFromServer,
  syncFriendsToServer,
  setAuthToken,
} from '../src/services/webSync';
import { db } from '../src/db/schema';
import { setSetting } from '../src/services/appSettings';

// Mock react-native-contacts
jest.mock('react-native-contacts', () => ({
  __esModule: true,
  default: {
    checkPermission: jest.fn(async () => 'authorized'),
    getAll: jest.fn(async () => []),
  },
  checkPermission: jest.fn(async () => 'authorized'),
  getAll: jest.fn(async () => []),
}));

// Mock appSettings
const settingsStore: Record<string, string> = {};
jest.mock('../src/services/appSettings', () => ({
  getSetting: jest.fn(async (key: string) => settingsStore[key] || null),
  setSetting: jest.fn(async (key: string, value: string) => {
    settingsStore[key] = value;
  }),
}));

// Mock DB store
const dbStore: Record<string, any[]> = {
  transactions: [],
  splits: [],
  settlements: [],
  cards: [],
  reward_entries: [],
  card_statements: [],
};

jest.mock('../src/db/schema', () => ({
  db: {
    execute: jest.fn(async (query: string, params: any[] = []) => {
      const q = query.trim().toUpperCase();
      const normalizedQ = q.replace(/\s+/g, ' ');

      if (normalizedQ.startsWith('SELECT * FROM TRANSACTIONS')) {
        return { rows: { _array: [...dbStore.transactions] } };
      }
      if (normalizedQ.startsWith('SELECT S.ID, S.TRANSACTION_ID')) {
        return { rows: { _array: [...dbStore.splits] } };
      }
      if (normalizedQ.startsWith('SELECT CONTACT_ID, CONTACT_NAME FROM SPLITS UNION')) {
        return { rows: { _array: [...dbStore.splits, ...dbStore.settlements] } };
      }
      if (normalizedQ.startsWith('SELECT * FROM SETTLEMENTS')) {
        return { rows: { _array: [...dbStore.settlements] } };
      }
      if (normalizedQ.startsWith('SELECT * FROM CARDS')) {
        return { rows: { _array: [...dbStore.cards] } };
      }
      if (normalizedQ.startsWith('SELECT * FROM REWARD_ENTRIES')) {
        return { rows: { _array: [...dbStore.reward_entries] } };
      }
      if (normalizedQ.startsWith('SELECT * FROM CARD_STATEMENTS')) {
        return { rows: { _array: [...dbStore.card_statements] } };
      }
      if (normalizedQ.startsWith('INSERT OR REPLACE INTO REWARD_ENTRIES')) {
        const [id, card_id, kind, cycle_key, units, amount, note, date, created_at] = params;
        dbStore.reward_entries = dbStore.reward_entries.filter(r => r.id !== id);
        dbStore.reward_entries.push({ id, card_id, kind, cycle_key, units, amount, note, date, created_at });
        return { rowsAffected: 1 };
      }
      if (normalizedQ.startsWith('INSERT OR REPLACE INTO CARD_STATEMENTS')) {
        const [id, card_id, statement_date, billed_amount, created_at, paid_at] = params;
        dbStore.card_statements = dbStore.card_statements.filter(c => c.id !== id);
        dbStore.card_statements.push({ id, card_id, statement_date, billed_amount, created_at, paid_at });
        return { rowsAffected: 1 };
      }
      if (normalizedQ.startsWith('DELETE FROM CARDS')) {
        // Mirrors syncCardsFromServer: only web-origin cards missing from the remote list are removed.
        const keep = new Set(params || []);
        dbStore.cards = dbStore.cards.filter(c => (c.origin ?? 'web') !== 'web' || keep.has(c.id));
        return { rowsAffected: 1 };
      }
      if (normalizedQ.startsWith('INSERT INTO TRANSACTIONS')) {
        const id = params[0];
        const existingIdx = dbStore.transactions.findIndex(t => t.id === id);
        const item = {
          id: params[0],
          bank: params[1],
          amount: params[2],
          type: params[3],
          merchant_raw: params[4],
          date: params[5],
          source: params[6],
          category: params[7],
          note: params[8],
          reviewed: params[9],
          created_at: params[10],
          updated_at: params[11],
          reference: params[12],
          account_last4: params[13],
          balance: params[14],
          sender: params[15],
          sms_body: params[16],
          needs_contact_match: params[17],
          card_id: params[18],
          reward_tier: params[22],
        };
        if (existingIdx >= 0) {
          dbStore.transactions[existingIdx] = item;
        } else {
          dbStore.transactions.push(item);
        }
        return { rowsAffected: 1 };
      }
      if (normalizedQ.startsWith('INSERT INTO SPLITS')) {
        const id = params[0];
        const existingIdx = dbStore.splits.findIndex(s => s.id === id);
        const item = {
          id: params[0],
          transaction_id: params[1],
          contact_id: params[2],
          contact_name: params[3],
          amount_owed: params[4],
          original_amount: params[5],
          settled: params[6],
        };
        if (existingIdx >= 0) {
          dbStore.splits[existingIdx] = item;
        } else {
          dbStore.splits.push(item);
        }
        return { rowsAffected: 1 };
      }
      if (normalizedQ.startsWith('INSERT INTO SETTLEMENTS')) {
        const id = params[0];
        const existingIdx = dbStore.settlements.findIndex(s => s.id === id);
        const item = {
          id: params[0],
          contact_id: params[1],
          contact_name: params[2],
          amount: params[3],
          unapplied_amount: params[4],
          transaction_id: params[5],
          matched_split_id: params[6],
          date: params[7],
          created_at: params[8],
        };
        if (existingIdx >= 0) {
          dbStore.settlements[existingIdx] = item;
        } else {
          dbStore.settlements.push(item);
        }
        return { rowsAffected: 1 };
      }
      if (normalizedQ.startsWith('INSERT INTO CARDS')) {
        const item = {
          id: params[0],
          name: params[1],
          bank: params[2],
          last4: params[3],
          credit_limit: params[4],
          is_credit_card: params[5],
          custom_pattern: params[6],
          created_at: params[7],
        };
        // The phone-only columns, as of the last backup.
        const settings = { statement_day: params[8], due_day: params[9], reward_preset: params[10], reward_program: params[11] };
        const existing = dbStore.cards.find(c => c.id === item.id);
        if (existing) {
          // ON CONFLICT keeps origin, and the phone-only columns unless it's a Restore,
          // which takes the server's where it has them.
          Object.assign(existing, item);
          if (normalizedQ.includes('STATEMENT_DAY = COALESCE(EXCLUDED.STATEMENT_DAY')) {
            for (const [key, value] of Object.entries(settings)) if (value != null) existing[key] = value;
          }
        } else {
          dbStore.cards.push({ ...item, ...settings, origin: params[12] ?? 'web' });
        }
        return { rowsAffected: 1 };
      }

      return { rows: { _array: [] }, rowsAffected: 0 };
    }),
  },
}));

// Global fetch mock
const originalFetch = (globalThis as any).fetch;

describe('Cloud Backup & Server Conflict Resolution', () => {
  beforeEach(async () => {
    jest.clearAllMocks();
    Object.keys(settingsStore).forEach(k => delete settingsStore[k]);
    dbStore.transactions = [];
    dbStore.splits = [];
    dbStore.settlements = [];
    dbStore.cards = [];
    dbStore.reward_entries = [];
    dbStore.card_statements = [];
    await setAuthToken('test_jwt_token');
  });

  afterAll(() => {
    (globalThis as any).fetch = originalFetch;
  });

  it('checkServerBackupStatus correctly detects existing server data and counts', async () => {
    (globalThis as any).fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/api/backup/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            exists: true,
            transaction_count: 42,
            split_count: 5,
            settlement_count: 2,
            card_count: 3,
            contact_count: 10,
            last_updated: '2026-09-12T10:00:00Z',
          }),
        } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    const status = await checkServerBackupStatus();
    expect(status.exists).toBe(true);
    expect(status.transactionCount).toBe(42);
    expect(status.splitCount).toBe(5);
    expect(status.settlementCount).toBe(2);
    expect(status.cardCount).toBe(3);
    expect(status.contactCount).toBe(10);
    expect(status.lastUpdated).toBe('2026-09-12T10:00:00Z');
  });

  it('checkServerBackupStatus returns exists=false when server has no data', async () => {
    (globalThis as any).fetch = jest.fn(async (url: string) => {
      if (url.endsWith('/api/backup/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            exists: false,
            transaction_count: 0,
            split_count: 0,
            settlement_count: 0,
            card_count: 0,
            contact_count: 0,
            last_updated: null,
          }),
        } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    const status = await checkServerBackupStatus();
    expect(status.exists).toBe(false);
    expect(status.transactionCount).toBe(0);
  });

  it('backupLocalToServer sends local transactions, splits, settlements, and cards with overwrite flag', async () => {
    // Populate local dbStore
    dbStore.transactions.push({
      id: 'tx_1',
      bank: 'HDFC',
      amount: 450,
      type: 'debit',
      merchant_raw: 'Swiggy',
      date: '2026-09-12T12:00:00Z',
      source: 'sms',
      category: 'Food',
      note: 'Dinner',
      reviewed: 1,
      created_at: '2026-09-12T12:00:00Z',
      updated_at: '2026-09-12T12:00:00Z',
    });
    dbStore.splits.push({
      id: 'sp_1',
      transaction_id: 'tx_1',
      contact_id: 'c_1',
      contact_name: 'Rahul',
      amount_owed: 225,
      original_amount: 225,
      settled: 0,
    });
    dbStore.settlements.push({
      id: 'st_1',
      contact_id: 'c_1',
      contact_name: 'Rahul',
      amount: 225,
      unapplied_amount: 0,
      transaction_id: 'tx_credit_1',
      matched_split_id: 'sp_1',
      date: '2026-09-12T13:00:00Z',
      created_at: '2026-09-12T13:00:00Z',
    });
    dbStore.reward_entries.push({ id: 're_1', card_id: 'card_1', kind: 'received', cycle_key: '2026-09-05', units: 120, amount: 120 });
    dbStore.card_statements.push({ id: 'card_1:2026-09-05', card_id: 'card_1', statement_date: '2026-09-05', billed_amount: 18450, paid_at: '2026-09-20T10:00:00Z' });

    let uploadedPayload: any = null;
    (globalThis as any).fetch = jest.fn(async (url: string, opts: any) => {
      if (url.endsWith('/api/backup/upload')) {
        uploadedPayload = JSON.parse(opts.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            transactions_count: 1,
            splits_count: 1,
            settlements_count: 1,
            cards_count: 0,
            contacts_count: 0,
          }),
        } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    const res = await backupLocalToServer({ overwrite: true });

    expect(res.success).toBe(true);
    expect(res.transactions).toBe(1);
    expect(res.splits).toBe(1);
    expect(res.settlements).toBe(1);

    expect(uploadedPayload).toBeDefined();
    expect(uploadedPayload.overwrite).toBe(true);
    expect(uploadedPayload.transactions.length).toBe(1);
    expect(uploadedPayload.transactions[0].id).toBe('tx_1');
    expect(uploadedPayload.splits.length).toBe(1);
    expect(uploadedPayload.splits[0].id).toBe('sp_1');
    expect(uploadedPayload.settlements.length).toBe(1);
    expect(uploadedPayload.settlements[0].id).toBe('st_1');
    expect(uploadedPayload.reward_entries).toEqual([expect.objectContaining({ id: 're_1', units: 120 })]);
    expect(uploadedPayload.card_statements).toEqual([expect.objectContaining({ id: 'card_1:2026-09-05', billed_amount: 18450, paid_at: '2026-09-20T10:00:00Z' })]);
    // Only the friends in splits and settlements, once each: never the phone's contacts.
    expect(uploadedPayload.contacts).toEqual([{ id: 'c_1', name: 'Rahul' }]);
  });

  it('syncFriendsToServer sends only the friends in splits and settlements', async () => {
    dbStore.splits.push({ id: 'sp_1', contact_id: 'c_1', contact_name: 'Rahul' });
    dbStore.settlements.push(
      { id: 'st_1', contact_id: 'c_1', contact_name: 'Rahul' },
      { id: 'st_2', contact_id: 'c_2', contact_name: ' Ananya ' },
      { id: 'st_3', contact_id: null, contact_name: 'Unmatched payer' }
    );
    let sent: any = null;
    (globalThis as any).fetch = jest.fn(async (url: string, opts: any) => {
      expect(url).toMatch(/\/api\/contacts\/sync$/);
      sent = JSON.parse(opts.body);
      return { ok: true, status: 200, json: async () => ({ count: sent.contacts.length }) } as any;
    });

    await expect(syncFriendsToServer()).resolves.toEqual({ count: 2 });
    expect(sent.contacts).toEqual([
      { id: 'c_1', name: 'Rahul' },
      { id: 'c_2', name: 'Ananya' },
    ]);
  });

  it('restoreFromServer pulls all remote transactions, cards, splits, and settlements into local DB', async () => {
    (globalThis as any).fetch = jest.fn(async (url: string) => {
      if (url.includes('/api/transactions/export')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            transactions: [
              {
                id: 'tx_server_1',
                bank: 'ICICI',
                amount: 1200,
                type: 'debit',
                merchant_raw: 'Amazon',
                date: '2026-09-11T15:00:00Z',
                created_at: '2026-09-11T15:00:00Z',
                updated_at: '2026-09-11T15:00:00Z',
                reviewed: 1,
              },
            ],
          }),
        } as any;
      }
      if (url.endsWith('/api/cards/export')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            cards: [
              {
                id: 'card_1',
                name: 'HDFC Millennia',
                bank: 'HDFC',
                last4: '1234',
                credit_limit: 100000,
                is_credit_card: 1,
                created_at: '2026-09-10T00:00:00Z',
                statement_day: 5,
                due_day: 25,
                reward_program: '{"kind":"cashback"}',
                origin: 'app',
              },
            ],
          }),
        } as any;
      }
      if (url.endsWith('/api/card-history/export')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            reward_entries: [{ id: 're_1', card_id: 'card_1', kind: 'received', cycle_key: '2026-09-05', units: 120, amount: 120 }],
            card_statements: [{ id: 'card_1:2026-09-05', card_id: 'card_1', statement_date: '2026-09-05', billed_amount: 18450, paid_at: '2026-09-20T10:00:00Z' }],
          }),
        } as any;
      }
      if (url.includes('/api/splits/export')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            splits: [
              {
                id: 'split_server_1',
                transaction_id: 'tx_server_1',
                contact_id: 'c_2',
                contact_name: 'Ananya',
                amount_owed: 600,
                original_amount: 600,
                settled: 0,
                created_at: '2026-09-11T15:05:00Z',
              },
            ],
          }),
        } as any;
      }
      if (url.includes('/api/settlements/export')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            settlements: [
              {
                id: 'settle_server_1',
                contact_id: 'c_2',
                contact_name: 'Ananya',
                amount: 300,
                unapplied_amount: 0,
                transaction_id: 'tx_credit_2',
                matched_split_id: 'split_server_1',
                date: '2026-09-12T09:00:00Z',
                created_at: '2026-09-12T09:00:00Z',
              },
            ],
          }),
        } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    const result = await restoreFromServer();

    expect(result.transactions).toBe(1);
    expect(result.cards).toBe(1);
    expect(result.splits).toBe(1);
    expect(result.settlements).toBe(1);

    expect(dbStore.transactions.some(t => t.id === 'tx_server_1')).toBe(true);
    expect(dbStore.cards.find(c => c.id === 'card_1')).toMatchObject({
      statement_day: 5,
      due_day: 25,
      reward_program: '{"kind":"cashback"}',
      origin: 'app',
    });
    expect(dbStore.reward_entries).toEqual([expect.objectContaining({ id: 're_1', units: 120 })]);
    expect(dbStore.card_statements).toEqual([expect.objectContaining({ id: 'card_1:2026-09-05', billed_amount: 18450, paid_at: '2026-09-20T10:00:00Z' })]);
    expect(dbStore.splits.some(s => s.id === 'split_server_1')).toBe(true);
    expect(dbStore.settlements.some(st => st.id === 'settle_server_1')).toBe(true);
  });

  it('syncCardsFromServer keeps phone-added cards and phone-only card settings', async () => {
    dbStore.cards = [
      { id: 'card_web', name: 'Old name', last4: '1111', origin: 'web', statement_day: 15, reward_program: '{"kind":"cashback"}' },
      { id: 'card_web_gone', name: 'Deleted on web', last4: '2222', origin: 'web' },
      { id: 'card_app_1', name: 'Phone card', last4: '3333', origin: 'app', statement_day: 5 },
    ];
    (globalThis as any).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        cards: [
          // An older backup's settings, which Sync mustn't put back
          { id: 'card_web', name: 'Renamed on web', bank: 'HDFC', last4: '1111', is_credit_card: 1, created_at: '', statement_day: 20 },
        ],
      }),
    }));

    await syncCardsFromServer();

    const ids = dbStore.cards.map(c => c.id).sort();
    expect(ids).toEqual(['card_app_1', 'card_web']);
    const web = dbStore.cards.find(c => c.id === 'card_web');
    expect(web.name).toBe('Renamed on web');
    expect(web.statement_day).toBe(15);
    expect(web.reward_program).toBe('{"kind":"cashback"}');
  });

  it('syncCardsFromServer removes web cards when the server legitimately has none', async () => {
    dbStore.cards = [
      { id: 'card_web', name: 'Only web card', last4: '1111', origin: 'web' },
      { id: 'card_app_1', name: 'Phone card', last4: '3333', origin: 'app', statement_day: 5 },
    ];
    (globalThis as any).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ cards: [] }),
    }));

    await syncCardsFromServer();

    expect(dbStore.cards.map(c => c.id)).toEqual(['card_app_1']);
  });

  it('syncCardsFromServer throws and keeps web cards on a malformed response instead of wiping them', async () => {
    dbStore.cards = [
      { id: 'card_web', name: 'Only web card', last4: '1111', origin: 'web' },
      { id: 'card_app_1', name: 'Phone card', last4: '3333', origin: 'app', statement_day: 5 },
    ];
    (globalThis as any).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({}), // e.g. a transient/proxy error body with no `cards` field
    }));

    await expect(syncCardsFromServer()).rejects.toThrow();

    expect(dbStore.cards.map(c => c.id).sort()).toEqual(['card_app_1', 'card_web']);
  });

  it('conflict resolution decision: when server data is found, user can choose pull (keep server) or overwrite with local', async () => {
    // Simulate server having existing records
    (globalThis as any).fetch = jest.fn(async (url: string, opts?: any) => {
      if (url.endsWith('/api/backup/status')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            exists: true,
            transaction_count: 10,
            split_count: 2,
            settlement_count: 1,
          }),
        } as any;
      }
      if (url.endsWith('/api/backup/upload')) {
        const body = JSON.parse(opts.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            success: true,
            transactions_count: body.transactions.length,
            splits_count: body.splits.length,
            settlements_count: body.settlements.length,
          }),
        } as any;
      }
      if (url.includes('/api/transactions/export')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ transactions: [{ id: 'server_tx' }] }),
        } as any;
      }
      if (url.endsWith('/api/cards/export')) {
        return { ok: true, status: 200, json: async () => ({ cards: [] }) } as any;
      }
      if (url.endsWith('/api/card-history/export')) {
        return { ok: true, status: 200, json: async () => ({ reward_entries: [], card_statements: [] }) } as any;
      }
      if (url.includes('/api/splits/export')) {
        return { ok: true, status: 200, json: async () => ({ splits: [] }) } as any;
      }
      if (url.includes('/api/settlements/export')) {
        return { ok: true, status: 200, json: async () => ({ settlements: [] }) } as any;
      }
      return { ok: false, status: 404 } as any;
    });

    // 1. Check status
    const status = await checkServerBackupStatus();
    expect(status.exists).toBe(true);

    // Decision A: User chooses "Keep Server Data" (pull server)
    const pullResult = await restoreFromServer();
    expect(pullResult.transactions).toBe(1);

    // Decision B: User chooses "Overwrite with Local"
    dbStore.transactions = [{ id: 'my_local_tx', amount: 500, created_at: '2026-09-12' }];
    const overwriteResult = await backupLocalToServer({ overwrite: true });
    expect(overwriteResult.success).toBe(true);
    expect(overwriteResult.transactions).toBe(1);
  });

  it('backupLocalToServer updates last sync cursors to latest backed up timestamps', async () => {
    dbStore.transactions = [
      { id: 'tx_1', created_at: '2026-09-10T00:00:00Z', updated_at: '2026-09-12T15:30:00Z' },
    ];
    dbStore.splits = [
      { id: 'sp_1', transaction_id: 'tx_1', contact_id: 'c1', contact_name: 'A', amount_owed: 100, settled: 0, created_at: '2026-09-12T14:00:00Z' },
    ];
    dbStore.settlements = [
      { id: 'st_1', contact_id: 'c1', contact_name: 'A', amount: 50, date: '2026-09-12', created_at: '2026-09-12T16:00:00Z' },
    ];

    (globalThis as any).fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        success: true,
        transactions_count: 1,
        splits_count: 1,
        settlements_count: 1,
        cards_count: 0,
        contacts_count: 0,
      }),
    } as any));

    await backupLocalToServer({ overwrite: false });

    expect(settingsStore['web_sync_last_created_at']).toBe('2026-09-12T15:30:00Z');
    expect(settingsStore['web_sync_last_split_created_at']).toBe('2026-09-12T14:00:00Z');
    expect(settingsStore['web_sync_last_settlement_created_at']).toBe('2026-09-12T16:00:00Z');
  });
});
