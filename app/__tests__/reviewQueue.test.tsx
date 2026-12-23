import React from 'react';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { ReviewQueueProvider, useReviewQueue } from '../src/services/reviewQueue';

let mockRows: any[] = [];
const mockCalls: string[] = [];
jest.mock('../src/db/schema', () => ({
  db: {
    execute: jest.fn(async (sql: string) => {
      mockCalls.push(sql);
      return { rows: mockRows };
    }),
  },
}));
jest.mock('../src/services/smsIngest', () => ({
  checkNewMessages: jest.fn(async () => {
    mockCalls.push('check');
    return { error: null, count: 0 };
  }),
}));

let queue: ReturnType<typeof useReviewQueue>;
const Probe = () => {
  queue = useReviewQueue();
  return null;
};

test('one queue: picks up new messages first, and drops one without a re-read', async () => {
  mockRows = [{ id: 'a' }, { id: 'b' }];
  let renderer: ReactTestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = ReactTestRenderer.create(
      <ReviewQueueProvider>
        <Probe />
      </ReviewQueueProvider>
    );
  });
  expect(mockCalls[0]).toBe('check');
  expect(mockCalls[1]).toContain('reviewed = 0');
  expect(queue.txns.map(t => t.id)).toEqual(['a', 'b']);
  const { loads } = queue;

  act(() => queue.remove('a'));
  expect(queue.txns.map(t => t.id)).toEqual(['b']);
  expect(queue.loads).toBe(loads);

  mockRows = [{ id: 'c' }];
  await act(async () => queue.refresh());
  expect(queue.txns.map(t => t.id)).toEqual(['c']);
  expect(queue.loads).toBe(loads + 1);
  act(() => renderer.unmount());
});
