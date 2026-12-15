// spec: FEATURES §4.4 (Letters — 16 recipes for Texther text MOGRTs)
import type { AnimationRecipe, AnimTarget } from '../recipe';

const MOGRT_ONLY: readonly AnimTarget[] = ['text-mogrt'];

function makeLetterRecipe(
  slug: string,
  name: string,
  styleIndex: number,
  ease: string = 'cubic-out',
): AnimationRecipe {
  return {
    id: `letters.${slug}`,
    name,
    category: 'letters',
    kind: 'both',
    targets: MOGRT_ONLY,
    requiresMogrtControls: ['TX Letter Progress', 'TX Letter Style'],
    intensityScales: [],
    channels: [
      {
        channel: 'mogrt:TX Letter Style',
        keys: [
          { t: 0, v: { abs: styleIndex } },
          { t: 1, v: { abs: styleIndex } },
        ],
      },
      {
        channel: 'mogrt:TX Letter Progress',
        keys: [
          { t: 0, v: { abs: 0 }, ease },
          { t: 1, v: { abs: 100 } },
        ],
      },
    ],
  };
}

export const LETTER_RECIPES: readonly AnimationRecipe[] = [
  makeLetterRecipe('typewriter', 'Typewriter', 0, 'linear'),
  makeLetterRecipe('letter-fade', 'Letter Fade', 1, 'sine-in-out'),
  makeLetterRecipe('letter-rise', 'Letter Rise', 2, 'cubic-out'),
  makeLetterRecipe('letter-drop', 'Letter Drop', 3, 'back-out'),
  makeLetterRecipe('letter-pop', 'Letter Pop', 4, 'back-out'),
  makeLetterRecipe('letter-blur', 'Letter Blur', 5, 'cubic-out'),
  makeLetterRecipe('letter-spin', 'Letter Spin', 6, 'expo-out'),
  makeLetterRecipe('letter-wave', 'Letter Wave', 7, 'sine-in-out'),
  makeLetterRecipe('letter-scramble', 'Letter Scramble', 8, 'linear'),
  makeLetterRecipe('word-fade', 'Word Fade', 9, 'sine-in-out'),
  makeLetterRecipe('word-rise', 'Word Rise', 10, 'cubic-out'),
  makeLetterRecipe('word-pop', 'Word Pop', 11, 'back-out'),
  makeLetterRecipe('line-slide', 'Line Slide', 12, 'expo-out'),
  makeLetterRecipe('cascade', 'Cascade', 13, 'quart-out'),
  makeLetterRecipe('random-letters', 'Random Letters', 14, 'quad-out'),
  makeLetterRecipe('reveal-mask', 'Reveal Mask', 15, 'cubic-out'),
] as const;
