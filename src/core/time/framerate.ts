// spec: ARCHITECTURE §3.2, PLAN Phase 1
export const TICKS_PER_SECOND = 254016000000n;

export interface FrameRateWire {
  ticksPerFrame: string;
  fps: number;
  dropFrame: boolean;
}

export interface FrameRate {
  ticksPerFrame: bigint;
  fps: number;
  dropFrame: boolean;
}

export const STANDARD_FRAME_RATES: Record<string, FrameRate> = {
  '23.976': { ticksPerFrame: 10594584000n, fps: 24000 / 1001, dropFrame: false },
  '24': { ticksPerFrame: 10584000000n, fps: 24, dropFrame: false },
  '25': { ticksPerFrame: 10160640000n, fps: 25, dropFrame: false },
  '29.97-ndf': { ticksPerFrame: 8475667200n, fps: 30000 / 1001, dropFrame: false },
  '29.97-df': { ticksPerFrame: 8475667200n, fps: 30000 / 1001, dropFrame: true },
  '30': { ticksPerFrame: 8467200000n, fps: 30, dropFrame: false },
  '50': { ticksPerFrame: 5080320000n, fps: 50, dropFrame: false },
  '59.94-ndf': { ticksPerFrame: 4237833600n, fps: 60000 / 1001, dropFrame: false },
  '59.94-df': { ticksPerFrame: 4237833600n, fps: 60000 / 1001, dropFrame: true },
  '60': { ticksPerFrame: 4233600000n, fps: 60, dropFrame: false },
};

export function frameRateFromTimebase(ticksPerFrameStr: string, dropFrame = false): FrameRate {
  const tpf = BigInt(ticksPerFrameStr);
  if (tpf <= 0n) {
    throw new RangeError(`Invalid ticksPerFrame: ${ticksPerFrameStr}`);
  }
  const fps = Number(TICKS_PER_SECOND) / Number(tpf);
  return { ticksPerFrame: tpf, fps, dropFrame };
}

export function frameRateToWire(rate: FrameRate): FrameRateWire {
  return {
    ticksPerFrame: rate.ticksPerFrame.toString(),
    fps: rate.fps,
    dropFrame: rate.dropFrame,
  };
}

export function frameRateFromWire(wire: FrameRateWire): FrameRate {
  return {
    ticksPerFrame: BigInt(wire.ticksPerFrame),
    fps: wire.fps,
    dropFrame: wire.dropFrame,
  };
}
