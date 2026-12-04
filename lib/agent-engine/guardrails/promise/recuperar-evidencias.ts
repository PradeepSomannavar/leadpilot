
import type { Queryable } from "../../queue/queue";
import type { Logger } from "../../obs/logger";

const STOP_WORDS = new Set([
  "para",
  "pela",
  "pelo",
  "como",
  "com",
  "uma",
  "umas",
  "uns",
  "isso",
  "essa",
  "esse",
  "esta",
  "este",
  "voce",
  "voces",
  "sua",
  "seu",
  "suas",
  "seus",
  "temos",
  "ter",
  "pode",
  "poder",
  "quer",
  "quero",
  "ola",
  "bom",
  "dia",
  "boa",
  "oi",
  "nao",
  "sim",
  "mais",
]);

export function consultaDaCandidata(candidate: string): string {
  const words =
    candidate
      .toLowerCase()
      // O mesmo stemmer português trata consulta e conteúdo. Tirar acento só
      // daqui muda os radicais e deixa de encontrar matrícula/demonstração.
      .normalize("NFC")
      .match(/\p{L}+/gu) ?? [];
  return [
    ...new Set(
      words.filter(
        (p) =>
          p.length >= 3 && !STOP_WORDS.has(p.normalize("NFD").replace(/[\u0300-\u036f]/g, "")),
      ),
    ),
  ]
    .slice(0, 48)
    .join(" OR ");
}

export function criarRecuperadorDeEvidencias(
  db: Queryable,
  args: {
    tenantId: string;
    fontes: readonly string[];
    registrar: (result: unknown) => void;
    log: Logger;
  },
): (candidate: string) => Promise<void> {
  const queries = new Map<string, Promise<void>>();
  return async (candidate) => {
    const query = consultaDaCandidata(candidate);
    if (!query || args.fontes.length === 0) return;
    const existing = queries.get(query);
    if (existing) return existing;

    if (queries.size >= 4) return;
    const requested = (async () => {
      try {
        const { rows } = await db.query(
          `select c.id::text as chunk_id, c.knowledge_source_id::text,
                  s.name as source_name, c.content
           from ai_chunks c
           join ai_knowledge_sources s
             on s.id = c.knowledge_source_id and s.organization_id = c.organization_id
           where c.organization_id = $1 and s.id = any($2::uuid[])
             and s.is_active and s.status = 'ready'
             and c.kb_version_id = s.active_kb_version_id
             and to_tsvector('portuguese', c.content) @@ websearch_to_tsquery('portuguese', $3)
           order by ts_rank_cd(to_tsvector('portuguese', c.content),
                              websearch_to_tsquery('portuguese', $3)) desc, c.id
           limit 5`,
          [args.tenantId, args.fontes, query],
        );
        args.registrar({ ok: true, results: rows });
        args.log.info("evidências complementares consultadas para revisão de promessa", {
          event: "promise_evidence_lookup",
          hits: rows.length,
        });
      } catch {
        // Falhar a consulta não pode inventar autorização nem matar o turno.
        // Não registrar texto/erro SQL: pode conter informação do atendimento.
        args.log.warn("consulta complementar de evidências indisponível", {
          event: "promise_evidence_lookup_failed",
        });
      }
    })();
    queries.set(query, requested);
    return requested;
  };
}
