// spec: ARCHITECTURE §8.1 (executes the real dist/cep/jsx/texther.jsx bundle against MockPremiereDom)
import { createId } from '../../core/util/ids';
import { HostError } from '../errors';
import { type HostApi, type HostClient, type HostMethod } from '../host-api';
import { type HostRequest, type HostResponse } from '../host-protocol';
import { createMockPremiereDom, type MockPremiereDom, type MockScenario } from './ppro-dom/index';
import { MemoryFileSystem } from './ppro-dom/fs';

interface TxRuntime {
  VERSION: string;
  handlers: Record<string, unknown>;
  dispatch(requestJson: string): string;
}

export interface JsxVmHostOptions {
  bundleSource: string;
  scenario: MockScenario;
  fs?: MemoryFileSystem;
  /** Force browser Function execution path even inside Node (for tests). */
  forceFunctionPath?: boolean;
}

export class JsxVmHost implements HostClient {
  readonly dom: MockPremiereDom;
  readonly tx: TxRuntime;

  constructor(opts: JsxVmHostOptions) {
    this.dom = createMockPremiereDom(opts.scenario, opts.fs);
    const g = this.dom.globals;

    if (!opts.forceFunctionPath && typeof process !== 'undefined' && process.versions?.node) {
      // Dynamic vm injection keeps node:vm out of browser bundles
      const vm = (globalThis as unknown as { __txVm?: typeof import('node:vm') }).__txVm;
      if (vm) {
        const ctx = vm.createContext({ ...g });
        vm.runInContext(opts.bundleSource, ctx);
        this.tx = (ctx as unknown as { TX: TxRuntime }).TX;
        return;
      }
    }

    // Browser / fallback isolated Function path (never bundled into CEP prod builds)
    const loader = new Function(
      'app',
      'qe',
      'Time',
      'File',
      'Folder',
      '$',
      'ExternalObject',
      `${opts.bundleSource}\n; return TX;`,
    ) as (
      app: unknown,
      qe: unknown,
      Time: unknown,
      File: unknown,
      Folder: unknown,
      dollar: unknown,
      ExternalObject: unknown,
    ) => TxRuntime;

    this.tx = loader(
      g['app'],
      g['qe'],
      g['Time'],
      g['File'],
      g['Folder'],
      g['$'],
      g['ExternalObject'],
    );
  }

  call<M extends HostMethod>(method: M, ...params: Parameters<HostApi[M]>): ReturnType<HostApi[M]> {
    const req: HostRequest = {
      id: createId('req'),
      method,
      params: params[0] ?? {},
      v: 1,
    };
    const raw = this.tx.dispatch(JSON.stringify(req));
    let parsed: HostResponse;
    try {
      parsed = JSON.parse(raw) as HostResponse;
    } catch {
      return Promise.reject(new HostError('JSX_EVAL', `Invalid JSX JSON response for ${method}`, raw)) as ReturnType<
        HostApi[M]
      >;
    }
    if (!parsed.ok) {
      return Promise.reject(
        new HostError(parsed.error.code, parsed.error.message, parsed.error.detail),
      ) as ReturnType<HostApi[M]>;
    }
    return Promise.resolve(parsed.data) as ReturnType<HostApi[M]>;
  }
}
