import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** Reads the REAL tokens.css, so a colour edited later is checked automatically. */
const css = readFileSync(resolve(__dirname, "tokens.css"), "utf8");

function block(selector: RegExp): Record<string, [number, number, number]> {
  const m = css.match(new RegExp(selector.source + "\\s*\\{([^}]*)\\}", "s"));
  if (!m) throw new Error(`block not found: ${selector}`);
  const out: Record<string, [number, number, number]> = {};
  for (const [, name, r, g, b] of m[1].matchAll(/--c-([\w-]+):\s*(\d+)\s+(\d+)\s+(\d+);/g)) out[name] = [+r, +g, +b];
  return out;
}
const dark = block(/:root,\s*html\.dark/);
const light = block(/html\.light/);

const lin = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]: number[]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a: number[], b: number[]) => { const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const hex = (c: number[]) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();

const SURFACES = ["bg", "sidebar", "card", "elevated", "hover"];
const themes = { dark, light } as const;

describe("design tokens match the spec (dark theme)", () => {
  it.each([
    ["bg", "#080D18"], ["sidebar", "#0B1220"], ["card", "#111827"], ["elevated", "#172235"], ["border", "#263449"],
    ["primary", "#3B82F6"], ["secondary", "#8B5CF6"], ["danger", "#EF4444"], ["warning", "#F59E0B"],
    ["success", "#10B981"], ["text", "#F8FAFC"], ["muted", "#94A3B8"],
    ["primary-solid", "#2563EB"], ["danger-solid", "#DC2626"],
  ])("%s is %s", (name, expected) => expect(hex(dark[name])).toBe(expected));
});

describe.each(Object.entries(themes))("%s theme is complete and accessible", (_name, t) => {
  it("defines every token the dark theme defines", () => {
    expect(Object.keys(t).sort()).toEqual(Object.keys(dark).sort());
  });

  it.each(["text", "text-2", "muted"])("%s text reaches 4.5:1 on every surface", (token) => {
    for (const s of SURFACES) expect(ratio(t[token], t[s]), `${token} on ${s}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(["primary-text", "danger-text", "warning-text", "success-text", "secondary-text"])(
    "%s reaches 4.5:1 on every surface", (token) => {
      for (const s of SURFACES) expect(ratio(t[token], t[s]), `${token} on ${s}`).toBeGreaterThanOrEqual(4.5);
    });

  it("white text on filled buttons reaches 4.5:1 (normal and hover)", () => {
    for (const fill of ["primary-solid", "primary-solid-hover", "danger-solid", "danger-solid-hover"])
      expect(ratio(t["on-solid"], t[fill]), fill).toBeGreaterThanOrEqual(4.5);
  });

  it("brand/status colours are visible as non-text graphics (3:1) on cards and background", () => {
    for (const c of ["primary", "danger", "warning", "success", "secondary"])
      for (const s of ["bg", "card"]) expect(ratio(t[c], t[s]), `${c} on ${s}`).toBeGreaterThanOrEqual(3);
  });

  it("form-control borders reach 3:1 (WCAG 1.4.11)", () => {
    for (const s of ["bg", "card"]) expect(ratio(t["border-strong"], t[s]), s).toBeGreaterThanOrEqual(3);
  });

  it("surfaces step in a visible order (card, elevated and hover are all distinct)", () => {
    const hexes = ["card", "elevated", "hover"].map((k) => hex(t[k]));
    expect(new Set(hexes).size).toBe(3);
  });
});

it("the spec's own accents would FAIL as small text on dark elevated surfaces (why -text variants exist)", () => {
  expect(ratio(dark["primary"], dark["elevated"])).toBeLessThan(4.5);
  expect(ratio(dark["danger"], dark["elevated"])).toBeLessThan(4.5);
  expect(ratio([255, 255, 255], dark["primary"])).toBeLessThan(4.5);   // white on #3B82F6
});
