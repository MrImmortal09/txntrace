/**
 * Bundled fonts, named by PostScript name: iOS looks fonts up by that and
 * Android by file name, so the files in assets/fonts are named to match.
 * Adding one means a file here and in android/app/src/main/assets/fonts, plus
 * the Xcode project and UIAppFonts in Info.plist.
 */
export const FONT = {
  medium: 'SchibstedGrotesk-Medium',
  semibold: 'SchibstedGrotesk-SemiBold',
  bold: 'SchibstedGrotesk-Bold',
  serif: 'Newsreader72pt-LightItalic',
} as const;

/** Each weight is its own file, so a style's fontWeight has to pick one. */
export const faceForWeight = (weight: unknown): string => {
  if (weight === 'bold') return FONT.bold;
  const n = Number(weight);
  if (n >= 700) return FONT.bold;
  if (n >= 600) return FONT.semibold;
  return FONT.medium;
};
