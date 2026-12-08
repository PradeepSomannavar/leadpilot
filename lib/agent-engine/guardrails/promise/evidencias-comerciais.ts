
export interface CommercialOfferEvidence {
  origem: EvidenceSource;
  referencia: string;
  titulo: string;
  conteudo: string;
}


export type EvidenceSource = "catalogo" | "conhecimento" | "servidor_externo";

const ORIGINS: readonly EvidenceSource[] = ["conhecimento", "catalogo", "servidor_externo"];

import { anonymize } from "@/lib/ai/anonymize";
import { canonicalizeSourceType, type SourceTypeId } from "@/lib/ai/rag/tipos-de-fonte";
import type { Queryable } from "../../queue/queue";

/**
 * Lista de PERMISSÃO, não de bloqueio: "Conversas anteriores" guarda o que o
 * CLIENTE escreveu, e um cliente não autoriza oferta.
 */
const OFFER_EVIDENCE_TYPES: ReadonlySet<SourceTypeId> = new Set([
  "faq",
  "documento",
  "catalogo",
]);

export function sourcesSupportingOffer(
  sources: readonly { id: string; source_type: string }[],
): string[] {
  return sources
    .filter((f) => {
      const type = canonicalizeSourceType(f.source_type);
      return type !== null && OFFER_EVIDENCE_TYPES.has(type);
    })
    .map((f) => f.id);
}


export async function loadSourcesSupportingOffer(
  db: Queryable,
  tenantId: string,
  agentSources: readonly string[],
): Promise<string[]> {
  if (agentSources.length === 0) return [];
  const { rows } = await db.query<{ id: string; source_type: string }>(
    "select id::text as id, source_type from ai_knowledge_sources where organization_id = $1 and id = any($2::uuid[])",
    [tenantId, agentSources],
  );
  return sourcesSupportingOffer(rows);
}

const MAX_EVIDENCE = 20;
const MAX_CHARACTERS = 16_000;
const MAX_PER_EVIDENCE = 4_000;


const MAX_COLLECTION_PER_ORIGIN = 100;
const MAX_CHARACTERS_PER_ORIGIN = 100_000;

function terms(value: string): Set<string> {
  return new Set(
    (
      value
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .match(/[a-z0-9]+(?:[.,][0-9]+)?/g) ?? []
    )
      .filter((t) => t.length >= 2)
      .map((t) => t.replace(",", ".")),
  );
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

export function createTurnCommercialEvidence(enabledSources: readonly string[]) {
  const sources = new Set(enabledSources);
  const evidenceItems = new Map<string, CommercialOfferEvidence>();


  function storeItem(evidence: CommercialOfferEvidence): boolean {
    const key = `${evidence.origem}:${evidence.referencia}`;
    evidenceItems.delete(key);
    // Nunca cortar uma frase: a ressalva no fim pode mudar toda a autorização.
    if (JSON.stringify(evidence).length > MAX_PER_EVIDENCE) return false;
    evidenceItems.set(key, evidence);
    const fromOrigin = () =>
      [...evidenceItems.entries()].filter(([, e]) => e.origem === evidence.origem);
    while (
      fromOrigin().length > MAX_COLLECTION_PER_ORIGIN ||
      JSON.stringify(fromOrigin().map(([, e]) => e)).length > MAX_CHARACTERS_PER_ORIGIN
    ) {
      const first = fromOrigin()[0]?.[0];
      if (first === undefined) break;
      evidenceItems.delete(first);
    }
    return true;
  }

  function recordKnowledge(result: unknown) {
    const r = object(result);
    if (!r || r.error || r.erro || r.ok === false) return;
    const excerpts = r.results ?? r.trechos;
    if (!Array.isArray(excerpts)) return;
    for (const item of excerpts) {
      const t = object(item);
      if (!t) continue;
      const source = text(t.knowledge_source_id);
      const id = text(t.chunk_id);
      const content = text(t.content);
      // Nem outro agente, nem o índice legado sem fonte identificável autorizam
      // uma oferta aqui. A consulta original continua disponível ao Conversador.
      if (!source || !sources.has(source) || !id || !content) continue;
      storeItem({
        origem: "conhecimento",
        referencia: `${source}:${id}`,
        titulo: text(t.source_name) ?? "Material enabled for the agent",
        conteudo: content,
      });
    }
  }


  function recordCatalog(result: unknown) {
    const r = object(result);
    if (!r || r.error || r.erro || r.ok === false || !Array.isArray(r.produtos)) return;
    for (const item of r.produtos) {
      const p = object(item);
      if (!p) continue;
      const code = text(p.codigo);
      const name = text(p.nome);
      const description = text(p.descricao);
      const price = text(p.preco);
      if (!code || !name || !description || !price || p.disponivel !== true) continue;
      storeItem({
        origem: "catalogo",
        referencia: code,
        titulo: name,
        conteudo: JSON.stringify({ nome: name, preco: price, descricao: description }),
      });
    }
  }

  let remoteQueries = 0;


  function recordRemoteRead(name: string, result: unknown): number[] {
    const r = object(result);
    if (!r || r.error || r.erro || r.ok === false || r.permitido === false) return [];
    const hasData = r.dados !== undefined && r.dados !== null;
    const parts = !hasData ? [r.texto] : Array.isArray(r.dados) ? r.dados : [r.dados];
    remoteQueries += 1;
    const discarded: number[] = [];
    parts.forEach((part, i) => {
      const raw =
        typeof part === "string" ? text(part) : part == null ? null : JSON.stringify(part);
      if (!raw) return;
      const evidence: CommercialOfferEvidence = {
        origem: "servidor_externo",
        referencia: `${name}:${remoteQueries}${parts.length > 1 ? `.${i + 1}` : ""}`,
        titulo: `Lookup in the external system: ${name}`,
        conteudo: anonymize(raw).anonymized,
      };
      if (!storeItem(evidence)) discarded.push(JSON.stringify(evidence).length);
    });
    return discarded;
  }

  return {
    registrarConhecimento: recordKnowledge,
    registrarCatalogo: recordCatalog,
    registrarLeituraRemota: recordRemoteRead,
    // Relevância escolhe o CONTEXTO, nunca concede autorização. O classificador
    // recebe os trechos completos, inclusive condições/negações, e decide.
    ler: (candidate = ""): CommercialOfferEvidence[] => {
      const query = terms(candidate);
      const collection = [...evidenceItems.values()].map((e, order) => ({
        e,
        ordem: order,
        palavras: terms(`${e.titulo} ${e.conteudo}`),
      }));
      const frequencies = new Map<string, number>();
      for (const { palavras: words } of collection)
        for (const word of words)
          frequencies.set(word, (frequencies.get(word) ?? 0) + 1);
      const sorted = collection
        .map((item) => ({
          ...item,
          pontos: [...query].reduce(
            (n, t) => n + (item.palavras.has(t) ? 1 / (frequencies.get(t) ?? 1) : 0),
            0,
          ),
        }))
        .sort((a, b) => b.pontos - a.pontos || b.ordem - a.ordem);
      const chosenItems: CommercialOfferEvidence[] = [];
      const used = new Set<CommercialOfferEvidence>();
      function addItem(e: CommercialOfferEvidence) {
        if (used.has(e) || chosenItems.length >= MAX_EVIDENCE) return;
        if (JSON.stringify([...chosenItems, e]).length > MAX_CHARACTERS) return;
        chosenItems.push(e);
        used.add(e);
      }


      for (let i = 0; i < 3; i++)
        for (const origin of ORIGINS) {
          const item = sorted.filter(({ e }) => e.origem === origin)[i];
          if (item) addItem(item.e);
        }
      for (const { e } of sorted) addItem(e);
      return chosenItems.map((e) => ({ ...e }));
    },


    contexto: (): string => JSON.stringify([...evidenceItems.values()]),
    // O que a ORGANIZAÇÃO escreveu ou cadastrou, para o lastro de concessão. O
    // registro do servidor externo fica fora: ele relata, não autoriza.
    materialDaOrganizacao: (): string =>
      JSON.stringify([...evidenceItems.values()].filter((e) => e.origem !== "servidor_externo")),
  };
}
