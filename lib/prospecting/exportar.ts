
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { recordedRejection } from "@/lib/lgpd/rejection-recorded";

export type ListContact = {
  id: string;
  telefone?: string | null;
  is_blocked?: boolean | null;
  is_personal?: boolean | null;
  is_anonymized?: boolean | null;
  consent?: unknown;
};

export type ListCandidate = {
  status?: string;
  attempted_at?: string | Date | null;
  phone?: string | null;
  contact_id?: string | null;
  suprimida?: boolean | null;
  respondeu?: boolean | null;
  contatos?: readonly ListContact[];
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

export function isNotContacted(c: ListCandidate): boolean {
  if (c.attempted_at != null) return false;
  if (c.status !== "new" && c.status !== "queued") return false;
  if (c.data.whatsapp?.existe === false) return false;
  return Boolean(c.data.phone ?? c.phone);
}

export const OUTSIDE_LIST_REASONS = ["dados_apagados", "pediu_para_parar", "ficha_pessoal"] as const;
export type OutsideListReason = (typeof OUTSIDE_LIST_REASONS)[number];

export function outsideListReason(c: ListCandidate): OutsideListReason | null {
  const contacts = c.contatos ?? [];
  if (c.suprimida === true || contacts.some((k) => k.is_anonymized === true)) return "dados_apagados";
  if (contacts.some((k) => k.is_blocked === true || recordedRejection(k.consent, "marketing")))
    return "pediu_para_parar";
  if (contacts.some((k) => k.is_personal === true)) return "ficha_pessoal";
  return null;
}

export const LISTS = ["nao_abordadas", "todas"] as const;
export type ListChoice = (typeof LISTS)[number];

export function qualifiesForList(c: ListCandidate, who: ListChoice): boolean {
  if (outsideListReason(c) !== null) return false;
  return who === "todas" ? true : isNotContacted(c);
}

export function isOnList(c: ListCandidate): boolean {
  return qualifiesForList(c, "todas");
}

export const COMPANY_STATUSES = [
  "respondeu",
  "abordada",
  "send not confirmed",
  "not contacted",
  "out of the queue",
] as const;
export type CompanyStatus = (typeof COMPANY_STATUSES)[number];

export function companyStatus(c: ListCandidate): CompanyStatus {
  if (c.respondeu === true) return "respondeu";
  if (c.status === "sent") return "abordada";
  if (c.attempted_at != null || c.status === "sending") return "send not confirmed";
  if (isNotContacted(c)) return "not contacted";
  return "out of the queue";
}

export interface ListSummary {
  total: number;
  nao_abordadas: number;
  todas: number;
  fora_da_lista: Record<OutsideListReason, number>;
}

export function listSummary(candidates: readonly ListCandidate[]): ListSummary {
  const outside: Record<OutsideListReason, number> = {
    dados_apagados: 0,
    pediu_para_parar: 0,
    ficha_pessoal: 0,
  };
  for (const c of candidates) {
    const reason = outsideListReason(c);
    if (reason) outside[reason] += 1;
  }
  return {
    total: candidates.length,
    nao_abordadas: candidates.filter((c) => qualifiesForList(c, "nao_abordadas")).length,
    todas: candidates.filter((c) => qualifiesForList(c, "todas")).length,
    fora_da_lista: outside,
  };
}

export function companyPhones(c: ListCandidate): string[] {
  const raw = c.phone ?? c.data.phone;
  return raw ? phoneLookupVariants(raw) : [];
}

export function linkContacts(
  candidatesLocal: readonly ListCandidate[],
  contactsLocal: readonly ListContact[],
): ListCandidate[] {
  const byId = new Map<string, ListContact[]>();
  const byPhone = new Map<string, ListContact[]>();
  for (const k of contactsLocal) {
    byId.set(k.id, [...(byId.get(k.id) ?? []), k]);
    if (k.telefone) byPhone.set(k.telefone, [...(byPhone.get(k.telefone) ?? []), k]);
  }
  return candidatesLocal.map((c) => {
    const matches = [
      ...(c.contact_id ? (byId.get(c.contact_id) ?? []) : []),
      ...companyPhones(c).flatMap((t) => byPhone.get(t) ?? []),
    ];
    return { ...c, contatos: matches };
  });
}

export const LIST_COLUMNS = [
  "empresa",
  "telefone",
  "site",
  "segmento",
  "endereco",
  "email",
  "redes",
] as const;

export const STATUS_COLUMN = "situacao";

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

function valuesOfCompany(c: ListCandidate): string[] {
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

export function listCsv(
  candidatesLocal2: readonly ListCandidate[],
  options: {
    comSituacao?: boolean;
    rotuloDaSituacao?: (statusLocal: CompanyStatus) => string;
  } = {},
): string {
  const withStatus = options.comSituacao === true;
  const label = options.rotuloDaSituacao ?? ((s: CompanyStatus) => s);
  const header = withStatus ? [...LIST_COLUMNS, STATUS_COLUMN] : [...LIST_COLUMNS];
  const rows = [
    header.join(SEPARATOR),
    ...candidatesLocal2.map((c) =>
      (withStatus ? [...valuesOfCompany(c), label(companyStatus(c))] : valuesOfCompany(c))
        .map(cell)
        .join(SEPARATOR),
    ),
  ];
  return `\uFEFF${rows.join("\r\n")}\r\n`;
}

export function listFilename(
  nameOfCampaign: string,
  now: Date,
  whoLocal: ListChoice = "nao_abordadas",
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
