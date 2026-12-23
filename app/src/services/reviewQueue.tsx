import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { db } from '../db/schema';
import { checkNewMessages } from './smsIngest';
import type { TransactionRow } from '../components/TransactionDetailModal';

interface ReviewQueue {
  /** Transactions not sorted yet, newest first. */
  txns: TransactionRow[];
  /** Picks up new bank messages, then re-reads the queue. */
  refresh: () => Promise<void>;
  /** Goes up each time the queue is re-read, but not when one is dropped. */
  loads: number;
  /** Drops one straight away, ahead of the write that takes it out for good. */
  remove: (id: string) => void;
}

const Context = createContext<ReviewQueue>({ txns: [], loads: 0, refresh: async () => {}, remove: () => {} });

/** The one queue behind the Review tab's list, its cards, and the count on the tab. */
export const useReviewQueue = () => useContext(Context);

export const ReviewQueueProvider = ({ children }: { children: React.ReactNode }) => {
  const [txns, setTxns] = useState<TransactionRow[]>([]);
  const [loads, setLoads] = useState(0);

  // iOS has no way to wake the app when the Shortcuts automation fires, so
  // messages wait in the shared inbox until something calls checkNewMessages().
  const refresh = useCallback(async () => {
    try {
      await checkNewMessages();
      const res = await db.execute('SELECT * FROM transactions WHERE reviewed = 0 ORDER BY date DESC');
      const rows: any = res.rows;
      setTxns(rows?._array || rows || []);
      setLoads(n => n + 1);
    } catch (error) {
      console.error('Failed to load the review queue:', error);
    }
  }, []);

  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh]);

  const remove = useCallback((id: string) => setTxns(prev => prev.filter(t => t.id !== id)), []);

  const value = useMemo(() => ({ txns, loads, refresh, remove }), [txns, loads, refresh, remove]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
};
