// Apply the workspace brand color as CSS variables on <html>. Tailwind utility
// classes like `bg-sj-crimson` are configured to read `var(--sj-brand-rgb)`
// (see tailwind.config.js), so changing these variables retints every accent
// in the UI at once.

function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Multiply each channel by `factor` (clamped). factor<1 darkens, factor>1 lightens. */
function adjust(rgb: [number, number, number], factor: number): [number, number, number] {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[1] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[2] * factor)))
  ];
}

/** Mix `rgb` with white by `t` ∈ [0,1]. t=0 → rgb; t=1 → white. */
function lighten(rgb: [number, number, number], t: number): [number, number, number] {
  return [
    Math.round(rgb[0] + (255 - rgb[0]) * t),
    Math.round(rgb[1] + (255 - rgb[1]) * t),
    Math.round(rgb[2] + (255 - rgb[2]) * t)
  ];
}

function tripletStr([r, g, b]: [number, number, number]): string { return `${r} ${g} ${b}`; }

/** Set the brand CSS variables on the root document. */
export function applyBrandColor(primaryHex: string | null | undefined) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const rgb = primaryHex ? hexToRgb(primaryHex) : null;
  if (!rgb) {
    root.style.removeProperty('--sj-brand-rgb');
    root.style.removeProperty('--sj-brand-rgb-d');
    root.style.removeProperty('--sj-brand-rgb-l');
    return;
  }
  root.style.setProperty('--sj-brand-rgb',   tripletStr(rgb));
  root.style.setProperty('--sj-brand-rgb-d', tripletStr(adjust(rgb, 0.74)));   // darker hover
  root.style.setProperty('--sj-brand-rgb-l', tripletStr(lighten(rgb, 0.4)));   // lighter accent
}
