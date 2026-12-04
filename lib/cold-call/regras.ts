import { z } from "zod";

export const ETAPAS_DO_COLD_CALL = [
  { slug: "na-fila", name: "In queue", is_won: false, is_lost: false },
  { slug: "nao-atendeu", name: "No answer", is_won: false, is_lost: false },
  { slug: "caixa-postal", name: "Voicemail", is_won: false, is_lost: false },
  { slug: "follow-up", name: "Follow-up", is_won: false, is_lost: false },
  { slug: "reuniao-pedida", name: "Meeting requested", is_won: false, is_lost: false },
  { slug: "ganho", name: "Won", is_won: true, is_lost: false },
  { slug: "perdido", name: "Lost", is_won: false, is_lost: true },
] as const;

export const ETAPAS_DA_FILA: readonly string[] = ["na-fila", "nao-atendeu", "caixa-postal"];

export const RESULTADOS = {
  nao_atendeu: { rotulo: "No answer", etapa: "nao-atendeu" },
  caixa_postal: { rotulo: "Voicemail", etapa: "caixa-postal" },
  follow_up: { rotulo: "Follow-up", etapa: "follow-up" },
  reuniao: { rotulo: "Asked for a meeting", etapa: "reuniao-pedida" },
  sem_interesse: { rotulo: "Not interested", perde: true },
  numero_errado: { rotulo: "Wrong number", perde: true },
  removido: { rotulo: "Removed from the queue", perde: true },
} as const;

export type ResultadoDaLigacao = keyof typeof RESULTADOS;

export const MOTIVOS_DE_PERDA_DO_COLD_CALL: readonly string[] = Object.values(RESULTADOS).flatMap((r) =>
  "perde" in r ? [r.rotulo] : [],
);

export function comMotivosDoColdCall(settings: unknown): Record<string, unknown> | null {
  const base =
    settings && typeof settings === "object" && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {};
  const currentItems: unknown[] = Array.isArray(base.lost_reasons) ? base.lost_reasons : [];
  const labels = new Set(currentItems.map((e) => (typeof e === "string" ? e : (e as { label?: unknown } | null)?.label)));
  const missing = MOTIVOS_DE_PERDA_DO_COLD_CALL.filter((m) => !labels.has(m));
  return missing.length ? { ...base, lost_reasons: [...currentItems, ...missing] } : null;
}

export const RESULTADOS_DA_LIGACAO: readonly ResultadoDaLigacao[] = [
  "nao_atendeu",
  "caixa_postal",
  "follow_up",
  "reuniao",
  "sem_interesse",
  "numero_errado",
];

export const resultadoSchema = z.object({
  lead_id: z.string().uuid(),
  resultado: z.enum(Object.keys(RESULTADOS) as [ResultadoDaLigacao, ...ResultadoDaLigacao[]]),
  nota: z.string().trim().max(1000).optional(),
});

export const roteiroSchema = z.object({ roteiro: z.string().trim().min(1).max(10_000) });

const configSchema = z.object({ ativo: z.literal(true), roteiro: z.string().default("") });

export function configDoFunil(settings: unknown): { roteiro: string } | null {
  const raw = (settings as { cold_call?: unknown } | null)?.cold_call;
  const read = configSchema.safeParse(raw);
  return read.success ? { roteiro: read.data.roteiro } : null;
}

const SCRIPTS_DEFAULT: Record<"pt" | "es" | "en", string> = {
  pt: `# Opening
- Hi, am I speaking with someone from [lead name]?
- My name is [your name], from [your company]. I know this call wasn't scheduled. Can I take 30 seconds to tell you why I'm calling, and then you decide if we continue?

# If the person lets you
- [Positive reply] I'm calling because we work with [what you offer]. How do you handle that today?
- [Interest] Would it make sense to set up a quick conversation so I can explain it properly? What day works for you?
- [Booked] Confirm name, email and time to send the invitation.

# If the person stalls
- [No time] No problem. What's the best time for me to call again?
- [Already have one] Got it. What would make you look at another option?
- [Send it by message] Sure, I'll send it. Is this number the best one for that?
- [Not the right person] Who handles that there? Can you give me their name and the best time?`,
  es: `# Opening
- Hi, am I speaking with someone from [lead name]?
- My name is [your name], from [your company]. I know this call wasn't scheduled. Can you give me 30 seconds to tell you why, and then you decide if we continue?

# If the person lets you
- [Positive reply] I'm calling because we work with [what you offer]. How do you handle that today?
- [Interest] Would it make sense to set up a short conversation so I can explain it properly? What day works for you?
- [Booked] Confirm name, email and time to send the invitation.

# If the person stalls
- [No time] No problem. What's the best time to call you back?
- [Already have one] I understand. What would make you look at another option?
- [Send it by message] Sure, I'll send it. Is this number the best one for that?
- [Not the right person] Who handles that? Can you give me their name and the best time?`,
  en: `# Opening
- Hi, am I speaking with someone from [lead name]?
- My name is [your name], from [your company]. I know this call wasn't scheduled. Can I take 30 seconds to tell you why I'm calling, and then you decide if we go on?

# If they let you continue
- [Positive answer] I'm calling because we work with [what you offer]. How do you handle that today?
- [Interested] Would it make sense to book a short call so I can walk you through it? Which day works for you?
- [Booked] Confirm name, email and time to send the invite.

# If they push back
- [No time] No problem. When is a better time to call you back?
- [Already have one] Got it. What would make you look at another option?
- [Send it by message] Sure, I'll send it. Is this number the best one for that?
- [Not the decision maker] Who takes care of that? Could you give me their name and the best time to reach them?`,
};

export function roteiroPadrao(language: string): string {
  return language === "es" ? SCRIPTS_DEFAULT.es : language === "en" ? SCRIPTS_DEFAULT.en : SCRIPTS_DEFAULT.pt;
}

export type LinhaDoRoteiro =
  | { tipo: "titulo"; texto: string }
  | { tipo: "fala"; marca: string | null; texto: string };

export function linhasDoRoteiro(script: string, dataLocal: { negocio: string; quemLiga: string; suaEmpresa?: string }): LinhaDoRoteiro[] {
  const filled = script
    .replace(/\[(?:sua empresa|tu empresa|your company)\]/gi, () => dataLocal.suaEmpresa ?? "")
    .replace(/\[(?:nome d[ao] )?(?:neg[oó]cio|empresa|lead|cliente)\]/gi, () => dataLocal.negocio)
    .replace(/\[(?:nombre del? )?(?:negocio|empresa|lead|cliente)\]/gi, () => dataLocal.negocio)
    .replace(/\[(?:lead|client|business|company)(?: name)?\]/gi, () => dataLocal.negocio)
    .replace(/\[(?:seu nome|meu nome|nome de quem liga|tu nombre|mi nombre|your name|my name)\]/gi, () => dataLocal.quemLiga)
    .replace(/\*\*(.+?)\*\*/g, "$1");
  const rows: LinhaDoRoteiro[] = [];
  for (const rawLocal of filled.split("\n")) {
    const row = rawLocal.trim();
    if (!row) continue;
    if (row.startsWith("#")) {
      rows.push({ tipo: "titulo", texto: row.replace(/^#+\s*/, "") });
      continue;
    }
    const withoutMarker = row.replace(/^[-•]\s*/, "");
    const brand = withoutMarker.match(/^\[([^\]]+)\]\s*/);
    rows.push({
      tipo: "fala",
      marca: brand ? brand[1]! : null,
      texto: brand ? withoutMarker.slice(brand[0].length) : withoutMarker,
    });
  }
  return rows;
}

export interface LeadDaFila {
  id: string;
  etapa: string;
  tentativas: number;
  ultima_tentativa_em: string | null;
  criado_em: string;
}

export function ordenarFila<T extends LeadDaFila>(leads: readonly T[]): T[] {
  return leads
    .filter((l) => ETAPAS_DA_FILA.includes(l.etapa))
    .sort((a, b) => {
      if (a.tentativas !== b.tentativas) return a.tentativas - b.tentativas;
      const when = (l: T) => l.ultima_tentativa_em ?? l.criado_em;
      return when(a).localeCompare(when(b));
    });
}

const REASONS_OF_REJECTION: readonly string[] = ["user_ended", "declined", "rejected", "busy", "do_not_disturb"];

export type ComoTerminou = "recusada" | "sem_resposta" | "encerrada";

export function comoTerminou(end: { end_reason: string | null; atendida: boolean; porMim: boolean }): ComoTerminou {
  if (end.porMim || end.atendida) return "encerrada";
  if (end.end_reason === "timeout") return "sem_resposta";
  return REASONS_OF_REJECTION.includes(end.end_reason ?? "") ? "recusada" : "encerrada";
}

export function caminhoDaLigacao(
  voice: { configured: boolean; paired: boolean } | null | undefined,
  contactId: string | null | undefined,
  notEnable: MotivoParaNaoLigar | null = null,
): "crm" | "discador" | "indefinido" | "nao-ligar" {
  if (notEnable) return "nao-ligar";
  if (!voice) return "indefinido";
  return voice.configured && voice.paired && contactId ? "crm" : "discador";
}

export type MotivoParaNaoLigar = "bloqueado" | "pessoal" | "anonimizado";

export function motivoParaNaoLigar(
  contact: { is_blocked?: boolean | null; is_personal?: boolean | null; is_anonymized?: boolean | null } | null | undefined,
): MotivoParaNaoLigar | null {
  if (contact?.is_blocked) return "bloqueado";
  if (contact?.is_personal) return "pessoal";
  if (contact?.is_anonymized) return "anonimizado";
  return null;
}

export function aceitaResultadoDaLigacao(notEnableLocal: MotivoParaNaoLigar | null | undefined): boolean {
  return !notEnableLocal;
}

export const ROTULO_DE_NAO_LIGAR: Record<MotivoParaNaoLigar, string> = {
  bloqueado: "Asked not to be contacted",
  pessoal: "Personal contact",
  anonimizado: "Anonymized contact",
};
