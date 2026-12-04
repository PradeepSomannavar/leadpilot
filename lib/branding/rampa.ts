




export type Rgb = { readonly r: number; readonly g: number; readonly b: number };


export type Oklch = { readonly L: number; readonly C: number; readonly h: number };


export type Oklab = { readonly L: number; readonly a: number; readonly b: number };


export type Rampa = readonly [
  string, string, string, string, string, string, string, string, string, string, string,
];


export const GRAUS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;
export type Grau = (typeof GRAUS)[number];



const srgbToLinear = (c: number): number =>
  c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);

const linearToSrgb = (c: number): number =>
  c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;


export function ehHexValido(hex: string): boolean {
  return HEX.test(hex.trim());
}


export function hexParaRgb(hex: string): Rgb {
  const raw = hex.trim();
  if (!HEX.test(raw)) throw new TypeError(`invalid hex: ${JSON.stringify(hex)}`);
  const body = raw.replace("#", "");
  const six =
    body.length === 3
      ? body
          .split("")
          .map((c) => c + c)
          .join("")
      : body;
  return {
    r: parseInt(six.slice(0, 2), 16),
    g: parseInt(six.slice(2, 4), 16),
    b: parseInt(six.slice(4, 6), 16),
  };
}

const channel = (v: number): string =>
  Math.max(0, Math.min(255, Math.round(v)))
    .toString(16)
    .padStart(2, "0");

export function rgbParaHex({ r, g, b }: Rgb): string {
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}


export function normalizarHex(hex: string): string {
  return rgbParaHex(hexParaRgb(hex));
}

type Linear = readonly [number, number, number];

export function hexParaLinear(hex: string): Linear {
  const { r, g, b } = hexParaRgb(hex);
  return [srgbToLinear(r / 255), srgbToLinear(g / 255), srgbToLinear(b / 255)];
}

export function linearParaHex(lin: Linear): string {
  const [r, g, b] = lin;
  const f = (v: number) => linearToSrgb(Math.max(0, Math.min(1, v))) * 255;
  return rgbParaHex({ r: f(r), g: f(g), b: f(b) });
}

export function linearParaOklab(lin: Linear): Oklab {
  const [r, g, b] = lin;
  const l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  const m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  const s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  const lr = Math.cbrt(l);
  const mr = Math.cbrt(m);
  const sr = Math.cbrt(s);
  return {
    L: 0.2104542553 * lr + 0.793617785 * mr - 0.0040720468 * sr,
    a: 1.9779984951 * lr - 2.428592205 * mr + 0.4505937099 * sr,
    b: 0.0259040371 * lr + 0.7827717662 * mr - 0.808675766 * sr,
  };
}

export function oklabParaLinear({ L, a, b }: Oklab): Linear {
  const lr = L + 0.3963377774 * a + 0.2158037573 * b;
  const mr = L - 0.1055613458 * a - 0.0638541728 * b;
  const sr = L - 0.0894841775 * a - 1.291485548 * b;
  const l = lr * lr * lr;
  const m = mr * mr * mr;
  const s = sr * sr * sr;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function hexParaOklab(hex: string): Oklab {
  return linearParaOklab(hexParaLinear(hex));
}

export function hexParaOklch(hex: string): Oklch {
  const { L, a, b } = hexParaOklab(hex);
  const h = (Math.atan2(b, a) * 180) / Math.PI;
  return { L, C: Math.hypot(a, b), h: h < 0 ? h + 360 : h };
}

function oklchToLinear({ L, C, h }: Oklch): Linear {
  const rad = (h * Math.PI) / 180;
  return oklabParaLinear({ L, a: C * Math.cos(rad), b: C * Math.sin(rad) });
}



const insideOfSrgb = (lin: Linear): boolean => lin.every((v) => v >= -1e-4 && v <= 1 + 1e-4);


export function oklchParaHex({ L, C, h }: Oklch): string {
  const Lc = Math.max(0, Math.min(1, L));
  const direct = oklchToLinear({ L: Lc, C, h });
  if (insideOfSrgb(direct)) return linearParaHex(direct);

  let fits = 0;
  let exceeds = C;
  for (let i = 0; i < 40; i += 1) {
    const mid = (fits + exceeds) / 2;
    if (insideOfSrgb(oklchToLinear({ L: Lc, C: mid, h }))) fits = mid;
    else exceeds = mid;
  }
  return linearParaHex(oklchToLinear({ L: Lc, C: fits, h }));
}


export function deltaEOklab(a: string, b: string): number {
  const x = hexParaOklab(a);
  const y = hexParaOklab(b);
  return Math.hypot(x.L - y.L, x.a - y.a, x.b - y.b);
}


export function compor(color: string, alpha: number, about: string): string {
  const c = hexParaRgb(color);
  const s = hexParaRgb(about);
  const a = Math.max(0, Math.min(1, alpha));
  return rgbParaHex({
    r: c.r * a + s.r * (1 - a),
    g: c.g * a + s.g * (1 - a),
    b: c.b * a + s.b * (1 - a),
  });
}




export const ESCADA_L = [
  0.9695, 0.9317, 0.8597, 0.7634, 0.6718, 0.5899, 0.5015, 0.4303, 0.3772, 0.339, 0.2278,
] as const;


export const CURVA_C = [
  0.11, 0.247, 0.486, 0.765, 1.021, 1.111, 1.0, 0.789, 0.63, 0.508, 0.334,
] as const;


export const K = 6;

const L0 = ESCADA_L[0];
const L10 = ESCADA_L[10];
const LK = ESCADA_L[K];
const CK = CURVA_C[K];


function lightnessOfStop(index: number, Lseed: number): number {
  const L = ESCADA_L[index] ?? LK;
  return index <= K
    ? L0 + (L - L0) * ((Lseed - L0) / (LK - L0))
    : Lseed + (L - LK) * ((L10 - Lseed) / (L10 - LK));
}


export function rampaDeSemente(seed: string): Rampa {
  const { L: Ls, C: Cs, h } = hexParaOklch(seed);
  const C0 = Cs / CK;
  const stops = ESCADA_L.map((_, i) =>
    oklchParaHex({ L: lightnessOfStop(i, Ls), C: C0 * (CURVA_C[i] ?? 1), h }),
  );
  stops[K] = normalizarHex(seed);
  return stops as unknown as Rampa;
}


export function indiceDoGrau(degree: Grau): number {
  return GRAUS.indexOf(degree);
}


export function stop(ramp: Rampa, index: number): string {
  return ramp[Math.max(0, Math.min(10, Math.round(index)))] ?? ramp[K];
}
