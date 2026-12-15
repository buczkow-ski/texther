// spec: ARCHITECTURE §3.1
import { type HostErrorPayload } from './errors';
import { type HostMethod } from './host-api';

export interface HostRequest<P = unknown> {
  id: string;
  method: HostMethod;
  params: P;
  v: 1;
}

export type HostResponse<R = unknown> =
  | { id: string; ok: true; data: R; ms: number }
  | { id: string; ok: false; error: HostErrorPayload; ms: number };
