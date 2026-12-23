/**
 * Ink on glass over a soft sky-to-peach wash. Feature cards (see TONES) are
 * deep gradients that look the same in both modes, so only the page, the glass
 * and the ink flip between light and dark.
 */
export const lightTheme = {
  /** Flat stand-in for `page`, for places that can only take one colour. */
  background: '#E9E7F5',
  /** Fades what scrolls behind the tab bar into the foot of the page. */
  tabBarFade: 'linear-gradient(to top, rgba(251, 232, 230, 0.96) 0%, rgba(251, 232, 230, 0.8) 45%, rgba(251, 232, 230, 0) 100%)',
  /** CSS gradients for the page wash, top layer first. */
  page: [
    'radial-gradient(ellipse 95% 38% at 12% 8%, rgba(128, 208, 246, 0.95) 0%, rgba(128, 208, 246, 0) 100%)',
    'radial-gradient(ellipse 75% 45% at 104% 24%, rgba(200, 184, 250, 0.9) 0%, rgba(200, 184, 250, 0) 100%)',
    'radial-gradient(ellipse 95% 42% at 96% 92%, rgba(255, 190, 158, 0.85) 0%, rgba(255, 190, 158, 0) 100%)',
    'linear-gradient(155deg, #CFE6EF 0%, #E2E0F4 38%, #F8E6EA 70%, #FFEEDD 100%)',
  ].join(', '),
  /** Opaque sheet colour for modals. */
  surface: '#FDFBFF',
  /** Translucent card laid over the page wash. */
  glass: 'rgba(255, 255, 255, 0.62)',
  glassStrong: 'rgba(255, 255, 255, 0.86)',
  edge: 'rgba(255, 255, 255, 0.75)',
  /** Inputs, idle chips, meter tracks. */
  field: 'rgba(23, 19, 58, 0.07)',
  /** Behind bank logos, whose own inks are dark in both modes. */
  logoTile: 'rgba(23, 19, 58, 0.07)',
  text: '#17133A',
  textSecondary: '#4D4A6B',
  primary: '#17133A',
  onPrimary: '#FFFFFF', // Text/icons on a primary fill
  link: '#3B52B8',
  accent: '#0B7F6D',
  border: 'rgba(23, 19, 58, 0.12)',
  danger: '#BE2B4A',
  warning: '#9A4F08',
  success: '#0A7566',
  cardShadow: 'rgba(48, 38, 100, 0.34)',
  tabBarBg: '#FDFAFF',
  tabBarActive: '#17133A',
  tabBarInactive: '#5B5878',
};

export type ThemeColors = typeof lightTheme;

export const darkTheme: ThemeColors = {
  background: '#16122E',
  tabBarFade: 'linear-gradient(to top, rgba(40, 22, 34, 0.96) 0%, rgba(40, 22, 34, 0.8) 45%, rgba(40, 22, 34, 0) 100%)',
  page: [
    'radial-gradient(ellipse 95% 38% at 12% 6%, rgba(20, 82, 134, 0.75) 0%, rgba(20, 82, 134, 0) 100%)',
    'radial-gradient(ellipse 75% 45% at 104% 24%, rgba(70, 36, 130, 0.65) 0%, rgba(70, 36, 130, 0) 100%)',
    'radial-gradient(ellipse 95% 42% at 96% 92%, rgba(122, 56, 28, 0.6) 0%, rgba(122, 56, 28, 0) 100%)',
    'linear-gradient(155deg, #0D1730 0%, #16122E 45%, #241326 75%, #2B1A1C 100%)',
  ].join(', '),
  surface: '#1D1936',
  glass: 'rgba(255, 255, 255, 0.09)',
  glassStrong: 'rgba(255, 255, 255, 0.15)',
  edge: 'rgba(255, 255, 255, 0.14)',
  field: 'rgba(255, 255, 255, 0.11)',
  logoTile: '#F4F1FF',
  text: '#F4F1FF',
  textSecondary: '#C6C1E2',
  primary: '#FFFFFF',
  onPrimary: '#17133A',
  link: '#A9B8FF',
  accent: '#0B7F6D',
  border: 'rgba(255, 255, 255, 0.14)',
  danger: '#FF9BAC',
  warning: '#FFC46B',
  success: '#5FE0C4',
  cardShadow: 'rgba(0, 0, 0, 0.7)',
  tabBarBg: '#2A2447',
  tabBarActive: '#FFFFFF',
  tabBarInactive: '#B4AED4',
};

/** Deep gradient cards. White text on all of them, in both modes. */
export const TONES = {
  blue: {
    base: '#101A55',
    image:
      'radial-gradient(ellipse 75% 95% at 94% 0%, rgba(47, 85, 216, 1) 0%, rgba(47, 85, 216, 0) 100%), linear-gradient(130deg, #0D1240 0%, #14216F 100%)',
  },
  plum: {
    base: '#4A0B3A',
    image:
      'radial-gradient(ellipse 65% 80% at 98% 0%, rgba(226, 84, 152, 0.85) 0%, rgba(226, 84, 152, 0) 100%), radial-gradient(ellipse 70% 75% at 30% 100%, rgba(179, 22, 106, 0.9) 0%, rgba(179, 22, 106, 0) 100%), linear-gradient(110deg, #33082D 0%, #5E1149 100%)',
  },
  violet: {
    base: '#2B1270',
    image:
      'radial-gradient(ellipse 90% 95% at 100% 100%, rgba(140, 84, 255, 0.95) 0%, rgba(140, 84, 255, 0) 100%), radial-gradient(ellipse 70% 80% at 85% -10%, rgba(94, 52, 226, 0.8) 0%, rgba(94, 52, 226, 0) 100%), linear-gradient(135deg, #1D0C58 0%, #3F1FA2 100%)',
  },
  teal: {
    base: '#062F35',
    image:
      'radial-gradient(ellipse 85% 80% at 80% 105%, rgba(8, 109, 116, 0.95) 0%, rgba(8, 109, 116, 0) 100%), linear-gradient(140deg, #071D24 0%, #0B454D 100%)',
  },
} as const;

export type Tone = keyof typeof TONES;

/** Fixed inks for use on TONES. */
export const ON_TONE = {
  text: '#FFFFFF',
  soft: 'rgba(255, 255, 255, 0.85)',
  tile: 'rgba(255, 255, 255, 0.12)',
  tileEdge: 'rgba(255, 255, 255, 0.2)',
  track: 'rgba(255, 255, 255, 0.2)',
  lime: '#D9FFB3',
  onLime: '#1D3A0B',
  peach: '#FFD9A8',
  onPeach: '#4A2500',
};
