import { describe, expect, it } from 'vitest';
import { detectLogoType } from '@/src/lib/logo';

describe('detectLogoType', () => {
  it('recognises PNG and JPEG by their first bytes', () => {
    expect(detectLogoType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toBe('image/png');
    expect(detectLogoType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
  });

  it('refuses anything else, whatever the file is called', () => {
    expect(detectLogoType(new TextEncoder().encode('<svg onload="alert(1)"></svg>'))).toBeNull();
    expect(detectLogoType(new TextEncoder().encode('GIF89a'))).toBeNull();
    expect(detectLogoType(new Uint8Array([0x89, 0x50]))).toBeNull();
    expect(detectLogoType(new Uint8Array([]))).toBeNull();
  });
});
