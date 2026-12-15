// spec: ARCHITECTURE §3.1 (CepHost ES3 escaping, % path encoding, per-method timeouts, ExtendScript reset recovery)
import { describe, expect, it, vi } from 'vitest';
import { type CsInterfaceLike } from '../../src/bridge/cep/cep-env';
import {
  CepHost,
  encodeExtendScriptFilePath,
  escapeEs3JsonString,
} from '../../src/bridge/cep/cep-host';
import { createCepDialogs } from '../../src/bridge/cep/dialogs';
import { dirnamePath, joinPath } from '../../src/bridge/cep-bridge';

function createMockCs(handler: (script: string) => string): CsInterfaceLike {
  return {
    evalScript(script, cb) {
      queueMicrotask(() => cb?.(handler(script)));
    },
    dispatchEvent() {},
    addEventListener() {},
    removeEventListener() {},
    getHostEnvironment: () => ({ appName: 'PPRO', appUILocale: 'pl_PL' }),
    getSystemPath: () => 'C:/Users/100%Test/AppData/Roaming',
    requestOpenExtension() {},
  };
}

describe('CepHost hardening', () => {
  it('escapes U+2028 and U+2029 line terminators for ES3 evalScript', async () => {
    const scripts: string[] = [];
    const cs = createMockCs((script) => {
      scripts.push(script);
      return JSON.stringify({ id: '1', ok: true, data: { applied: 1 }, ms: 1 });
    });

    const host = new CepHost(cs, 5000);
    await host.call('marker.upsert', {
      sequenceId: 'seq-1',
      markers: [
        {
          startTicks: '0',
          endTicks: '0',
          name: 'Line\u2028Sep',
          comments: 'Para\u2029Sep',
          colorIndex: 1,
        },
      ],
    });

    expect(scripts).toHaveLength(1);
    expect(scripts[0]).not.toContain('\u2028');
    expect(scripts[0]).not.toContain('\u2029');
    expect(scripts[0]).toContain('\\u2028');
    expect(scripts[0]).toContain('\\u2029');
    expect(escapeEs3JsonString('a\u2028b\u2029c')).toBe('"a\\u2028b\\u2029c"');
  });

  it('encodes literal % characters before ExtendScript new File(...)', async () => {
    const scripts: string[] = [];
    const cs = createMockCs((script) => {
      scripts.push(script);
      if (script.includes('$.evalFile')) return 'OK';
      return JSON.stringify({ id: '1', ok: true, data: null, ms: 1 });
    });

    const host = new CepHost(cs, 5000, 'C:\\Users\\100%Real\\ext\\jsx\\texther.jsx');
    await host.call('project.info');

    expect(encodeExtendScriptFilePath('C:\\Users\\100%Real\\texther.jsx')).toBe(
      'C:/Users/100%25Real/texther.jsx',
    );
    expect(scripts[0]).toContain('C:/Users/100%25Real/ext/jsx/texther.jsx');
  });

  it('uses >= 120s per-method timeouts for slow ExtendScript methods', () => {
    const cs = createMockCs(() => '{}');
    const host = new CepHost(cs, 30_000);

    expect(host.getTimeoutForMethod('project.info')).toBe(30_000);
    expect(host.getTimeoutForMethod('audio.exportMix')).toBeGreaterThanOrEqual(120_000);
    expect(host.getTimeoutForMethod('clip.removeRanges')).toBeGreaterThanOrEqual(120_000);
    expect(host.getTimeoutForMethod('project.importFiles')).toBeGreaterThanOrEqual(120_000);
  });

  it('resets bundleEnsured, reloads JSX bundle, and retries once when ExtendScript loses TX', async () => {
    let txLoaded = false;
    let loadCount = 0;
    let dispatchCount = 0;

    const cs = createMockCs((script) => {
      if (script.includes('$.evalFile')) {
        loadCount++;
        txLoaded = true;
        return 'OK';
      }
      if (script.includes('typeof TX')) {
        return `${txLoaded ? 'object' : 'undefined'}:object`;
      }
      if (script.includes('TX.dispatch')) {
        dispatchCount++;
        if (!txLoaded) {
          return JSON.stringify({
            id: '',
            ok: false,
            error: { code: 'JSX_EVAL', message: 'ReferenceError: TX is undefined' },
            ms: 0,
          });
        }
        return JSON.stringify({ id: '1', ok: true, data: { name: 'Recovered' }, ms: 1 });
      }
      return 'OK';
    });

    const host = new CepHost(cs, 5000, 'C:/ext/jsx/texther.jsx');

    // First call loads bundle normally
    const first = await host.call('project.info');
    expect(first).toEqual({ name: 'Recovered' });
    expect(loadCount).toBe(1);

    // Simulate ExtendScript engine reset wiping global TX
    txLoaded = false;
    const second = await host.call('project.info');
    expect(second).toEqual({ name: 'Recovered' });
    expect(loadCount).toBe(2);
    expect(dispatchCount).toBe(3); // 1st call + failed 2nd call + retried 2nd call
  });
});

describe('CEP path helpers and dialogs', () => {
  it('handles Windows root dirname and joinPath consistently without mixed slashes', () => {
    expect(dirnamePath('C:\\foo.txt')).toBe('C:\\');
    expect(dirnamePath('C:/foo.txt')).toBe('C:\\');
    expect(dirnamePath('C:\\Users\\Mateusz\\file.txt')).toBe('C:\\Users\\Mateusz');
    expect(dirnamePath('/a/b/c')).toBe('/a/b');
    expect(dirnamePath('/foo.txt')).toBe('/');
    expect(joinPath('C:/Users/Mateusz/AppData/Roaming', 'Texther')).toBe(
      'C:\\Users\\Mateusz\\AppData\\Roaming\\Texther',
    );
    expect(joinPath('C:\\', 'Texther')).toBe('C:\\Texther');
  });

  it('strips leading dots, passes undefined on empty extensions, and checks res.err === 0 in dialogs', async () => {
    const showOpenDialog = vi.fn().mockReturnValue({ err: 0, data: ['C:\\file.srt'] });
    const showSaveDialogEx = vi.fn().mockReturnValue({ err: 0, data: 'C:\\out.srt' });
    const g = globalThis as unknown as { cep?: unknown };
    const prevCep = g.cep;
    g.cep = { fs: { showOpenDialog, showSaveDialogEx } };
    try {
      const dialogs = createCepDialogs();

      const opened = await dialogs.openFile({ title: 'Open', extensions: ['.srt', ' .vtt '] });
      expect(opened).toEqual(['C:\\file.srt']);
      expect(showOpenDialog).toHaveBeenLastCalledWith(false, false, 'Open', '', ['srt', 'vtt']);

      await dialogs.openFile({ title: 'Any', extensions: [] });
      expect(showOpenDialog).toHaveBeenLastCalledWith(false, false, 'Any', '', undefined);

      showOpenDialog.mockReturnValueOnce({ err: 1, data: ['should-ignore'] });
      expect(await dialogs.openFile({ title: 'Cancelled' })).toEqual([]);

      const saved = await dialogs.saveFile({ title: 'Save', defaultName: 'cap.srt', extensions: ['.srt'] });
      expect(saved).toBe('C:\\out.srt');
      expect(showSaveDialogEx).toHaveBeenLastCalledWith('Save', '', ['srt'], 'cap.srt');

      showSaveDialogEx.mockReturnValueOnce({ err: 2, data: 'C:\\bad.srt' });
      expect(await dialogs.saveFile({ title: 'Fail' })).toBeNull();
    } finally {
      g.cep = prevCep;
    }
  });
});
