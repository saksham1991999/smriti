import type { GlyphMask } from '@smriti/lesson-core';
import { Platform } from 'react-native';

/**
 * Host pieces the little learner players need (lesson-core `GlyphMask`; audio is platform/audio.ts `audioPort`).
 *
 * Trace: the glyph's ink is rasterised from the app's own font (never drawn paths). On the web a
 * 2D canvas does it; the phone needs Skia or pre-rendered masks, so there the player accepts any
 * trace (its documented fallback).
 */
/** Font families as the app registers them (ui-native `fonts.ts`). */
export interface GlyphFonts {
  latin: string;
  devanagari: string;
}

export function glyphMaskFor(fonts: GlyphFonts): ((glyph: string, script: 'latin' | 'devanagari' | 'digits') => GlyphMask | null) | undefined {
  if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
  return (glyph, script, grid = 48) => {
    const c = document.createElement('canvas');
    c.width = grid;
    c.height = grid;
    let ctx: CanvasRenderingContext2D | null = null;
    try {
      ctx = c.getContext('2d');
    } catch {
      ctx = null;
    }
    if (!ctx) return null;
    // The player draws the glyph centred at 80% of the pad; the mask matches it. Only alpha is read.
    ctx.font = `700 ${Math.round(grid * 0.8)}px ${script === 'devanagari' ? fonts.devanagari : fonts.latin}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'black';
    ctx.fillText(glyph, grid / 2, grid / 2);
    const data = ctx.getImageData(0, 0, grid, grid).data;
    const ink = new Uint8Array(grid * grid);
    for (let i = 0; i < ink.length; i++) ink[i] = (data[i * 4 + 3] ?? 0) > 96 ? 1 : 0;
    return { width: grid, height: grid, ink };
  };
}
