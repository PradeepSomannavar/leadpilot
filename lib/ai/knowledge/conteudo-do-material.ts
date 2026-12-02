

import { ErroDeExtracao, extrairTextoDoArquivo } from "@/lib/ai/rag/ingest/documento";
import { canonizarTipoDeFonte, type TipoDeFonteId } from "@/lib/ai/rag/tipos-de-fonte";
import type { createClient } from "@/lib/supabase/server";

/** O cliente com sessão (RLS) — o mesmo tipo que a rota e a página já usam. */
type ClientWithSession = Awaited<ReturnType<typeof createClient>>;


export const TETO = 200;


export type OrigemDoConteudo =

  | "faq"
  /** Texto do arquivo guardado (ou do texto colado, que vira arquivo). */
  | "arquivo"
  /** Trechos já indexados — material automático, ou arquivo que não pôde ser lido. */
  | "indice";

export interface ConteudoLegivel {
  nome: string;

  tipo: TipoDeFonteId;
  origem: OrigemDoConteudo;

  itens: { question: string; answer: string }[] | null;

  conteudo: string | null;

  total: number;

  truncado: boolean;

  motivo: string | null;
}

export type LeituraDoMaterial =
  | { ok: true; material: ConteudoLegivel }
  /** Não existe nesta organização, ou é de outra. A tela decide 404/não encontrado. */
  | { ok: false; falha: "nao_encontrado" }
  /** O banco falhou: é 500, e não "não existe". */
  | { ok: false; falha: "leitura" };


const WITHOUT_CONTENT =
  "This material hasn't been prepared yet — there's no stored text for it and nothing has been indexed yet.";

export interface FonteDoMaterial {
  id: string;
  name: string;
  source_type: string | null;
  source_metadata: Record<string, unknown> | null;
  active_kb_version_id: string | null;
  chunks_count: number | null;
}

export interface ParDeFaq {
  question: string;
  answer: string;
}


export interface LeitorDoAcervo {
  fonte(p: {
    orgId: string;
    sourceId: string;
  }): Promise<
    { ok: true; fonte: FonteDoMaterial } | { ok: false; falha: "nao_encontrado" | "leitura" }
  >;
  paresDeFaq(p: { orgId: string; sourceId: string }): Promise<{ itens: ParDeFaq[]; total: number }>;
  trechos(p: { orgId: string; sourceId: string }, activeVersion: string | null): Promise<string[]>;
}


export interface ConsultaSql {
  query(sql: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}


async function query<T>(db: ConsultaSql, sql: string, params: unknown[]): Promise<T[]> {
  const { rows } = await db.query(sql, params);
  return rows as T[];
}


export async function lerMaterial(
  reader: LeitorDoAcervo,
  p: { orgId: string; sourceId: string },
  options?: { extrair?: typeof extrairTextoDoArquivo },
): Promise<LeituraDoMaterial> {
  const read = await reader.fonte(p);
  if (!read.ok) return read;

  const source = read.fonte;
  const name = source.name;
  const type = canonizarTipoDeFonte(source.source_type ?? "") ?? "faq";
  const activeVersion = source.active_kb_version_id;
  const blobPath =
    typeof source.source_metadata?.blob_path === "string" ? source.source_metadata.blob_path : null;
  const ext =
    typeof source.source_metadata?.ext === "string" ? source.source_metadata.ext : undefined;

  const close = (partial: {
    origem: OrigemDoConteudo;
    itens?: ConteudoLegivel["itens"];
    conteudo?: string | null;
    total: number;
    truncado?: boolean;
    motivo?: string | null;
  }): LeituraDoMaterial => ({
    ok: true,
    material: {
      nome: name,
      tipo: type,
      origem: partial.origem,
      itens: partial.itens ?? null,
      conteudo: partial.conteudo ?? null,
      total: partial.total,
      truncado: partial.truncado ?? false,
      motivo: partial.motivo ?? null,
    },
  });


  if (type === "faq") {
    const { itens: items, total } = await reader.paresDeFaq(p);
    if (items.length > 0) {
      return close({
        origem: "faq",
        itens: items,
        total,
        truncado: total > items.length,
      });
    }
    // FAQ sem par nenhum não é erro de leitura: pode ter sido indexado por outro
    // caminho. Cair no índice mostra o que existe, em vez de uma tela vazia.
  }


  let failureReason: string | null = null;
  if (blobPath) {
    try {
      const extract = options?.extrair ?? extrairTextoDoArquivo;
      const { texto: text } = await extract(blobPath, ext);
      return close({ origem: "arquivo", conteudo: text, total: 1 });
    } catch (err) {

      failureReason =
        err instanceof ErroDeExtracao
          ? err.message
          : "Couldn't read this material's stored file.";
      console.error(
        "[conhecimento-conteudo] extração do arquivo falhou:",
        err instanceof Error ? err.message : String(err),
      );
    }
  }



  const excerpts = await reader.trechos(p, activeVersion);
  if (excerpts.length > 0) {

    const total = source.chunks_count ?? excerpts.length;
    return close({
      origem: "indice",
      conteudo: excerpts.join("\n\n"),
      total,
      truncado: total > excerpts.length,
      motivo: failureReason,
    });
  }

  return close({
    origem: blobPath || type !== "faq" ? "indice" : "faq",
    total: 0,
    motivo: failureReason ?? WITHOUT_CONTENT,
  });
}


export function leitorDeSessao(supabase: ClientWithSession): LeitorDoAcervo {
  return {
    async fonte(p) {
      const { data, error } = await supabase
        .from("ai_knowledge_sources")
        .select("id, name, source_type, source_metadata, active_kb_version_id, chunks_count")
        .eq("id", p.sourceId)
        .eq("organization_id", p.orgId)
        .maybeSingle();

      if (error) {
        console.error("[conhecimento-conteudo] leitura do material falhou:", error.message);
        return { ok: false, falha: "leitura" };
      }
      if (!data) return { ok: false, falha: "nao_encontrado" };
      return { ok: true, fonte: data as unknown as FonteDoMaterial };
    },
    async paresDeFaq(p) {
      const { data, error, count } = await supabase
        .from("ai_faq_items")
        .select("question, answer", { count: "exact" })
        .eq("organization_id", p.orgId)
        .eq("knowledge_source_id", p.sourceId)
        .order("position", { ascending: true })
        .limit(TETO);

      if (error) {
        console.error("[conhecimento-conteudo] leitura dos pares falhou:", error.message);
        return { itens: [], total: 0 };
      }
      const items = (data ?? []) as unknown as ParDeFaq[];
      return { itens: items, total: count ?? items.length };
    },
    async trechos(p, activeVersion) {
      if (!activeVersion) return [];

      const { data, error } = await supabase
        .from("ai_chunks")
        .select("content")
        .eq("organization_id", p.orgId)
        .eq("knowledge_source_id", p.sourceId)
        .eq("kb_version_id", activeVersion)
        .order("position", { ascending: true })
        .limit(TETO);

      if (error) {
        console.error("[conhecimento-conteudo] leitura dos trechos falhou:", error.message);
        return [];
      }
      return ((data ?? []) as unknown as { content: string }[]).map((t) => t.content);
    },
  };
}

/**
 * Adaptador do TURNO: `pg.Pool` (ou qualquer `Queryable`) com admin — o turno
 * não tem sessão. MESMAS perguntas, mesmo escopo de organização.
 */
export function leitorDePool(db: ConsultaSql): LeitorDoAcervo {
  return {
    async fonte(p) {
      try {
        const rows = await query<FonteDoMaterial>(
          db,
          `select id, name, source_type, source_metadata, active_kb_version_id, chunks_count
             from ai_knowledge_sources
            where id::text = $1 and organization_id = $2
            limit 1`,
          [p.sourceId, p.orgId],
        );
        const source = rows[0];
        if (!source) return { ok: false, falha: "nao_encontrado" };
        return { ok: true, fonte: source };
      } catch (err) {
        console.error(
          "[conhecimento-conteudo] leitura do material falhou:",
          err instanceof Error ? err.message : String(err),
        );
        return { ok: false, falha: "leitura" };
      }
    },
    async paresDeFaq(p) {
      try {
        const rows = await query<ParDeFaq>(
          db,
          `select question, answer
             from ai_faq_items
            where organization_id = $1 and knowledge_source_id::text = $2
            order by position, id
            limit $3`,
          [p.orgId, p.sourceId, TETO],
        );
        const count = await query<{ total: number | string }>(
          db,
          `select count(*)::int as total
             from ai_faq_items
            where organization_id = $1 and knowledge_source_id::text = $2`,
          [p.orgId, p.sourceId],
        );
        const total = Number(count[0]?.total ?? rows.length);
        return { itens: rows, total };
      } catch (err) {
        console.error(
          "[conhecimento-conteudo] leitura dos pares falhou:",
          err instanceof Error ? err.message : String(err),
        );
        return { itens: [], total: 0 };
      }
    },
    async trechos(p, activeVersion) {
      if (!activeVersion) return [];
      try {
        const rows = await query<{ content: string }>(
          db,
          `select content
             from ai_chunks
            where organization_id = $1 and knowledge_source_id::text = $2 and kb_version_id = $3
            order by position, id
            limit $4`,
          [p.orgId, p.sourceId, activeVersion, TETO],
        );
        return rows.map((t) => t.content);
      } catch (err) {
        console.error(
          "[conhecimento-conteudo] leitura dos trechos falhou:",
          err instanceof Error ? err.message : String(err),
        );
        return [];
      }
    },
  };
}


export async function lerConteudoDoMaterial(
  supabase: ClientWithSession,
  p: { orgId: string; sourceId: string },
): Promise<LeituraDoMaterial> {
  return lerMaterial(leitorDeSessao(supabase), p);
}
