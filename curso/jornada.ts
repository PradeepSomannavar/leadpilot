import { z } from "zod";

const id = z.string().regex(/^[a-z0-9-]+$/);
const text = z.string().trim().min(1);
const Scene = z.object({ id, titulo: text, cliente: text, operacao: text, valor: text, captura: text }).strict();
const Journey = z.object({
  id, titulo: text, empresa: text, contexto: text, resultado: text,
  tipo: z.enum(["roteiro-demonstrativo", "execucao-observada"]), nota: text,
  dependencias: text,
  montagem: z.array(z.object({ modulo: id, licao: id, porque: text }).strict()).min(1),
  cenas: z.array(Scene).min(1),
}).strict();
export const Niche = z.object({ id, titulo: text, resumo: text, jornadas: z.array(Journey).min(1) }).strict();
export type Niche = z.infer<typeof Niche>;

type ReferencedModule = { id: string; licoes: Array<{ id: string }> };
export function validateJourneys(niches: unknown[], modules: ReferencedModule[], captures: Record<string, unknown>): void {
  const unique = (ids: string[], context: string) => {
    if (new Set(ids).size !== ids.length) throw new Error(`${context}: ids repetidos`);
  };
  const data = niches.map((n) => Niche.parse(n));
  unique(data.map((n) => n.id), "nichos");
  for (const n of data) {
    unique(n.jornadas.map((j) => j.id), n.id);
    for (const j of n.jornadas) {
      const context = `${n.id}/${j.id}`;
      unique(j.cenas.map((c) => c.id), context);
      for (const ref of j.montagem) {
        if (!modules.some((m) => m.id === ref.modulo && m.licoes.some((l) => l.id === ref.licao))) {
          throw new Error(`${context}: lição ausente ${ref.modulo}/${ref.licao}`);
        }
      }
      for (const c of j.cenas) {
        const cap = Object.hasOwn(captures, c.captura) ? captures[c.captura] : null;
        const photo = cap && typeof cap === "object" && "foto" in cap ? cap.foto : null;
        if (typeof photo !== "string" || !/^(?:fotos|capturas)\/[a-zA-Z0-9_./-]+\.(png|webp|jpe?g)$/.test(photo) || photo.split("/").includes("..")) {
          throw new Error(`${context}/${c.id}: foto ausente ou inválida (${c.captura})`);
        }
      }
    }
  }
}
