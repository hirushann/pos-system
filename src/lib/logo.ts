/** The built-in images used until the owner uploads a company logo in Settings. */
export const DEFAULT_LOGOS = {
  emblem: '/logo-emblem.png',
  logo: '/logo.png',
  invoice: '/logo-invoice.png',
} as const;

export type LogoFallback = keyof typeof DEFAULT_LOGOS;

/**
 * True for the built-in invoice logo, a tiny transparent placeholder shown until the shop
 * uploads its own. Printed documents hide it so it leaves no blank gap.
 */
export const isPlaceholderLogo = (img: HTMLImageElement) =>
  img.complete && img.naturalWidth > 0 && img.naturalWidth <= 8;

/** URL of the company logo: the uploaded one, or the given built-in image when none is set. */
export const logoUrl = (fallback: LogoFallback = 'emblem') => `/api/logo?fallback=${fallback}`;

/** Reads the real image type from the file's first bytes; the browser-sent type can't be trusted. */
export function detectLogoType(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length >= 8 && png.every((b, i) => bytes[i] === b)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}
