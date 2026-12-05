
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { recordedRejection } from "@/lib/lgpd/recusa-registrada";

export type ContatoDaLista = {
  id: string;
  telefone?: string | null;
  is_blocked?: boolean | null;
  is_personal?: boolean | null;
  is_anonymized?: boolean | null;
  consent?: unknown;
};

export type CandidatoDaLista = {
  status?: string;
  attempted_at?: string | Date | null;
  phone?: string | null;
  contact_id?: string | null;
  suprimida?: boolean | null;
  respondeu?: boolean | null;
  contatos?: readonly ContatoDaLista[];
  data: {
    name?: string | null;
    phone?: string | null;
    website?: string | null;
    category?: string | null;
    address?: string | null;
    emails?: readonly string[] | null;
    socials?: readonly string[] | null;
    whatsapp?: { existe: boolean } | null;
  };
}

export function naoAbordada(c: CandidatoDaLista): boolean {
  if (c.attempted_at != null) return false;
  if (c.status !== "new" && c.status !== "queued") return false;
  if (c.data.whatsapp?.existe === false) return false;
  return Boolean(c.data.phone ?? c.phone);
}

export const MOTIVOS_FORA_DA_LISTA = ["dados_apagados", "pediu_para_parar", "ficha_pessoal"] as const;
export type MotivoForaDaLista = (typeof MOTIVOS_FORA_DA_LISTA)[number];

export function motivoForaDaLista(c: CandidatoDaLista): MotivoForaDaLista | null {
  const contacts = c.contatos ?? [];
  if (c.suprimida === true || contacts.some((k) => k.is_anonymized === true)) return "dados_apagados";
  if (contacts.some((k) => k.is_blocked === true || recordedRejection(k.consent, "marketing")))
    return "pediu_para_parar";
  if (contacts.some((k) => k.is_personal === true)) return "ficha_pessoal";
  return null;
}

export const LISTAS = ["nao_abordadas", "todas"] as const;
export type QualLista = (typeof LISTAS)[number];

export function entraNaLista(c: CandidatoDaLista, who: QualLista): boolean {
  if (motivoForaDaLista(c) !== null) return false;
  return who === "todas" ? true : naoAbordada(c);
}

export function naLista(c: CandidatoDaLista): boolean {
  return entraNaLista(c, "todas");
}

export const SITUACOES_DA_EMPRESA = [
  "respondeu",
  "abordada",
  "send not confirmed",
  "not contacted",
  "out of the queue",
] as const;
export type SituacaoDaEmpresa = (typeof SITUACOES_DA_EMPRESA)[number];

export function situacaoDaEmpresa(c: CandidatoDaLista): SituacaoDaEmpresa {
  if (c.respondeu === true) return "respondeu";
  if (c.status === "sent") return "abordada";
  if (c.attempted_at != null || c.status === "sending") return "send not confirmed";
  if (naoAbordada(c)) return "not contacted";
  return "out of the queue";
}

export interface ResumoDaLista {
  total: number;
  nao_abordadas: number;
  todas: number;
  fora_da_lista: Record<MotivoForaDaLista, number>;
}

export function resumoDaLista(candidates: readonly CandidatoDaLista[]): ResumoDaLista {
  const outside: Record<MotivoForaDaLista, number> = {
    dados_apagados: 0,
    pediu_para_parar: 0,
    ficha_pessoal: 0,
  };
  for (const c of candidates) {
    const reason = motivoForaDaLista(c);
    if (reason) outside[reason] += 1;
  }
  return {
    total: candidates.length,
    nao_abordadas: candidates.filter((c) => entraNaLista(c, "nao_abordadas")).length,
    todas: candidates.filter((c) => entraNaLista(c, "todas")).length,
    fora_da_lista: outside,
  };
}

export function telefonesDaEmpresa(c: CandidatoDaLista): string[] {
  const raw = c.phone ?? c.data.phone;
  return raw ? phoneLookupVariants(raw) : [];
}

export function ligarContatos(
  candidatesLocal: readonly CandidatoDaLista[],
  contactsLocal: readonly ContatoDaLista[],
): CandidatoDaLista[] {
  const byId = new Map<string, ContatoDaLista[]>();
  const byPhone = new Map<string, ContatoDaLista[]>();
  for (const k of contactsLocal) {
    byId.set(k.id, [...(byId.get(k.id) ?? []), k]);
    if (k.telefone) byPhone.set(k.telefone, [...(byPhone.get(k.telefone) ?? []), k]);
  }
  return candidatesLocal.map((c) => {
    const matches = [
      ...(c.contact_id ? (byId.get(c.contact_id) ?? []) : []),
      ...telefonesDaEmpresa(c).flatMap((t) => byPhone.get(t) ?? []),
    ];
    return { ...c, contatos: matches };
  });
}

export const COLUNAS_DA_LISTA = [
  "empresa",
  "telefone",
  "site",
  "segmento",
  "endereco",
  "email",
  "redes",
] as const;

export const COLUNA_DA_SITUACAO = "situacao";

const SEPARATOR = ";";

const PHONE_FORMATTED = /^\+[\d\s().-]+$/;

function neutralizeFormula(excerpt: string): string {
  if (!/^[=+\-@\t\r]/.test(excerpt)) return excerpt;
  if (PHONE_FORMATTED.test(excerpt)) return excerpt;
  return `'${excerpt}`;
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  const text = neutralizeFormula(String(value).replace(/\s+/g, " ").trim());
  if (text.includes(SEPARATOR) || text.includes('"') || /[\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

function valuesOfCompany(c: CandidatoDaLista): string[] {
  const emails = (c.data.emails ?? []).filter(Boolean).slice(0, 5).join(" ");
  const networks = (c.data.socials ?? []).filter(Boolean).slice(0, 15).join(" ");
  return [
    c.data.name ?? "",
    c.data.phone ?? c.phone ?? "",
    c.data.website ?? "",
    c.data.category ?? "",
    c.data.address ?? "",
    emails,
    networks,
  ];
}

export function csvDaLista(
  candidatesLocal2: readonly CandidatoDaLista[],
  options: {
    comSituacao?: boolean;
    rotuloDaSituacao?: (statusLocal: SituacaoDaEmpresa) => string;
  } = {},
): string {
  const withStatus = options.comSituacao === true;
  const label = options.rotuloDaSituacao ?? ((s: SituacaoDaEmpresa) => s);
  const header = withStatus ? [...COLUNAS_DA_LISTA, COLUNA_DA_SITUACAO] : [...COLUNAS_DA_LISTA];
  const rows = [
    header.join(SEPARATOR),
    ...candidatesLocal2.map((c) =>
      (withStatus ? [...valuesOfCompany(c), label(situacaoDaEmpresa(c))] : valuesOfCompany(c))
        .map(cell)
        .join(SEPARATOR),
    ),
  ];
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

export function nomeDoArquivoDaLista(
  nameOfCampaign: string,
  now: Date,
  whoLocal: QualLista = "nao_abordadas",
): string {
  const day = now.toISOString().slice(0, 10);
  const nickname = nameOfCampaign
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `lista-${whoLocal === "todas" ? "completa-" : ""}${nickname || "prospeccao"}-${day}.csv`;
}
