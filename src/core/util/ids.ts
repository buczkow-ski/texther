// spec: ARCHITECTURE §6, PLAN §4.3
import { mulberry32, type Prng } from './prng';

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';

export interface IdFactory {
  next(prefix?: string): string;
}

export function createIdFactory(seed?: number): IdFactory {
  const rng: Prng = mulberry32(seed ?? 0x54584852);
  let seq = 0;
  return {
    next(prefix = 'tx'): string {
      seq += 1;
      let rand = '';
      for (let i = 0; i < 8; i++) {
        rand += ALPHABET[rng.int(0, ALPHABET.length - 1)] ?? '0';
      }
      return `${prefix}_${seq.toString(36)}_${rand}`;
    },
  };
}

let defaultCounter = 0;
export function createId(prefix = 'tx'): string {
  defaultCounter += 1;
  const ts = (defaultCounter * 2654435761) >>> 0;
  return `${prefix}_${ts.toString(36)}${defaultCounter.toString(36)}`;
}
