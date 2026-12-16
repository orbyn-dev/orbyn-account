import { describe, expect, it } from "vitest";
import { DANGER_FILL, EASING, HOUR_PX, MOTION_MS, PHONE_MAX_PX, SLOW_FACTOR } from "./tokens";

// Same trick as src/data/remote/headers.test.ts: node:fs stays untyped, so
// no @types/node is needed, and vitest cannot swallow the file as a CSS module.
const nodeModule = (name: string) => import(/* @vite-ignore */ name) as Promise<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const { readFileSync } = await nodeModule("node:fs");
// Relative to the repo root, the same way src/data/remote/headers.test.ts reaches its scripts.
const tokensCss: string = readFileSync("src/styles/tokens.css", "utf8");

/** The declarations of one CSS block, in order of appearance. */
function decls(body: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of body.matchAll(/(--[A-Za-z0-9-]+)\s*:\s*([^;]+);/g)) {
    const [, name, value] = match;
    if (name && value) {
      map.set(name, value.trim());
    }
  }
  return map;
}

/** The `:root[data-theme="…"]` block of one theme. */
function themeDecls(theme: string): Map<string, string> {
  const block = tokensCss.match(new RegExp(`:root\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`));
  if (!block) {
    throw new Error(`tokens.test.ts: no block for theme ${theme}`);
  }
  return decls(block[1] ?? "");
}

/** Every bare `:root { … }` block, merged (their names do not overlap). */
function rootDecls(): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of tokensCss.matchAll(/(?:^|\n):root\s*\{([^}]*)\}/g)) {
    for (const [name, value] of decls(match[1] ?? "")) {
      map.set(name, value);
    }
  }
  return map;
}

interface Color {
  r: number;
  g: number;
  b: number;
  a: number;
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hp = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hp % 2) - 1));
  const m = l - c / 2;
  const sector = Math.floor(hp) % 6;
  if (sector === 0) {
    return { r: (c + m) * 255, g: (x + m) * 255, b: m * 255 };
  }
  if (sector === 1) {
    return { r: (x + m) * 255, g: (c + m) * 255, b: m * 255 };
  }
  if (sector === 2) {
    return { r: m * 255, g: (c + m) * 255, b: (x + m) * 255 };
  }
  if (sector === 3) {
    return { r: m * 255, g: (x + m) * 255, b: (c + m) * 255 };
  }
  if (sector === 4) {
    return { r: (x + m) * 255, g: m * 255, b: (c + m) * 255 };
  }
  return { r: (c + m) * 255, g: m * 255, b: (x + m) * 255 };
}

/** The colour a value names: `#rgb`, `#rrggbb`, `rgb(…)` or `hsl(…)`, alpha included. */
function parseColor(value: string): Color {
  const v = value.trim();
  if (v.startsWith("#")) {
    const hex = v.length === 4 ? `${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}` : v.slice(1);
    return {
      r: Number.parseInt(hex.slice(0, 2), 16),
      g: Number.parseInt(hex.slice(2, 4), 16),
      b: Number.parseInt(hex.slice(4, 6), 16),
      a: 1,
    };
  }
  const nums = v.match(/-?\d*\.?\d+/g)?.map(Number) ?? [];
  const alpha = nums[3] === undefined ? 1 : nums[3] > 1 ? nums[3] / 100 : nums[3];
  if (v.startsWith("rgb")) {
    return { r: nums[0] ?? 0, g: nums[1] ?? 0, b: nums[2] ?? 0, a: alpha };
  }
  if (v.startsWith("hsl")) {
    const { r, g, b } = hslToRgb(nums[0] ?? 0, (nums[1] ?? 0) / 100, (nums[2] ?? 0) / 100);
    return { r, g, b, a: alpha };
  }
  throw new Error(`tokens.test.ts: unsupported colour ${value}`);
}

/** The WCAG relative luminance of a colour. */
function luminance({ r, g, b }: Color): number {
  const channel = (value: number): number => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** The WCAG 2.1 contrast ratio of two colours. */
function contrast(a: Color, b: Color): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `fg` painted over `bg`, the way it appears on screen. */
function over(fg: Color, bg: Color): Color {
  return {
    r: fg.r * fg.a + bg.r * (1 - fg.a),
    g: fg.g * fg.a + bg.g * (1 - fg.a),
    b: fg.b * fg.a + bg.b * (1 - fg.a),
    a: 1,
  };
}

const THEMES = ["light", "dark", "dim"] as const;

describe("tokens.css stays in step with tokens.ts", () => {
  const root = rootDecls();

  it("mirror every motion duration at --motion-k 1", () => {
    for (const [name, ms] of Object.entries(MOTION_MS)) {
      const token = `--m-${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
      expect(root.get(token)).toBe(`calc(${ms}ms * var(--motion-k))`);
    }
  });

  it("mirror both easings", () => {
    expect(root.get("--m-out")).toBe(EASING.out);
    expect(root.get("--m-io")).toBe(EASING.io);
  });

  it("mirror the slow multiplier", () => {
    expect(tokensCss).toContain(`html.slow { --motion-k: ${SLOW_FACTOR}; }`);
  });

  it("mirror the red button fills in every theme", () => {
    for (const theme of THEMES) {
      const found = themeDecls(theme);
      const fills = DANGER_FILL[theme];
      expect(found.get("--color-dangerFill")).toBe(fills.bg);
      expect(found.get("--color-dangerFillHover")).toBe(fills.hover);
      expect(found.get("--color-dangerFillPress")).toBe(fills.press);
    }
  });

  it("mirror the hour height and name the phone breakpoint", () => {
    expect(root.get("--hour")).toBe(`${HOUR_PX}px`);
    expect(tokensCss).toContain(`${PHONE_MAX_PX}px is PHONE_MAX_PX in tokens.ts`);
  });

  const SHARED = [
    "--color-sidebar",
    "--color-background",
    "--color-surface",
    "--color-raised",
    "--color-sunken",
    "--color-border",
    "--color-divider",
    "--color-borderStrong",
    "--color-borderHover",
    "--color-outline",
    "--color-text",
    "--color-textSoft",
    "--color-muted",
    "--color-faint",
    "--color-primary",
    "--color-primaryHover",
    "--color-onAccent",
    "--color-focus",
    "--color-hover",
    "--color-rowHover",
    "--color-rowActive",
    "--color-rowRing",
    "--color-chip",
    "--color-chipText",
    "--color-selected",
    "--color-selectedText",
    "--color-accentText",
    "--color-message",
    "--color-sendIdle",
    "--color-warn",
    "--color-warnText",
    "--color-warnSoft",
    "--color-warnBorder",
    "--color-danger",
    "--color-onDanger",
    "--color-dangerSoft",
    "--color-dangerBorder",
    "--color-info",
    "--color-infoSoft",
    "--color-success",
    "--color-backdrop",
    "--color-shadow",
    "--color-panelShadow",
    "--color-green",
    "--color-greenSoft",
    "--color-blue",
    "--color-blueSoft",
    "--color-amberSolid",
    "--color-greenSolid",
    "--color-blueSolid",
    "--color-redSolid",
    "--color-dangerFill",
    "--color-dangerFillHover",
    "--color-dangerFillPress",
    "--color-onDangerFill",
    "--sh-pop",
    "--c1",
    "--c2",
    "--c3",
    "--c4",
  ];

  it("define every shared colour in all three themes", () => {
    for (const theme of THEMES) {
      const found = themeDecls(theme);
      const missing = SHARED.filter((name) => !found.has(name));
      expect(missing, `${theme} is missing: ${missing.join(", ")}`).toEqual([]);
    }
  });
});

describe("contrast in every theme (WCAG 2.1)", () => {
  const PAIRS: Array<[string, string, number]> = [
    ["--color-text", "--color-surface", 4.5],
    ["--color-textSoft", "--color-surface", 4.5],
    ["--color-muted", "--color-surface", 4.5],
    ["--color-text", "--color-sidebar", 4.5],
    ["--color-danger", "--color-surface", 4.5],
    ["--color-green", "--color-surface", 4.5],
    ["--color-blue", "--color-surface", 4.5],
    ["--color-onAccent", "--color-primary", 4.5],
    ["--color-warnText", "--color-warnSoft", 4.5],
    ["--color-onDangerFill", "--color-dangerFill", 4.5],
  ];

  for (const theme of THEMES) {
    it(`${theme} keeps its text readable at 4.5:1`, () => {
      const found = themeDecls(theme);
      const surface = parseColor(found.get("--color-surface") ?? "");
      const failures: string[] = [];
      for (const [fgName, bgName, min] of PAIRS) {
        const bgRaw = parseColor(found.get(bgName) ?? "");
        const bg = bgName === "--color-warnSoft" ? over(bgRaw, surface) : bgRaw;
        // Text colours are translucent ink: compare the rendered (composited) colour, not the raw alpha value.
        const fg = over(parseColor(found.get(fgName) ?? ""), bg);
        const ratio = contrast(fg, bg);
        if (ratio < min) {
          failures.push(`${fgName} on ${bgName}: ${ratio.toFixed(2)}:1`);
        }
      }
      expect(failures, failures.join("; ")).toEqual([]);
    });
  }
});
