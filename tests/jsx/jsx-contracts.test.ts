// spec: ARCHITECTURE §3.4, §3.5, §8.1, PLAN Phase 2
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { checkAllJsx, validateEs3Source } from '../../scripts/check-es3.mjs';
import { HOST_METHODS } from '../../src/bridge/host-api';
import { JsxVmHost } from '../../src/bridge/mock/jsx-vm-host';
import { type MockScenario } from '../../src/bridge/mock/ppro-dom/index';
import keyframesScenario from '../../src/bridge/mock/scenarios/keyframes.json';
import podcastScenario from '../../src/bridge/mock/scenarios/podcast-2cam.json';

const BUNDLE_PATH = resolve(__dirname, '../../dist/cep/jsx/texther.jsx');
const bundleSource = readFileSync(BUNDLE_PATH, 'utf8');

(globalThis as unknown as { __txVm?: typeof vm }).__txVm = vm;

describe('ARCHITECTURE §3.4-3.5 JSX bundle, ES3 guard & HostApi parity', () => {
  it('check-es3 passes on bundle and rejects ES5+ fixtures', () => {
    expect(validateEs3Source(bundleSource, 'texther.jsx')).toEqual([]);
    expect(validateEs3Source('let x = 1;').length).toBeGreaterThan(0);
    expect(validateEs3Source('var f = () => 1;').length).toBeGreaterThan(0);
    expect(validateEs3Source('var o = { a: 1, };').length).toBeGreaterThan(0);
    expect(validateEs3Source('var o = { get x() { return 1; } };').length).toBeGreaterThan(0);
    expect(validateEs3Source('var o = { in: 1, out: 2 };').length).toBeGreaterThan(0);
    expect(validateEs3Source('var re = /[\\u0000-\\u001f]/g;').length).toBeGreaterThan(0);
    expect(validateEs3Source('[1, 2].forEach(function(x){ return x; });').length).toBeGreaterThan(0);
  });

  it('has 1:1 parity between HOST_METHODS and TX.handlers', () => {
    const host = new JsxVmHost({
      bundleSource,
      scenario: podcastScenario as unknown as MockScenario,
    });
    const jsxKeys = Object.keys(host.tx.handlers).sort();
    const tsKeys = [...HOST_METHODS].sort();
    expect(jsxKeys).toEqual(tsKeys);
  });

  it('executes every core HostApi group cleanly via Node vm AND browser Function path', async () => {
    for (const forceFunctionPath of [false, true]) {
      const host = new JsxVmHost({
        bundleSource,
        scenario: keyframesScenario as unknown as MockScenario,
        forceFunctionPath,
      });

      const caps = await host.call('app.caps');
      expect(caps.qe).toBe(true);
      expect(caps.bezierHandles).toBe(false);

      const info = await host.call('app.info');
      expect(info.os).toBe('win');

      const proj = await host.call('project.info');
      expect(proj?.name).toBe('Keyframes_Demo.prproj');

      const bin = await host.call('project.ensureBin', { path: 'Texther/Test' });
      expect(bin.treePath).toContain('Texther');

      const imported = await host.call('project.importFiles', {
        paths: ['/tmp/shot.png'],
        binPath: 'Texther/Test',
      });
      expect(imported.length).toBe(1);

      const found = await host.call('project.findItems', { name: 'shot.png' });
      expect(found.length).toBe(1);

      const seqs = await host.call('project.listSequences');
      expect(seqs.length).toBe(1);

      const usage = await host.call('project.itemUsage', { nodeIds: ['pi-k1'] });
      expect(usage['pi-k1']?.[0]?.count).toBe(1);

      await host.call('project.save');

      const active = await host.call('sequence.active');
      expect(active?.sequenceId).toBe('seq-kf');

      const snap = await host.call('sequence.snapshot', { components: true, markers: true });
      expect(snap.videoTracks[0]?.clips.length).toBe(3);

      const cloned = await host.call('sequence.clone', {
        sequenceId: 'seq-kf',
        nameSuffix: ' Copy',
      });
      expect(cloned.name).toBe('Keyframes Test Copy');
      await host.call('sequence.open', { sequenceId: 'seq-kf' });

      await host.call('sequence.playhead.set', { ticks: '508032000000' });
      expect(await host.call('sequence.playhead.get')).toBe('508032000000');

      const io = await host.call('sequence.inOut.get');
      expect(typeof io.isSet).toBe('boolean');

      const png = await host.call('sequence.exportFramePng', {
        ticks: '254016000000',
        path: '/tmp/frame.png',
      });
      expect(png.width).toBe(1920);
      // Playhead restored in finally!
      expect(await host.call('sequence.playhead.get')).toBe('508032000000');

      await host.call('sequence.addTracks', { video: 1, audio: 1 });
      const locks = await host.call('track.lockState');
      expect(locks.video.length).toBe(2);

      await host.call('track.setMute', { trackType: 'audio', trackIndex: 0, muted: true });

      const sel = await host.call('sequence.selection');
      expect(sel.length).toBe(3);
      await host.call('sequence.setSelection', { clips: [sel[0]!] });
      expect((await host.call('sequence.selection')).length).toBe(1);

      const placed = await host.call('clip.place', {
        itemNodeId: imported[0]!.nodeId,
        trackType: 'video',
        trackIndex: 1,
        startTicks: '0',
        mode: 'overwrite',
        durationTicks: '254016000000',
      });
      expect(placed.nodeId).toBeTruthy();

      await host.call('clip.setDisabled', { clips: [placed], disabled: true });
      await host.call('clip.setProps', { clip: placed, name: 'Renamed' });
      await host.call('clip.razor', {
        cuts: [{ trackType: 'video', trackIndex: 1, ticks: ['127008000000'] }],
      });
      await host.call('clip.removeRanges', {
        sequenceId: 'seq-kf',
        ranges: [{ startTicks: '0', endTicks: '127008000000' }],
        tracks: { video: [1], audio: [] },
        ripple: false,
      });

      const comps = await host.call('clip.components', { clip: sel[0]!, withValues: true });
      expect(comps.length).toBeGreaterThanOrEqual(2);

      const fxList = await host.call('effect.list', { kind: 'video' });
      expect(fxList.some((f) => f.displayName === 'Transform')).toBe(true);
      const addedFx = await host.call('effect.add', {
        clips: [sel[0]!],
        effect: { kind: 'video', displayName: 'Transform', matchName: 'AE.ADBE Geometry2' },
      });
      expect(addedFx.length).toBe(1);

      await host.call('transition.add', {
        clip: sel[0]!,
        transition: { kind: 'videoTransition', displayName: 'Cross Dissolve', matchName: 'Cross Dissolve' },
        at: 'start',
        durationTicks: '127008000000',
      });

      const scaleParam = {
        ...sel[0]!,
        componentIndex: 0,
        matchName: 'AE.ADBE Motion',
        paramIndex: 1,
        displayName: 'Scale',
      };
      const readRes = await host.call('param.read', { params: [scaleParam] });
      expect(readRes[0]?.keys.length).toBe(2);

      const writeRes = await host.call('param.write', {
        ops: [
          {
            op: 'setKeys',
            param: scaleParam,
            keys: [{ ticks: '127008000000', value: 125, interp: 'linear' }],
          },
        ],
      });
      expect(writeRes.applied).toBe(1);
      await host.call('param.clearKeys', { params: [scaleParam] });

      const markers = await host.call('marker.upsert', {
        sequenceId: 'seq-kf',
        markers: [{ startTicks: '254016000000', name: 'Review note', comments: 'Fix audio' }],
      });
      expect(markers.length).toBe(1);
      expect((await host.call('marker.list', { sequenceId: 'seq-kf' })).length).toBe(1);
      await host.call('marker.remove', { sequenceId: 'seq-kf', guids: [markers[0]!.guid] });
      expect((await host.call('marker.list', { sequenceId: 'seq-kf' })).length).toBe(0);

      host.dom.fs.writeTextSync(
        '/tmp/subs.srt',
        '\uFEFF1\r\n00:00:00,000 --> 00:00:02,000\r\nCześć świecie\r\n',
      );
      const capTrack = await host.call('captions.createTrackFromSrt', {
        srtPath: '/tmp/subs.srt',
        startTicks: '0',
        format: 'subtitle',
      });
      expect(capTrack.trackIndex).toBe(0);
      const capsRead = await host.call('captions.read', { sequenceId: 'seq-kf' });
      expect(capsRead?.[0]?.text).toBe('Cześć świecie');

      const mogrtRef = await host.call('mogrt.import', {
        path: '/assets/mogrt/plain.mogrt',
        startTicks: '0',
        videoTrack: 1,
        audioTrack: 0,
      });
      const mParams = await host.call('mogrt.params', { clip: mogrtRef });
      expect(mParams.some((p) => p.name === 'TX Text')).toBe(true);
      await host.call('mogrt.setParams', {
        clip: mogrtRef,
        values: [{ name: 'TX Text', value: 'Zażółć gęślą jaźń' }],
      });
      await host.call('clip.remove', { clips: [mogrtRef], ripple: false });

      const edl = await host.call('audio.edl', {
        sequenceId: 'seq-kf',
        range: { startTicks: '0', endTicks: '254016000000' },
        tracks: 'unmuted',
      });
      expect(edl.sampleRate).toBe(48000);

      const mix = await host.call('audio.exportMix', {
        range: { startTicks: '0', endTicks: '254016000000' },
        presetPath: '/presets/wav.epr',
        outPath: '/tmp/mix.wav',
        tracks: [0],
      });
      expect(mix.path).toBe('/tmp/mix.wav');

      const trRead = await host.call('timeRemap.read', { clip: sel[0]! });
      expect(trRead).not.toBeNull();
      await host.call('timeRemap.write', {
        clip: sel[0]!,
        keys: [{ ticks: '0', sourceSec: 0, speed: 100 }],
      });

      const nat = await host.call('native.status');
      expect(nat.extendScriptLib).toBe(false);

      // Failure path returns structured HostError, never throws raw
      await expect(host.call('sequence.open', { sequenceId: 'does-not-exist' })).rejects.toMatchObject({
        code: 'NOT_FOUND',
      });
    }
  });

  it('handles Sequence.clone() returning boolean (true and false)', async () => {
    const host = new JsxVmHost({
      bundleSource,
      scenario: keyframesScenario as unknown as MockScenario,
    });
    const cloned = await host.call('sequence.clone', {
      sequenceId: 'seq-kf',
      nameSuffix: ' (Cloned)',
    });
    expect(cloned.name).toBe('Keyframes Test (Cloned)');
    expect(cloned.sequenceId).not.toBe('seq-kf');

    // Simulate Premiere Sequence.clone() returning false
    const appObj = host.dom.globals['app'] as { project: { activeSequence: { clone: () => boolean } } };
    appObj.project.activeSequence.clone = () => false;
    await expect(
      host.call('sequence.clone', { sequenceId: 'seq-kf', nameSuffix: ' Fail' }),
    ).rejects.toMatchObject({ code: 'DOM_ERROR' });
  });

  it('enforces locked tracks across clip, param, mogrt, effect, transition, and timeRemap handlers', async () => {
    const scenario = JSON.parse(JSON.stringify(keyframesScenario)) as MockScenario;
    scenario.sequences[0]!.videoTracks[0]!.locked = true;
    const host = new JsxVmHost({ bundleSource, scenario });

    const snap = await host.call('sequence.snapshot', { components: true });
    const c0 = snap.videoTracks[0]!.clips[0]!.ref;
    const scaleParam = {
      ...c0,
      componentIndex: 0,
      matchName: 'AE.ADBE Motion',
      paramIndex: 1,
      displayName: 'Scale',
    };

    await expect(
      host.call('clip.place', {
        itemNodeId: 'pi-k1',
        trackType: 'video',
        trackIndex: 0,
        startTicks: '0',
        mode: 'overwrite',
      }),
    ).rejects.toMatchObject({ code: 'LOCKED_TRACK' });

    await expect(
      host.call('clip.razor', { cuts: [{ trackType: 'video', trackIndex: 0, ticks: ['254016000000'] }] }),
    ).rejects.toMatchObject({ code: 'LOCKED_TRACK' });

    await expect(host.call('clip.setDisabled', { clips: [c0], disabled: true })).rejects.toMatchObject({
      code: 'LOCKED_TRACK',
    });

    await expect(host.call('clip.setProps', { clip: c0, name: 'Blocked' })).rejects.toMatchObject({
      code: 'LOCKED_TRACK',
    });

    await expect(host.call('clip.remove', { clips: [c0], ripple: false })).rejects.toMatchObject({
      code: 'LOCKED_TRACK',
    });

    await expect(
      host.call('param.write', {
        ops: [{ op: 'setStatic', param: scaleParam, value: 110 }],
      }),
    ).rejects.toMatchObject({ code: 'LOCKED_TRACK' });

    await expect(host.call('param.clearKeys', { params: [scaleParam] })).rejects.toMatchObject({
      code: 'LOCKED_TRACK',
    });

    await expect(
      host.call('effect.add', {
        clips: [c0],
        effect: { kind: 'video', displayName: 'Transform', matchName: 'AE.ADBE Geometry2' },
      }),
    ).rejects.toMatchObject({ code: 'LOCKED_TRACK' });

    await expect(
      host.call('transition.add', {
        clip: c0,
        transition: { kind: 'videoTransition', displayName: 'Cross Dissolve', matchName: 'Cross Dissolve' },
        at: 'start',
        durationTicks: '10160640000',
      }),
    ).rejects.toMatchObject({ code: 'LOCKED_TRACK' });

    await expect(
      host.call('timeRemap.write', {
        clip: c0,
        keys: [{ ticks: '0', sourceSec: 0 }],
      }),
    ).rejects.toMatchObject({ code: 'LOCKED_TRACK' });
  });

  it('handles clip.place false return, ±1-frame itemNodeId matching, and explicit sequenceId', async () => {
    const host = new JsxVmHost({
      bundleSource,
      scenario: keyframesScenario as unknown as MockScenario,
    });
    const cloned = await host.call('sequence.clone', { sequenceId: 'seq-kf', nameSuffix: ' Target' });
    const appObj = host.dom.globals['app'] as {
      project: {
        sequences: Array<{
          sequenceID: string;
          videoTracks: Array<{
            overwriteClip: (item: unknown, t: unknown) => unknown;
            _clips: Array<{ start: { ticks: string }; end: { ticks: string }; nodeId: string }>;
          }>;
        }>;
      };
    };

    // Find cloned (non-active) sequence track 0
    const targetSeq = appObj.project.sequences[1]!;
    const tr0 = targetSeq.videoTracks[0]!;
    const origOverwrite = tr0.overwriteClip.bind(tr0);

    // 1. When overwriteClip returns false, clip.place MUST throw DOM_ERROR and not hijack existing clip at tick 0
    tr0.overwriteClip = () => false;
    const origEnd = tr0._clips[0]!.end.ticks;
    await expect(
      host.call('clip.place', {
        sequenceId: cloned.sequenceId,
        itemNodeId: 'pi-k2',
        trackType: 'video',
        trackIndex: 0,
        startTicks: '0',
        mode: 'overwrite',
        durationTicks: '10160640000',
      }),
    ).rejects.toMatchObject({ code: 'DOM_ERROR' });
    expect(tr0._clips[0]!.end.ticks).toBe(origEnd);

    // 2. When overwriteClip returns boolean true (real Premiere behavior) with ±1 frame snap, matches new clip by itemNodeId
    tr0.overwriteClip = (item: unknown, t: unknown) => {
      const placed = origOverwrite(item, t) as { start: { ticks: string } };
      // Simulate Premiere snapping start by +1000 ticks (within ±1 frame)
      placed.start.ticks = String(BigInt(placed.start.ticks) + 1000n);
      return true;
    };
    const placedRef = await host.call('clip.place', {
      sequenceId: cloned.sequenceId,
      itemNodeId: 'pi-k2',
      trackType: 'video',
      trackIndex: 0,
      startTicks: '0',
      mode: 'overwrite',
      durationTicks: '254016000000',
    });
    expect(placedRef.sequenceId).toBe(cloned.sequenceId);
    expect(placedRef.nodeId).not.toBe('kf-c1');
  });

  it('converts ComponentParam keyframes between sequence timeline ticks and clip source time, clears stray auto-keys, and batches updateUI', async () => {
    const scenario = JSON.parse(JSON.stringify(keyframesScenario)) as MockScenario;
    // Clip starts at 10s (2540160000000), ends at 15s (3810240000000), media inPoint is 2s (508032000000), speed = 2x
    scenario.sequences[0]!.videoTracks[0]!.clips = [
      {
        nodeId: 'clip-offset',
        name: 'OffsetClip.mp4',
        startTicks: '2540160000000',
        endTicks: '3810240000000',
        inTicks: '508032000000',
        outTicks: '3048192000000',
        speed: 2,
        projectItemNodeId: 'pi-k1',
        mediaPath: '/media/ClipA.mp4',
        components: [
          {
            displayName: 'Motion',
            matchName: 'AE.ADBE Motion',
            params: [
              { displayName: 'Position', value: [0.5, 0.5] },
              { displayName: 'Scale', value: 100 },
            ],
          },
        ],
      },
    ];
    const host = new JsxVmHost({ bundleSource, scenario });

    // Instrument Scale param to simulate Premiere auto-inserting a stray key on setTimeVarying(true) and record updateUI flags
    const appObj = host.dom.globals['app'] as {
      project: {
        activeSequence: {
          videoTracks: Array<{
            _clips: Array<{
              _components: Array<{
                _params: Array<{
                  _keys: Array<{ ticks: string; value: unknown }>;
                  setTimeVarying: (on: boolean) => void;
                  setValueAtKey: (t: { ticks: string }, v: unknown, updateUI?: boolean) => void;
                  addKey: (t: { ticks: string }) => void;
                }>;
              }>;
            }>;
          }>;
        };
      };
    };
    const scaleLive = appObj.project.activeSequence.videoTracks[0]!._clips[0]!._components[0]!._params[1]!;
    const origSetTv = scaleLive.setTimeVarying.bind(scaleLive);
    scaleLive.setTimeVarying = (on: boolean) => {
      origSetTv(on);
      if (on) {
        // Premiere auto-inserts stray key at inPoint
        scaleLive.addKey({ ticks: '508032000000' });
      }
    };
    const updateUiCalls: Array<boolean | undefined> = [];
    const origSetValAtKey = scaleLive.setValueAtKey.bind(scaleLive);
    scaleLive.setValueAtKey = (t: { ticks: string }, v: unknown, updateUI?: boolean) => {
      updateUiCalls.push(updateUI);
      origSetValAtKey(t, v, updateUI);
    };

    const paramRef = {
      sequenceId: 'seq-kf',
      trackType: 'video' as const,
      trackIndex: 0,
      clipIndex: 0,
      nodeId: 'clip-offset',
      componentIndex: 0,
      matchName: 'AE.ADBE Motion',
      paramIndex: 1,
      displayName: 'Scale',
    };

    // Write keys at sequence timeline 11s (2794176000000) and 13s (3302208000000)
    // At speed 2x, inPoint 2s:
    //   11s -> (11 - 10) * 2 + 2 = 4s (1016064000000)
    //   13s -> (13 - 10) * 2 + 2 = 8s (2032128000000)
    await host.call('param.write', {
      ops: [
        {
          op: 'setKeys',
          param: paramRef,
          keys: [
            { ticks: '2794176000000', value: 110, interp: 'linear' },
            { ticks: '3302208000000', value: 140, interp: 'linear' },
          ],
        },
      ],
    });

    // Stray auto-key at 2s was cleared; raw ComponentParam stores clip source-media ticks!
    expect(scaleLive._keys.map((k) => k.ticks)).toEqual(['1016064000000', '2032128000000']);
    // updateUI is false during loop, true only on last key
    expect(updateUiCalls).toEqual([false, true]);

    // Reading back via param.read & sequence.snapshot maps back to sequence timeline ticks!
    const read = await host.call('param.read', { params: [paramRef] });
    expect(read[0]!.keys).toEqual([
      { ticks: '2794176000000', value: 110 },
      { ticks: '3302208000000', value: 140 },
    ]);
    const snap = await host.call('sequence.snapshot', { components: true });
    const snapScale = snap.videoTracks[0]!.clips[0]!.components![0]!.params[1]!;
    expect(snapScale.keys).toEqual([
      { ticks: '2794176000000', value: 110 },
      { ticks: '3302208000000', value: 140 },
    ]);

    // Clear range in sequence timeline ticks removes only the first key
    await host.call('param.clearKeys', {
      params: [paramRef],
      rangeTicks: ['2540160000000', '3048192000000'],
    });
    expect(scaleLive._keys.map((k) => k.ticks)).toEqual(['2032128000000']);
  });

  it('survives throwing ComponentParam.getValue()/getKeys() and respects clip.components withValues=false', async () => {
    const host = new JsxVmHost({
      bundleSource,
      scenario: keyframesScenario as unknown as MockScenario,
    });
    const appObj = host.dom.globals['app'] as {
      project: {
        activeSequence: {
          videoTracks: Array<{
            _clips: Array<{
              _components: Array<{
                _params: Array<{
                  displayName: string;
                  getValue: () => unknown;
                  getKeys: () => unknown;
                  isTimeVarying: () => boolean;
                }>;
              }>;
            }>;
          }>;
        };
      };
    };
    const motionParams = appObj.project.activeSequence.videoTracks[0]!._clips[0]!._components[0]!._params;
    let getValueCalls = 0;
    motionParams[0]!.getValue = () => {
      getValueCalls++;
      throw new Error('Unsupported Premiere divider/mask property');
    };
    motionParams[0]!.getKeys = () => {
      throw new Error('Cannot read keys');
    };
    motionParams[2]!.getValue = () => {
      getValueCalls++;
      const cyclic: Record<string, unknown> = { ok: 1 };
      cyclic['self'] = cyclic;
      return cyclic;
    };

    const snap = await host.call('sequence.snapshot', { components: true });
    expect(snap.videoTracks[0]!.clips[0]!.components![0]!.params[0]!.value).toBeNull();
    expect(snap.videoTracks[0]!.clips[0]!.components![0]!.params[0]!.keys).toEqual([]);
    expect(snap.videoTracks[0]!.clips[0]!.components![0]!.params[1]!.value).toBe(100);

    const clipRef = snap.videoTracks[0]!.clips[0]!.ref;
    const beforeCalls = getValueCalls;
    const noVals = await host.call('clip.components', { clip: clipRef, withValues: false });
    expect(getValueCalls).toBe(beforeCalls);
    expect(noVals[0]!.params[1]!.value).toBeNull();
    expect(noVals[0]!.params[1]!.keys).toEqual([]);
  });

  it('normalizes unset negative In/Out sentinel ticks to isSet=false', async () => {
    const scenario = JSON.parse(JSON.stringify(keyframesScenario)) as MockScenario;
    // Premiere sentinel when In is unset (-400000s) and Out is 0
    scenario.sequences[0]!.inTicks = '-101606400000000000';
    scenario.sequences[0]!.outTicks = '0';
    const host = new JsxVmHost({ bundleSource, scenario });

    const io = await host.call('sequence.inOut.get');
    expect(io).toEqual({ in: '0', out: '0', isSet: false });

    const snap = await host.call('sequence.snapshot', {});
    expect(snap.inOut).toEqual({ in: '0', out: '0', isSet: false });
  });

  it('escapes U+2028/U+2029 in json2.js JSON.parse and guards cycles/throwing getters in JSON.stringify', () => {
    const json2Src = readFileSync(resolve(__dirname, '../../jsx/vendor/json2.js'), 'utf8');
    const ctx = vm.createContext({ JSON: undefined });
    vm.runInContext(json2Src, ctx);
    const poly = (ctx as unknown as { JSON: { parse: (s: string) => unknown; stringify: (v: unknown) => string } }).JSON;

    const rawWithLineSep = '{"text":"hello\u2028world\u2029pl"}';
    const parsed = poly.parse(rawWithLineSep) as { text: string };
    expect(parsed.text).toBe('hello\u2028world\u2029pl');

    const serialized = poly.stringify(parsed);
    expect(serialized).toContain('\\u2028');
    expect(serialized).toContain('\\u2029');

    // Cycle & throwing getter protection
    const hostile: Record<string, unknown> = { safe: 'ok' };
    hostile['self'] = hostile;
    Object.defineProperty(hostile, 'boom', {
      enumerable: true,
      get() {
        throw new Error('Host getter failed');
      },
    });
    expect(poly.stringify(hostile)).toBe('{"safe":"ok"}');
  });

  it('fixes MOGRT TextDocument JSON, localized paramIndex fallback, QE Empty gaps, marker start moves, audio offline/gain/exportMix In/Out, and tick math validation', async () => {
    const host = new JsxVmHost({
      bundleSource,
      scenario: keyframesScenario as unknown as MockScenario,
    });

    // 1. MOGRT TextDocument JSON preservation & actual clipIndex lookup
    const m1 = await host.call('mogrt.import', {
      path: '/assets/a.mogrt',
      startTicks: '0',
      videoTrack: 0,
      audioTrack: 0,
      durationTicks: '254016000000',
    });
    expect(m1.clipIndex).toBeGreaterThan(0);

    const appObj = host.dom.globals['app'] as {
      project: {
        activeSequence: {
          _inTicks: string;
          _outTicks: string;
          videoTracks: Array<{
            _clips: Array<{
              nodeId: string;
              _mgtComponent: { _params: Array<{ displayName: string; _val: unknown }> } | null;
              _components: Array<{ _params: Array<{ displayName: string }> }>;
            }>;
          }>;
        };
      };
    };
    const mClip = appObj.project.activeSequence.videoTracks[0]!._clips.find((c) => c.nodeId === m1.nodeId)!;
    const textParam = mClip._mgtComponent!._params[0]!;
    textParam._val = JSON.stringify({
      textEditValue: 'Old',
      fontTextRunLength: [3],
      fontEditValue: 'Inter-Bold',
    });
    await host.call('mogrt.setParams', {
      clip: m1,
      values: [{ name: 'TX Text', value: 'Nowy tekst' }],
    });
    const updatedJson = JSON.parse(String(textParam._val)) as {
      textEditValue: string;
      fontTextRunLength: number[];
      fontEditValue: string;
    };
    expect(updatedJson.textEditValue).toBe('Nowy tekst');
    expect(updatedJson.fontTextRunLength).toEqual([10]);
    expect(updatedJson.fontEditValue).toBe('Inter-Bold');

    // 2. Localized Premiere displayName fallback in TX.resolveParam
    const firstClip = appObj.project.activeSequence.videoTracks[0]!._clips[0]!;
    firstClip._components[0]!._params[1]!.displayName = 'Skala';
    const localizedRead = await host.call('param.read', {
      params: [
        {
          sequenceId: 'seq-kf',
          trackType: 'video',
          trackIndex: 0,
          clipIndex: 0,
          nodeId: 'kf-c1',
          componentIndex: 0,
          matchName: 'AE.ADBE Motion',
          paramIndex: 1,
          displayName: 'Scale',
        },
      ],
    });
    expect(localizedRead[0]!.value).toBe(100);

    // 3. Marker move deletes & recreates without mutating read-only m.start
    const mk = await host.call('marker.upsert', {
      sequenceId: 'seq-kf',
      markers: [{ startTicks: '254016000000', endTicks: '508032000000', name: 'M1' }],
    });
    const moved = await host.call('marker.upsert', {
      sequenceId: 'seq-kf',
      markers: [{ guid: mk[0]!.guid, startTicks: '762048000000', name: 'M1 moved' }],
    });
    expect(moved[0]!.startTicks).toBe('762048000000');
    expect((await host.call('marker.list', { sequenceId: 'seq-kf' })).length).toBe(1);

    // 4. audio.exportMix sets and restores In/Out points in finally
    appObj.project.activeSequence._inTicks = '10160640000';
    appObj.project.activeSequence._outTicks = '50803200000';
    let seenInDuringExport = '';
    let seenOutDuringExport = '';
    const activeSeqAny = appObj.project.activeSequence as unknown as {
      exportAsMediaDirect: (o: string, p: string, w: number) => boolean;
    };
    const origExport = activeSeqAny.exportAsMediaDirect.bind(activeSeqAny);
    activeSeqAny.exportAsMediaDirect = (o: string, p: string, w: number) => {
      seenInDuringExport = appObj.project.activeSequence._inTicks;
      seenOutDuringExport = appObj.project.activeSequence._outTicks;
      return origExport(o, p, w);
    };
    await host.call('audio.exportMix', {
      range: { startTicks: '254016000000', endTicks: '508032000000' },
      presetPath: '/presets/wav.epr',
      outPath: '/tmp/range-mix.wav',
      tracks: [],
    });
    expect(seenInDuringExport).toBe('254016000000');
    expect(seenOutDuringExport).toBe('508032000000');
    expect(appObj.project.activeSequence._inTicks).toBe('10160640000');
    expect(appObj.project.activeSequence._outTicks).toBe('50803200000');

    // 5. check-es3 scans jsx/vendor/json2.js and handles regex literals cleanly
    expect(checkAllJsx()).toEqual([]);
    expect(validateEs3Source('var r = /const let =>/g;')).toEqual([]);
    expect(validateEs3Source('var r = /\\u0000/;').length).toBeGreaterThan(0);

    // 6. TX.addPosTicks / TX.subPosTicks reject negative and float strings
    const tx = host.tx as unknown as {
      addPosTicks: (a: string, b: string) => string;
      subPosTicks: (a: string, b: string) => string;
    };
    expect(() => tx.addPosTicks('-5', '10')).toThrow();
    expect(() => tx.subPosTicks('10.5', '1')).toThrow();
  });

  it('handles clip.removeRanges on non-active clone with ripple move(), QE Empty gaps in effect/transition.add, and offline/speed/gainDb in audio.edl', async () => {
    const scenario = JSON.parse(JSON.stringify(podcastScenario)) as MockScenario;
    // Mark first audio clip offline? Better: add a second clip on audio track 0 that is offline, and a retimed clip without getSpeed
    const host = new JsxVmHost({ bundleSource, scenario });

    // 1. Clone sequence (do NOT open manually) and run clip.removeRanges with ripple=true on the clone
    const origActive = (await host.call('sequence.active'))!;
    const cloned = await host.call('sequence.clone', {
      sequenceId: origActive.sequenceId,
      nameSuffix: ' Cut',
    });
    const origSnapBefore = await host.call('sequence.snapshot', { sequenceId: origActive.sequenceId });
    const cloneSnapBefore = await host.call('sequence.snapshot', { sequenceId: cloned.sequenceId });
    const firstClipBefore = cloneSnapBefore.videoTracks[0]!.clips[0]!;
    const cutStart = firstClipBefore.startTicks;
    const cutEnd = String(BigInt(cutStart) + 254016000000n); // 1 second

    const rmRes = await host.call('clip.removeRanges', {
      sequenceId: cloned.sequenceId,
      ranges: [{ startTicks: cutStart, endTicks: cutEnd }],
      tracks: { video: [0], audio: [] },
      ripple: true,
    });
    expect(rmRes.removed).toBeGreaterThanOrEqual(1);

    // Original sequence must be untouched!
    const origSnapAfter = await host.call('sequence.snapshot', { sequenceId: origActive.sequenceId });
    expect(origSnapAfter.videoTracks[0]!.clips.length).toBe(origSnapBefore.videoTracks[0]!.clips.length);

    // 2. QE "Empty" gap item skipped in effect.add & timecode duration passed to transition.add
    const kfHost = new JsxVmHost({
      bundleSource,
      scenario: keyframesScenario as unknown as MockScenario,
    });
    const qeObj = kfHost.dom.globals['qe'] as {
      project: { getActiveSequence: () => Record<string, unknown> };
    };
    const origGetActive = qeObj.project.getActiveSequence.bind(qeObj.project);
    let recordedTransitionDur = '';
    qeObj.project.getActiveSequence = () => {
      const qseq = origGetActive() as {
        getVideoTrackAt: (i: number) => {
          numItems: number;
          getItemAt: (idx: number) => Record<string, unknown> | null;
        };
      };
      const origGetTrack = qseq.getVideoTrackAt.bind(qseq);
      qseq.getVideoTrackAt = (i: number) => {
        const realTr = origGetTrack(i);
        return {
          ...realTr,
          get numItems() {
            return realTr.numItems + 1;
          },
          getItemAt(idx: number) {
            if (idx === 0) {
              return { type: 'Empty', start: { ticks: '0' } };
            }
            const item = realTr.getItemAt(idx - 1);
            if (item) {
              const origAddTr = item['addTransition'] as (t: unknown, s: boolean, d: string) => unknown;
              item['addTransition'] = (t: unknown, s: boolean, d: string) => {
                recordedTransitionDur = d;
                return origAddTr.call(item, t, s, d);
              };
            }
            return item;
          },
        };
      };
      return qseq;
    };

    const kfSnap = await kfHost.call('sequence.snapshot', {});
    const secondClip = kfSnap.videoTracks[0]!.clips[1]!;
    const fxAdded = await kfHost.call('effect.add', {
      clips: [secondClip.ref],
      effect: { kind: 'video', displayName: 'Gaussian Blur', matchName: 'AE.ADBE Gaussian Blur 2' },
    });
    expect(fxAdded.length).toBe(1);
    await kfHost.call('transition.add', {
      clip: secondClip.ref,
      transition: { kind: 'videoTransition', displayName: 'Cross Dissolve', matchName: 'Cross Dissolve' },
      at: 'start',
      durationTicks: '254016000000',
    });
    expect(recordedTransitionDur).toBe('00:00:01:00');

    // 3. audio.edl offline clip routing, derived speed when getSpeed absent, and gainDb calculation
    const edlScenario: MockScenario = {
      name: 'audio-edl-test',
      projectName: 'AudioTest.prproj',
      projectPath: '/projects/AudioTest.prproj',
      documentID: 'doc-a1',
      activeSequenceId: 'seq-a1',
      items: [],
      sequences: [
        {
          sequenceId: 'seq-a1',
          name: 'Audio Seq',
          timebase: '10160640000',
          width: 1920,
          height: 1080,
          videoTracks: [],
          audioTracks: [
            {
              name: 'A1',
              clips: [
                {
                  nodeId: 'a-off',
                  name: 'Missing.wav',
                  startTicks: '0',
                  endTicks: '254016000000',
                  mediaPath: '/media/Missing.wav',
                  offline: true,
                },
                {
                  nodeId: 'a-fast',
                  name: 'Fast.wav',
                  startTicks: '254016000000',
                  endTicks: '508032000000',
                  inTicks: '0',
                  outTicks: '508032000000',
                  mediaPath: '/media/Fast.wav',
                  components: [
                    {
                      displayName: 'Volume',
                      matchName: 'AE.ADBE AudVolume',
                      params: [{ displayName: 'Level', value: 0.35481338923357547 }], // +6 dB
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const edlHost = new JsxVmHost({ bundleSource, scenario: edlScenario });
    // Remove getSpeed on Fast.wav to verify derived (out-in)/(end-start) = 2x speed
    const edlApp = edlHost.dom.globals['app'] as {
      project: { activeSequence: { audioTracks: Array<{ _clips: Array<Record<string, unknown>> }> } };
    };
    delete edlApp.project.activeSequence.audioTracks[0]!._clips[1]!['getSpeed'];

    const edl = await edlHost.call('audio.edl', {
      sequenceId: 'seq-a1',
      range: { startTicks: '0', endTicks: '762048000000' },
      tracks: 'unmuted',
    });
    expect(edl.unsupported).toEqual([{ mediaPath: '/media/Missing.wav', reason: 'offline' }]);
    expect(edl.clips.length).toBe(1);
    expect(edl.clips[0]!.speed).toBeCloseTo(2, 3);
    expect(edl.clips[0]!.gainDb).toBeCloseTo(6, 1);
  });

  it('ignores boolean Bypass property[0] in AE.ADBE AudVolume and reads real Level (EN & PL) instead of -96 dB', async () => {
    const scenario: MockScenario = {
      name: 'audio-bypass-prop0',
      projectName: 'AudioBypass.prproj',
      projectPath: '/projects/AudioBypass.prproj',
      documentID: 'doc-ab1',
      activeSequenceId: 'seq-ab1',
      items: [],
      sequences: [
        {
          sequenceId: 'seq-ab1',
          name: 'Audio Bypass Seq',
          timebase: '10160640000',
          width: 1920,
          height: 1080,
          videoTracks: [],
          audioTracks: [
            {
              name: 'A1',
              clips: [
                {
                  nodeId: 'a-en',
                  name: 'SpeechEN.mp4',
                  startTicks: '0',
                  endTicks: '254016000000',
                  inTicks: '0',
                  outTicks: '254016000000',
                  mediaPath: '/media/SpeechEN.mp4',
                  components: [
                    {
                      displayName: 'Volume',
                      matchName: 'AE.ADBE AudVolume',
                      params: [
                        { displayName: 'Bypass', value: false },
                        { displayName: 'Level', value: 0.1778279410038923 },
                      ],
                    },
                  ],
                },
                {
                  nodeId: 'a-pl',
                  name: 'SpeechPL.mp4',
                  startTicks: '254016000000',
                  endTicks: '508032000000',
                  inTicks: '0',
                  outTicks: '254016000000',
                  mediaPath: '/media/SpeechPL.mp4',
                  components: [
                    {
                      displayName: 'Głośność',
                      matchName: 'AE.ADBE AudVolume',
                      params: [
                        { displayName: 'Obejście', value: false },
                        { displayName: 'Poziom', value: 0.1778279410038923 },
                      ],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    };
    const host = new JsxVmHost({ bundleSource, scenario });
    const edl = await host.call('audio.edl', {
      sequenceId: 'seq-ab1',
      range: { startTicks: '0', endTicks: '508032000000' },
      tracks: 'unmuted',
    });
    expect(edl.clips).toHaveLength(2);
    expect(edl.clips[0]!.gainDb).toBe(0);
    expect(edl.clips[1]!.gainDb).toBe(0);
  });

  it('handles QETrackItem.start with empty ticks string (PPro 27 QE quirk) in effect.add without throwing', async () => {
    const host = new JsxVmHost({
      bundleSource,
      scenario: keyframesScenario as unknown as MockScenario,
    });
    const snap = await host.call('sequence.snapshot', { components: true });
    const c0 = snap.videoTracks[0]!.clips[0]!.ref;

    // Simulate PPro 27 QETrackItem where cand.start.ticks is "" and an Empty gap precedes the clip
    const qeObj = host.dom.globals['qe'] as {
      project: {
        getActiveSequence: () => {
          getVideoTrackAt: (idx: number) => {
            numItems: number;
            getItemAt: (idx: number) => Record<string, unknown>;
          };
        };
      };
    };
    const origGetActive = qeObj.project.getActiveSequence.bind(qeObj.project);
    const addedEffects: unknown[] = [];
    qeObj.project.getActiveSequence = () => {
      const seq = origGetActive();
      const origGetTrack = seq.getVideoTrackAt.bind(seq);
      seq.getVideoTrackAt = (idx: number) => {
        if (idx !== 0) return origGetTrack(idx);
        const realItem = origGetTrack(0).getItemAt(0);
        const qeEmpty = { type: 'Empty', start: { ticks: '' } };
        const qeClipEmptyTicks = {
          type: 'Clip',
          start: { ticks: '' },
          addVideoEffect: (fx: unknown) => {
            addedEffects.push(fx);
            if (typeof realItem['addVideoEffect'] === 'function') {
              (realItem['addVideoEffect'] as (f: unknown) => void)(fx);
            }
          },
        };
        return {
          numItems: 2,
          getItemAt: (i: number) => (i === 0 ? qeEmpty : qeClipEmptyTicks),
        };
      };
      return seq;
    };

    const added = await host.call('effect.add', {
      clips: [c0],
      effect: { kind: 'video', displayName: 'Transform', matchName: 'AE.ADBE Geometry2' },
    });
    expect(added).toHaveLength(1);
    expect(addedEffects).toHaveLength(1);
  });
});
