// spec: ARCHITECTURE §7.5, FEATURES §15.4 (20-step undo/redo history)
export interface UndoEntry {
  id: string;
  label: string;
  timestamp: string;
  sizeBytes?: number;
  undo(): Promise<void>;
  redo?(): Promise<void>;
}

export interface UndoHistory {
  push(entry: UndoEntry): void;
  canUndo(): boolean;
  canRedo(): boolean;
  undo(): Promise<UndoEntry | null>;
  redo(): Promise<UndoEntry | null>;
  list(): readonly UndoEntry[];
  clear(): void;
  readonly capacity: number;
}

export function createUndoHistory(capacity = 20): UndoHistory {
  const undoStack: UndoEntry[] = [];
  const redoStack: UndoEntry[] = [];

  return {
    capacity,
    push(entry: UndoEntry): void {
      undoStack.push(entry);
      if (undoStack.length > capacity) {
        undoStack.splice(0, undoStack.length - capacity);
      }
      redoStack.length = 0;
    },
    canUndo: () => undoStack.length > 0,
    canRedo: () => redoStack.length > 0,
    async undo(): Promise<UndoEntry | null> {
      const entry = undoStack.pop();
      if (!entry) return null;
      await entry.undo();
      if (entry.redo) {
        redoStack.push(entry);
      }
      return entry;
    },
    async redo(): Promise<UndoEntry | null> {
      const entry = redoStack.pop();
      if (!entry || !entry.redo) return null;
      await entry.redo();
      undoStack.push(entry);
      return entry;
    },
    list: () => [...undoStack].reverse(),
    clear(): void {
      undoStack.length = 0;
      redoStack.length = 0;
    },
  };
}
