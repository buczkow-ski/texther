// spec: ARCHITECTURE §2.1 (typed CSEvent bus wrapper)
import { type BusEvents, type BusEventType, type EventBus } from '../bus-events';
import { type CsInterfaceLike } from './cep-env';

export function createCepEventBus(cs: CsInterfaceLike): EventBus {
  const appId = cs.getApplicationID?.() ?? 'PPRO';
  const extId = cs.getExtensionID?.() ?? 'com.texther.premiere.panel';

  return {
    emit<T extends BusEventType>(type: T, payload: BusEvents[T]): void {
      cs.dispatchEvent({
        type,
        scope: 'APPLICATION',
        appId,
        extensionId: extId,
        data: JSON.stringify(payload),
      });
    },
    on<T extends BusEventType>(type: T, handler: (payload: BusEvents[T]) => void): () => void {
      const listener = (ev: { data: unknown }): void => {
        try {
          const parsed = typeof ev.data === 'string' ? (JSON.parse(ev.data) as BusEvents[T]) : (ev.data as BusEvents[T]);
          handler(parsed);
        } catch {
          // ignore malformed bus payload
        }
      };
      cs.addEventListener(type, listener);
      return () => cs.removeEventListener(type, listener);
    },
  };
}
