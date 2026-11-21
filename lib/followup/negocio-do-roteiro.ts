/** O NEGÓCIO DA EXECUÇÃO DO ROTEIRO (#3363) — o vínculo explícito e estável. */
import type pg from "pg";

/** O mínimo do `pg.Pool` que este módulo usa — o teste injeta um dublê. */
export type BancoDoNegocio = Pick<pg.Pool, "query">;

/** Um card aberto do contato, como a tela o mostra para escolher. */
export interface CandidatoAoNegocio {
  id: string;
  titulo: string | null;
}

/** O estado do negócio DESTA execução: */
export type VinculoDoNegocio =
  | { tipo: "fixado"; leadId: string; titulo: string | null }
  | { tipo: "ambiguo"; candidatos: CandidatoAoNegocio[] }
  | { tipo: "nenhum" };

/** O tipo de evento da trilha que guarda o vínculo. */
export const EVENTO_DO_VINCULO = "roteiro_negocio";

/** A chave fixa: um vínculo por execução, e o primeiro é o que vale. */
const CHAVE_DO_VINCULO = "roteiro_negocio";

/** A régua, pura: 0 ⇒ nenhum; 1 ⇒ o único; 2+ ⇒ ambíguo. */
export function resolverVinculoDoNegocio(
  candidatos: readonly CandidatoAoNegocio[],
): VinculoDoNegocio {
  if (candidatos.length === 0) return { tipo: "nenhum" };
  const unico = candidatos[0]!;
  if (candidatos.length === 1) return { tipo: "fixado", leadId: unico.id, titulo: unico.titulo };
  return { tipo: "ambiguo", candidatos: [...candidatos] };
}

/** Os cards ABERTOS do contato, em ordem de criação (e id no desempate). */
export async function lerCandidatosAoNegocio(
  db: BancoDoNegocio,
  args: { organizationId: string; contactId: string },
): Promise<CandidatoAoNegocio[]> {
  const { rows } = await db.query<{ id: string; title: string | null }>(
    `select id, title
       from crm_leads
      where organization_id = $1 and contact_id = $2 and status = 'open'
      order by created_at asc, id asc`,
    [args.organizationId, args.contactId],
  );
  return rows.map((r) => ({ id: r.id, titulo: r.title ?? null }));
}

/** O card que ESTA execução já fixou — `null` quando ainda não há vínculo. */
export async function lerNegocioFixado(
  db: BancoDoNegocio,
  args: { organizationId: string; enrollmentId: string },
): Promise<string | null> {
  const { rows } = await db.query<{ lead_id: string | null }>(
    `select payload->>'lead_id' as lead_id
       from followup_enrollment_events
      where organization_id = $1 and enrollment_id = $2 and event_type = '${EVENTO_DO_VINCULO}'
      order by created_at asc, id asc
      limit 1`,
    [args.organizationId, args.enrollmentId],
  );
  const lead = rows[0]?.lead_id ?? null;
  return lead === null || lead === "" ? null : lead;
}

/** Fixa o negócio desta execução e devolve o card que VALE. */
export async function fixarNegocioDoRoteiro(
  db: BancoDoNegocio,
  args: { organizationId: string; enrollmentId: string; leadId: string },
): Promise<string> {
  const r = await db.query(
    `insert into followup_enrollment_events
        (organization_id, enrollment_id, node_id, event_type, payload, idempotency_key)
     values ($1, $2, $3, $4, $5::jsonb, $6)
     on conflict do nothing`,
    [
      args.organizationId,
      args.enrollmentId,
      null,
      EVENTO_DO_VINCULO,
      JSON.stringify({ lead_id: args.leadId }),
      CHAVE_DO_VINCULO,
    ],
  );
  if ((r.rowCount ?? 0) > 0) return args.leadId;
  const existente = await lerNegocioFixado(db, args);
  // Sem linha e sem leitura (condição de corrida com o DELETE da cascata do
  // contato) o honesto é devolver o pedido:
  return existente ?? args.leadId;
}

/** O que a tela recebe de cada roteiro para poder PEDIR a escolha. */
export interface NegocioNaTela {
  /** O card que a execução fixou (com título, para a tela nomear o destino). */
  vinculo: CandidatoAoNegocio | null;
  /** Todos os cards abertos do contato, em ordem determinística. */
  candidatos: CandidatoAoNegocio[];
  /**
   * true = 2+ candidatos e nada fixado: a tela PEDE a escolha. Com um só card
   * ele já está fixado e não se pergunta; sem card não há escolha a fazer.
   */
  escolha_pendente: boolean;
}

/** Puro: o resumo do negócio de UM roteiro, para a ficha e o painel. */
export function resumoDoNegocio(
  candidatos: readonly CandidatoAoNegocio[],
  vinculoId: string | null,
): NegocioNaTela {
  const vinculo =
    vinculoId === null
      ? null
      : (candidatos.find((c) => c.id === vinculoId) ?? { id: vinculoId, titulo: null });
  return {
    vinculo,
    candidatos: [...candidatos],
    escolha_pendente: vinculo === null && candidatos.length > 1,
  };
}
