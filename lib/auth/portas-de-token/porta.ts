


export const FORMA_DE_UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";


export type ModeloDePorta =
  | string
  | { caminho: string; segmentos: Record<string, string>; amostras: Record<string, string> };

export function caminhoDoModelo(model: ModeloDePorta): string {
  return typeof model === "string" ? model : model.caminho;
}

const BROAD_CLASS = /[/.*]|^\[\^\/\]\+$/;

function escape(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
}

export function portaDeToken(model: ModeloDePorta): RegExp {
  const path = caminhoDoModelo(model);
  const segments = typeof model === "string" ? {} : model.segmentos;
  const samples = typeof model === "string" ? {} : model.amostras;
  if (!path.startsWith("/api/v1/")) throw new Error(`port outside /api/v1: ${path}`);

  const names = new Set<string>();
  const parts = path
    .slice(1)
    .split("/")
    .map((part) => {
      const dynamic = /^\[(.+)\]$/.exec(part);
      if (!dynamic) return escape(part);
      const name = dynamic[1] ?? "";
      if (name.startsWith("...") || name.startsWith("[")) throw new Error(`catch-all doesn't get an entry: ${path}`);
      names.add(name);

      return `(?:${segments[name] ?? FORMA_DE_UUID})`;
    });

  for (const [name, classValue] of Object.entries(segments)) {
    if (!names.has(name)) throw new Error(`segment ${name} doesn't exist in ${path}`);
    if (BROAD_CLASS.test(classValue)) throw new Error(`class too broad: ${name}`);
    const sample = samples[name];
    if (sample === undefined) throw new Error(`the sample for ${name} is missing`);
    if (!new RegExp(`^(?:${classValue})$`, "i").test(sample)) {
      throw new Error(`sample ${sample} doesn't fit the class of ${name}`);
    }
  }
  for (const name of Object.keys(samples)) {
    if (!names.has(name)) throw new Error(`segment ${name} doesn't exist in ${path}`);
  }

  return new RegExp(`^\\/${parts.join("\\/")}$`, "i");
}
