/** A LISTA DA CAMPANHA DE VOLTA PARA QUEM OPERA (issue #4360). */

import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { recusaRegistrada } from "@/lib/lgpd/recusa-registrada";

/**
 * As marcas de um contato do CRM que tiram a empresa do arquivo
 * (`contacts`). `telefone` é por onde ele foi achado:
 */
export type ContatoDaLista = {
  id: string;
  telefone?: string | null;
  is_blocked?: boolean | null;
  is_personal?: boolean | null;
  is_anonymized?: boolean | null;
  consent?: unknown;
};

/** O mínimo de um candidato que a régua e o CSV leem (`prospecting_candidates`). */
// `type` e não `interface`: `pg` exige `Record<string, any>` no genérico do
// `query<>`, e só o alias ganha índice implícito.
export type CandidatoDaLista = {
  status?: string;
  attempted_at?: string | Date | null;
  /** Coluna `phone` da linha; `data.phone` é a mesma coisa no caminho da busca. */
  phone?: string | null;
  contact_id?: string | null;
  /** A cascata de LGPD apagou esta linha (`suppression_salt` semeado, migration 0370). */
  suprimida?: boolean | null;
  /** A conversa da abordagem recebeu mensagem da empresa (`conversations.last_inbound_at`). */
  respondeu?: boolean | null;
  /** Os contatos do CRM desta empresa, ligados por `ligarContatos`. */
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

/**
 * A régua ÚNICA de "ainda não abordada". A rota do CSV e o contador da tela
 * chamam esta função — duas cópias divergiriam no primeiro ajuste, e o botão …
 */
export function naoAbordada(c: CandidatoDaLista): boolean {
  // Tentativa registrada = a empresa foi (ou está sendo) abordada. `sending` e
  // `sent` já caem aqui pelo status;
  if (c.attempted_at != null) return false;
  if (c.status !== "new" && c.status !== "queued") return false;
  // O canal já respondeu que este número não tem WhatsApp: abordar seria
  // escrever (e pagar) uma mensagem que ninguém recebe.
  if (c.data.whatsapp?.existe === false) return false;
  return Boolean(c.data.phone ?? c.phone);
}

/** Por que uma empresa não sai no arquivo. A ordem é a de precedência. */
export const MOTIVOS_FORA_DA_LISTA = ["dados_apagados", "pediu_para_parar", "ficha_pessoal"] as const;
export type MotivoForaDaLista = (typeof MOTIVOS_FORA_DA_LISTA)[number];

/**
 * A régua ÚNICA de "esta empresa não sai em arquivo nenhum" (D13). `null` é
 * "pode sair". Vale para os dois modos:
 */
export function motivoForaDaLista(c: CandidatoDaLista): MotivoForaDaLista | null {
  const contatos = c.contatos ?? [];
  if (c.suprimida === true || contatos.some((k) => k.is_anonymized === true)) return "dados_apagados";
  if (contatos.some((k) => k.is_blocked === true || recusaRegistrada(k.consent, "marketing")))
    return "pediu_para_parar";
  if (contatos.some((k) => k.is_personal === true)) return "ficha_pessoal";
  return null;
}

/** As duas listas que a rota entrega (`?quem=`). */
export const LISTAS = ["nao_abordadas", "todas"] as const;
export type QualLista = (typeof LISTAS)[number];

/** A empresa entra no arquivo `quem`? Uma função só para a rota e o resumo. */
export function entraNaLista(c: CandidatoDaLista, quem: QualLista): boolean {
  if (motivoForaDaLista(c) !== null) return false;
  return quem === "todas" ? true : naoAbordada(c);
}

/** A régua de `quem=todas`: a lista inteira, menos quem nunca sai (D13). */
export function naLista(c: CandidatoDaLista): boolean {
  return entraNaLista(c, "todas");
}

/** O que aconteceu com a empresa, na coluna `situacao` do arquivo completo. */
export const SITUACOES_DA_EMPRESA = [
  "respondeu",
  "abordada",
  "send not confirmed",
  "not contacted",
  "out of the queue",
] as const;
export type SituacaoDaEmpresa = (typeof SITUACOES_DA_EMPRESA)[number];

/**
 * A coluna promete o que ACONTECEU com cada empresa, então cada valor só é dito
 * quando a fonte dele confirma:
 */
export function situacaoDaEmpresa(c: CandidatoDaLista): SituacaoDaEmpresa {
  if (c.respondeu === true) return "respondeu";
  if (c.status === "sent") return "abordada";
  if (c.attempted_at != null || c.status === "sending") return "send not confirmed";
  if (naoAbordada(c)) return "not contacted";
  return "out of the queue";
}

export interface ResumoDaLista {
  /** Linhas lidas da campanha (até o teto da rota). */
  total: number;
  /** Quantas o arquivo `quem=nao_abordadas` leva. */
  nao_abordadas: number;
  /** Quantas o arquivo `quem=todas` leva. */
  todas: number;
  /** Quantas nenhum arquivo leva, por motivo. */
  fora_da_lista: Record<MotivoForaDaLista, number>;
}

/** A contagem que a tela mostra, sobre a lista INTEIRA da campanha — a mesma régua do arquivo. */
export function resumoDaLista(candidatos: readonly CandidatoDaLista[]): ResumoDaLista {
  const fora: Record<MotivoForaDaLista, number> = {
    dados_apagados: 0,
    pediu_para_parar: 0,
    ficha_pessoal: 0,
  };
  for (const c of candidatos) {
    const motivo = motivoForaDaLista(c);
    if (motivo) fora[motivo] += 1;
  }
  return {
    total: candidatos.length,
    nao_abordadas: candidatos.filter((c) => entraNaLista(c, "nao_abordadas")).length,
    todas: candidatos.filter((c) => entraNaLista(c, "todas")).length,
    fora_da_lista: fora,
  };
}

/** Os telefones pelos quais o contato de uma empresa pode estar gravado (E.164 com `+`). */
export function telefonesDaEmpresa(c: CandidatoDaLista): string[] {
  const bruto = c.phone ?? c.data.phone;
  return bruto ? phoneLookupVariants(bruto) : [];
}

/**
 * Pendura em cada empresa os contatos do CRM que são dela: pelo `contact_id` da
 * linha ou por qualquer grafia do telefone.
 */
export function ligarContatos(
  candidatos: readonly CandidatoDaLista[],
  contatos: readonly ContatoDaLista[],
): CandidatoDaLista[] {
  const porId = new Map<string, ContatoDaLista[]>();
  const porTelefone = new Map<string, ContatoDaLista[]>();
  for (const k of contatos) {
    porId.set(k.id, [...(porId.get(k.id) ?? []), k]);
    if (k.telefone) porTelefone.set(k.telefone, [...(porTelefone.get(k.telefone) ?? []), k]);
  }
  return candidatos.map((c) => {
    const achados = [
      ...(c.contact_id ? (porId.get(c.contact_id) ?? []) : []),
      ...telefonesDaEmpresa(c).flatMap((t) => porTelefone.get(t) ?? []),
    ];
    return { ...c, contatos: achados };
  });
}

/**
 * As colunas do arquivo, na ordem do modelo de importação. Cada nome existe em
 * `COLUNAS` de `planilha.ts` (nenhuma coluna que o importador descartaria em …
 */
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

const SEPARADOR = ";";

/**
 * Telefone E.164 passa intacto pela neutralização de fórmula: o `'` na frente
 * de `+5511…` quebraria o `normalizeProspectPhone` na reimportação — o número …
 */
const TELEFONE_FORMATADO = /^\+[\d\s().-]+$/;

function neutralizarFormula(trecho: string): string {
  if (!/^[=+\-@\t\r]/.test(trecho)) return trecho;
  if (TELEFONE_FORMATADO.test(trecho)) return trecho;
  return `'${trecho}`;
}

/**
 * RFC 4180 com `;` de separador (Excel em pt-BR) e célula que começa com
 * caractere de fórmula neutralizada — a mesma regra do export de contatos …
 */
function celula(valor: unknown): string {
  if (valor === null || valor === undefined) return "";
  const texto = neutralizarFormula(String(valor).replace(/\s+/g, " ").trim());
  if (texto.includes(SEPARADOR) || texto.includes('"') || /[\n\r]/.test(texto)) {
    return `"${texto.replace(/"/g, '""')}"`;
  }
  return texto;
}

/** Os valores de uma linha, na ordem de `COLUNAS_DA_LISTA`. */
function valoresDaEmpresa(c: CandidatoDaLista): string[] {
  const emails = (c.data.emails ?? []).filter(Boolean).slice(0, 5).join(" ");
  const redes = (c.data.socials ?? []).filter(Boolean).slice(0, 15).join(" ");
  return [
    c.data.name ?? "",
    c.data.phone ?? c.phone ?? "",
    c.data.website ?? "",
    c.data.category ?? "",
    c.data.address ?? "",
    emails,
    redes,
  ];
}

/**
 * O arquivo inteiro. Começa com BOM porque é o que faz o Excel em português
 * abrir o acento certo, e o importador já remove BOM (`decodificarCsv`).
 */
export function csvDaLista(
  candidatos: readonly CandidatoDaLista[],
  opcoes: {
    comSituacao?: boolean;
    /**
     * A situação no idioma de quem vai ler a planilha. A rota passa o idioma da
     * organização; o padrão é o português, como os nomes das colunas.
     */
    rotuloDaSituacao?: (situacao: SituacaoDaEmpresa) => string;
  } = {},
): string {
  const comSituacao = opcoes.comSituacao === true;
  const rotulo = opcoes.rotuloDaSituacao ?? ((s: SituacaoDaEmpresa) => s);
  const cabecalho = comSituacao ? [...COLUNAS_DA_LISTA, COLUNA_DA_SITUACAO] : [...COLUNAS_DA_LISTA];
  const linhas = [
    cabecalho.join(SEPARADOR),
    ...candidatos.map((c) =>
      (comSituacao ? [...valoresDaEmpresa(c), rotulo(situacaoDaEmpresa(c))] : valoresDaEmpresa(c))
        .map(celula)
        .join(SEPARADOR),
    ),
  ];
  return `\uFEFF${linhas.join("\r\n")}\r\n`;
}

/**
 * `lista-<campanha>-AAAA-MM-DD.csv` (ou `lista-completa-…` para a lista
 * inteira), sem acento, espaço nem aspas no nome.
 */
export function nomeDoArquivoDaLista(
  nomeDaCampanha: string,
  agora: Date,
  quem: QualLista = "nao_abordadas",
): string {
  const dia = agora.toISOString().slice(0, 10);
  const apelido = nomeDaCampanha
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `lista-${quem === "todas" ? "completa-" : ""}${apelido || "prospeccao"}-${dia}.csv`;
}
