// spec: ARCHITECTURE §7.5, FEATURES §15.4, PLAN Phase 1
import { describe, expect, it } from 'vitest';
import { createUndoHistory } from '../../../src/core/undo/history';

describe('ARCHITECTURE §7.5 undo history', () => {
  it('caps at 20 steps and supports undo/redo cleanly', async () => {
    const history = createUndoHistory(20);
    let value = 0;
    for (let i = 1; i <= 25; i++) {
      const prev = value;
      const next = i;
      value = next;
      history.push({
        id: `u_${i}`,
        label: `Step ${i}`,
        timestamp: '2026-12-02T00:00:00.000Z',
        async undo() {
          value = prev;
        },
        async redo() {
          value = next;
        },
      });
    }
    expect(history.list().length).toBe(20);
    expect(history.canUndo()).toBe(true);
    expect(history.canRedo()).toBe(false);

    const undone = await history.undo();
    expect(undone?.label).toBe('Step 25');
    expect(value).toBe(24);
    expect(history.canRedo()).toBe(true);

    const redone = await history.redo();
    expect(redone?.label).toBe('Step 25');
    expect(value).toBe(25);
  });
});
