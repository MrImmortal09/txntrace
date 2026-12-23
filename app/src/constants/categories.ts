import type { IconName } from '../components/ui/iconPaths';

export interface CategoryLook {
  icon: IconName;
  color: string;
}

/**
 * Colour goes with the category, never with its rank, so Food is orange in
 * every month. The six were checked for colour-blind separation as a set
 * (closest pair ΔE 7.2, deutan), which is only enough alongside a second cue:
 * always show the icon or name with the colour.
 */
const ORANGE = '#EB6834';
const BLUE = '#2459E6';
const AMBER = '#E0A020';
const PINK = '#E8408C';
const TEAL = '#0A8A7A';
const VIOLET = '#9B6BFF';
// Categories added on the web that match nothing below. A made-up seventh hue
// would look like one of the six.
const SLATE = '#7D7A99';

const LOOKS: { words: string[]; look: CategoryLook }[] = [
  { words: ['grocer'], look: { icon: 'shopping-cart', color: ORANGE } },
  { words: ['food', 'dining', 'restaurant', 'cafe'], look: { icon: 'utensils', color: ORANGE } },
  { words: ['transport', 'travel', 'cab', 'uber', 'metro'], look: { icon: 'train-front', color: BLUE } },
  { words: ['bill', 'utility', 'electricity', 'recharge'], look: { icon: 'receipt-text', color: AMBER } },
  { words: ['shopping', 'retail', 'store', 'amazon'], look: { icon: 'shopping-bag', color: PINK } },
  { words: ['rent', 'house', 'flat'], look: { icon: 'house', color: TEAL } },
  { words: ['health', 'med', 'doctor'], look: { icon: 'heart-pulse', color: SLATE } },
  { words: ['entertain', 'movie', 'show'], look: { icon: 'clapperboard', color: SLATE } },
];

const OTHER: CategoryLook = { icon: 'package', color: VIOLET };
const UNKNOWN: CategoryLook = { icon: 'tag', color: SLATE };

export const categoryLook = (category?: string | null): CategoryLook => {
  const name = (category || '').toLowerCase().trim();
  if (!name || name === 'other') return OTHER;
  return LOOKS.find(({ words }) => words.some(w => name.includes(w)))?.look ?? UNKNOWN;
};

export const formatCategoryName = (category?: string | null): string => {
  const name = (category || '').trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Other';
};
