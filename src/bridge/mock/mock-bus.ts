// spec: ARCHITECTURE §8.2 (in-memory EventBus + BroadcastChannel for multi-tab demo)
import { createEventEmitter } from '../../core/util/events';
import { type BusEvents, type BusEventType, type EventBus } from '../bus-events';

export function createMockEventBus(useBroadcastChannel = true): EventBus {
  const emitter = createEventEmitter<BusEvents>();
  let channel: BroadcastChannel | null = null;

  if (useBroadcastChannel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel('texther');
    channel.onmessage = (ev: MessageEvent<{ type: BusEventType; payload: unknown }>) => {
      if (ev.data && ev.data.type) {
        emitter.emit(ev.data.type, ev.data.payload as never);
      }
    };
  }

  return {
    emit<T extends BusEventType>(type: T, payload: BusEvents[T]): void {
      emitter.emit(type, payload);
      try {
        channel?.postMessage({ type, payload });
      } catch {
        // ignore non-cloneable payload in BroadcastChannel
      }
    },
    on<T extends BusEventType>(type: T, handler: (payload: BusEvents[T]) => void): () => void {
      return emitter.on(type, handler);
    },
  };
}
