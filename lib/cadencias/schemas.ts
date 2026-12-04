
import { z } from "zod";


const WEEKDAYS = ["seg", "ter", "qua", "qui", "sex", "sab", "dom"] as const;

const emailStepSchema = z.object({
  id: z.string().min(1).max(200),
  tipo: z.literal("email"),
  assunto: z.string().max(300),
  corpo: z.string().max(20_000),
  mesmaConversa: z.boolean(),
});

const waitStepSchema = z.object({
  id: z.string().min(1).max(200),
  tipo: z.literal("espera"),
  diasUteis: z.number().int().min(1).max(365),
});

const conditionOfBranchSchema = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("abriu"), vezes: z.number().int().min(1).max(50), dentroDeDias: z.number().int().min(1).max(365) }),
  z.object({ tipo: z.literal("clicou"), dentroDeDias: z.number().int().min(1).max(365) }),
  z.object({ tipo: z.literal("respondeu"), dentroDeDias: z.number().int().min(1).max(365) }),
]);

const whatsappStepSchema = z.object({
  id: z.string().min(1).max(200),
  tipo: z.literal("whatsapp"),
  mensagem: z.string().max(4096),
});

const taskStepSchema = z.object({
  id: z.string().min(1).max(200),
  tipo: z.literal("tarefa"),
  titulo: z.string().max(300),
  prazoDias: z.number().int().min(0).max(365),
});


type EntryStep =
  | z.infer<typeof emailStepSchema>
  | z.infer<typeof waitStepSchema>
  | z.infer<typeof whatsappStepSchema>
  | z.infer<typeof taskStepSchema>
  | {
      id: string;
      tipo: "ramo";
      condicao: z.infer<typeof conditionOfBranchSchema>;
      sim: EntryStep[];
      nao: EntryStep[];
    };

const branchStepSchema: z.ZodType<Extract<EntryStep, { tipo: "ramo" }>> = z.lazy(() =>
  z.object({
    id: z.string().min(1).max(200),
    tipo: z.literal("ramo"),
    condicao: conditionOfBranchSchema,
    sim: z.array(passoSchema).max(200),
    nao: z.array(passoSchema).max(200),
  }),
);



export const passoSchema: z.ZodType<EntryStep> = z.lazy(() =>
  z.union([emailStepSchema, waitStepSchema, branchStepSchema, whatsappStepSchema, taskStepSchema]),
);


function structureLimited(value: unknown): boolean {
  if (!Array.isArray(value)) return false;
  const queue = value.map((step) => ({ passo: step, nivel: 1 }));
  const ids = new Set<string>();
  let total = 0;
  while (queue.length) {
    const item = queue.pop()!;
    if (++total > 500 || item.nivel > 50 || !item.passo || typeof item.passo !== "object") return false;
    const p = item.passo as Record<string, unknown>;
    if (typeof p.id !== "string" || ids.has(p.id)) return false;
    ids.add(p.id);
    if (p.tipo === "ramo") {
      if (!Array.isArray(p.sim) || !Array.isArray(p.nao)) return false;
      for (const step of [...p.sim, ...p.nao]) queue.push({ passo: step, nivel: item.nivel + 1 });
    }
  }
  return true;
}
const stepsSchema = z.unknown().refine(structureLimited, "Repeated steps or tree above the technical limit.").pipe(z.array(passoSchema).max(500));

export const configuracaoDaCadenciaSchema = z.object({
  tagDoSegmento: z.string().trim().max(80),
  somenteEmailValidado: z.boolean(),
  caixaPadraoId: z.string().max(80).nullable(),
  janela: z.object({
    inicio: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    fim: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
    dias: z.array(z.enum(WEEKDAYS)).max(7),
  }),
  fuso: z.string().trim().min(1).max(80).refine((v) => {
    try { new Intl.DateTimeFormat(undefined, { timeZone: v }); return true; } catch { return false; }
  }, "Invalid time zone."),
  limiteDiarioPorCaixa: z.number().int().min(1).max(10_000),
  paradas: z.object({
    respondeu: z.boolean(),
    bounce: z.boolean(),
    descadastro: z.boolean(),
    ganhoOuPerdido: z.boolean(),
  }),
});

export const criarCadenciaSchema = z.object({
  name: z.string().trim().min(1).max(160),
  tagDoSegmento: z.string().trim().max(80).optional(),
});

export const editarCadenciaSchema = z
  .object({
    name: z.string().trim().min(1).max(160).optional(),
    configuracao: configuracaoDaCadenciaSchema.optional(),
    passos: stepsSchema.optional(),
  })
  .refine((v) => v.name !== undefined || v.configuracao !== undefined || v.passos !== undefined, {
    message: "Nothing to update.",
  });

export const mudarStatusDaCadenciaSchema = z.object({
  status: z.enum(["ativa", "pausada", "rascunho"]),
});

export const inscreverLeadSchema = z.object({
  lead_id: z.string().uuid(),
  rastreio_consentido: z.boolean().optional().default(false),
});

export const listarCadenciasSchema = z.object({
  status: z.enum(["rascunho", "ativa", "pausada"]).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
