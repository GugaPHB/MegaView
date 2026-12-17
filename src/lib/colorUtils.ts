import type { PixelReadout } from "../types/megaview";

/** Formats 8-bit RGB channels as uppercase `#RRGGBB`. */
export function formatHex(r: number, g: number, b: number): string {
  return (
    "#" +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, "0").toUpperCase())
      .join("")
  );
}

/** Formats RGBA channels as `rgb(r, g, b)` when opaque or `rgba(r, g, b, a)` when translucent. */
export function formatRgb(r: number, g: number, b: number, a: number): string {
  if (a >= 255) {
    return `rgb(${r}, ${g}, ${b})`;
  }
  const alpha = Number((Math.max(0, Math.min(255, a)) / 255).toFixed(2));
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Converts 8-bit RGB to rounded integer HSV components (`h` 0–360, `s` 0–100, `v` 0–100). */
export function rgbToHsv(r: number, g: number, b: number): { h: number; s: number; v: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;

  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  const s = max === 0 ? 0 : (d / max) * 100;
  const v = max * 100;

  return {
    h: Math.round(h) % 360,
    s: Math.round(s),
    v: Math.round(v),
  };
}

/** Formats 8-bit RGB as `hsv(h°, s%, v%)`. */
export function formatHsv(r: number, g: number, b: number): string {
  const { h, s, v } = rgbToHsv(r, g, b);
  return `hsv(${h}°, ${s}%, ${v}%)`;
}

/** Converts 8-bit RGB to rounded integer HSL components (`h` 0–360, `s` 0–100, `l` 0–100). */
export function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  const l = (max + min) / 2;

  let h = 0;
  let s = 0;
  if (d !== 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === rn) h = ((gn - bn) / d) % 6;
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  return {
    h: Math.round(h) % 360,
    s: Math.round(s * 100),
    l: Math.round(l * 100),
  };
}

/** Formats 8-bit RGB as `hsl(h, s%, l%)`. */
export function formatHsl(r: number, g: number, b: number): string {
  const { h, s, l } = rgbToHsl(r, g, b);
  return `hsl(${h}, ${s}%, ${l}%)`;
}

/** Formats complete pixel readout parameters including coordinates, RGBA, HEX, and normalized values. */
export function formatPixelParams(px: PixelReadout): string {
  const lr = (px.r / 255).toFixed(3);
  const lg = (px.g / 255).toFixed(3);
  const lb = (px.b / 255).toFixed(3);
  const la = (px.a / 255).toFixed(3);
  return `X: ${px.x}, Y: ${px.y} | R: ${px.r}, G: ${px.g}, B: ${px.b}, A: ${px.a} | ${px.hex} | Linear: (${lr}, ${lg}, ${lb}, ${la})`;
}

/** Copies plain text to the OS clipboard with a hidden-textarea fallback for WebView edge cases. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below when Clipboard API rejects in non-focused or restricted frames
    }
  }

  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "-9999px";
    ta.style.top = "-9999px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}
