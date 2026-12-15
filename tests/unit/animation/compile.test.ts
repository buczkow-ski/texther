// spec: FEATURES §4.3, PLAN Phase 5
import { describe, expect, it } from 'vitest';
import { getAnimationById } from '../../../src/core/animation/catalog/index';
import { compileRecipe } from '../../../src/core/animation/compile';
import { STANDARD_FRAME_RATES } from '../../../src/core/time/framerate';
import { framesToTicks } from '../../../src/core/time/ticks';

const FPS30 = STANDARD_FRAME_RATES['30']!;

describe('FEATURES §4.3 compileRecipe (In, Out mirror, Loop, intensity, snapshots)', () => {
  const refClip = {
    startTicks: framesToTicks(30, FPS30), // 1.0s
    endTicks: framesToTicks(120, FPS30), // 4.0s
  };

  it('compiles move.pop In and mirrors Out at the clip tail', () => {
    const pop = getAnimationById('move.pop')!;
    const inOps = compileRecipe(pop, {
      direction: 'in',
      frames: 10,
      intensity: 1,
      clip: refClip,
      frameRate: FPS30,
      current: { 'motion.scale': 100, 'opacity.opacity': 100 },
    });

    expect(inOps).toHaveLength(2);
    const scaleIn = inOps[0]!;
    expect(scaleIn.op).toBe('setKeys');
    if (scaleIn.op === 'setKeys') {
      expect(scaleIn.param.displayName).toBe('Scale');
      expect(scaleIn.keys[0]!.ticks).toBe(framesToTicks(30, FPS30).toString());
      expect(scaleIn.keys[0]!.value).toBe(20);
      expect(scaleIn.keys[scaleIn.keys.length - 1]!.ticks).toBe(framesToTicks(40, FPS30).toString());
      expect(scaleIn.keys[scaleIn.keys.length - 1]!.value).toBe(100);
      expect(scaleIn.clearRange).toEqual([
        framesToTicks(30, FPS30).toString(),
        framesToTicks(40, FPS30).toString(),
      ]);
    }

    const outOps = compileRecipe(pop, {
      direction: 'out',
      frames: 10,
      intensity: 1,
      clip: refClip,
      frameRate: FPS30,
      current: { 'motion.scale': 100, 'opacity.opacity': 100 },
    });
    const scaleOut = outOps[0]!;
    expect(scaleOut.op).toBe('setKeys');
    if (scaleOut.op === 'setKeys') {
      expect(scaleOut.keys[0]!.ticks).toBe(framesToTicks(110, FPS30).toString());
      expect(scaleOut.keys[0]!.value).toBe(100);
      expect(scaleOut.keys[scaleOut.keys.length - 1]!.ticks).toBe(framesToTicks(120, FPS30).toString());
      expect(scaleOut.keys[scaleOut.keys.length - 1]!.value).toBe(20);
    }
  });

  it('scales displacement by intensity and clamps window to short clips', () => {
    const slideUp = getAnimationById('move.slide-up')!;
    const normal = compileRecipe(slideUp, {
      direction: 'in',
      frames: 12,
      intensity: 1,
      clip: refClip,
      frameRate: FPS30,
    });
    const strong = compileRecipe(slideUp, {
      direction: 'in',
      frames: 12,
      intensity: 2,
      clip: refClip,
      frameRate: FPS30,
    });

    if (normal[0]?.op === 'setKeys' && strong[0]?.op === 'setKeys') {
      const yNorm = (normal[0].keys[0]!.value as number[])[1]!;
      const yStrong = (strong[0].keys[0]!.value as number[])[1]!;
      expect(yNorm).toBeCloseTo(0.75, 5);
      expect(yStrong).toBeCloseTo(1.0, 5);
    }

    // Clip shorter than requested frames clamps cleanly
    const shortClip = {
      startTicks: framesToTicks(0, FPS30),
      endTicks: framesToTicks(4, FPS30),
    };
    const shortOps = compileRecipe(slideUp, {
      direction: 'in',
      frames: 30,
      intensity: 1,
      clip: shortClip,
      frameRate: FPS30,
    });
    if (shortOps[0]?.op === 'setKeys') {
      expect(shortOps[0].keys[shortOps[0].keys.length - 1]!.ticks).toBe(
        framesToTicks(4, FPS30).toString(),
      );
    }
  });

  it('repeats loop recipes across the full clip duration', () => {
    const pulse = getAnimationById('loops.pulse')!;
    const ops = compileRecipe(pulse, {
      direction: 'loop',
      frames: 12,
      intensity: 1,
      clip: refClip, // 90 frames, pulse period = 24 frames -> 4 cycles (last clamped to end)
      frameRate: FPS30,
    });
    expect(ops).toHaveLength(1);
    const op = ops[0]!;
    expect(op.op).toBe('setKeys');
    if (op.op === 'setKeys') {
      expect(op.keys[0]!.ticks).toBe(refClip.startTicks.toString());
      expect(op.keys[op.keys.length - 1]!.ticks).toBe(refClip.endTicks.toString());
      // Peak around cycle 1 midpoint (frame 30 + 12 = 42)
      const midKey = op.keys.find((k) => k.ticks === framesToTicks(42, FPS30).toString());
      expect(midKey?.value).toBeCloseTo(108, 3);
    }
  });

  it('produces deterministic ParamWriteOp[] structure for effects.fade Out', () => {
    const fade = getAnimationById('effects.fade')!;
    const ops = compileRecipe(fade, {
      direction: 'out',
      frames: 6,
      ease: 'linear',
      intensity: 1,
      clip: { startTicks: 0n, endTicks: framesToTicks(30, FPS30) },
      frameRate: FPS30,
    });
    expect(ops).toEqual([
      {
        op: 'setKeys',
        param: {
          sequenceId: 'seq_default',
          trackType: 'video',
          trackIndex: 0,
          clipIndex: 0,
          nodeId: 'clip_default',
          componentIndex: 1,
          matchName: 'AE.ADBE Opacity',
          paramIndex: 0,
          displayName: 'Opacity',
        },
        keys: [
          { ticks: framesToTicks(24, FPS30).toString(), value: 100, interp: 'linear' },
          { ticks: framesToTicks(30, FPS30).toString(), value: 0, interp: 'linear' },
        ],
        clearRange: [
          framesToTicks(24, FPS30).toString(),
          framesToTicks(30, FPS30).toString(),
        ],
      },
    ]);
  });
});
