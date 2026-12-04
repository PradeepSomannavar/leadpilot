import { localDay, organizationTimeZone } from "@/lib/automation/cron-de-data";
import { armarProximaRevisao, type ResultadoDaArmacao } from "@/lib/revisao-por-km/decisao";
import { configuracaoDeRevisaoPorKm } from "@/lib/revisao-por-km/conta";
import { revisaoPorKmLigadaComMemo } from "@/lib/revisao-por-km/modulo";

export interface BancoDaRevisao {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
}

interface RowOfDeal {
  campos: unknown;
  settings: unknown;
  fuso: string | null;
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export async function armarProximaRevisaoPeloFluxo(
  db: BancoDaRevisao,
  args: { organizationId: string; leadId: string; campoGravado?: string },
): Promise<ResultadoDaArmacao> {
  if (!(await revisaoPorKmLigadaComMemo())) {
    return { status: "nenhuma_escrita", motivo: "modulo_desligado" };
  }

  const { rows } = await db.query(
    `select l.custom_fields as campos, p.settings as settings, o.timezone as fuso
       from crm_leads l
       join crm_pipelines p
         on p.id = l.pipeline_id and p.organization_id = l.organization_id
       join organizations o on o.id = l.organization_id
      where l.organization_id = $1 and l.id = $2 and l.status = 'open'`,
    [args.organizationId, args.leadId],
  );
  const row = rows[0] as RowOfDeal | undefined;
  if (!row) return { status: "nenhuma_escrita", motivo: "sem_km" };

  const settings = object(row.settings);
  const fields = object(row.campos) ?? {};

  const read = configuracaoDeRevisaoPorKm(settings);
  if (!read.ok) {
    return read.motivo === "ausente"
      ? { status: "nenhuma_escrita", motivo: "sem_configuracao" }
      : { status: "nenhuma_escrita", motivo: "configuracao_invalida", detalhe: read.motivo };
  }
  const config = read.config;

  const keysOfRead = [
    config.campo_km,
    config.campo_km_da_ultima_revisao ?? "",
    config.campo_da_ultima_revisao ?? "",
  ].filter((key) => key !== "");
  if (args.campoGravado !== undefined && !keysOfRead.includes(args.campoGravado)) {
    return { status: "nenhuma_escrita", motivo: "sem_km", detalhe: args.campoGravado };
  }

  return armarProximaRevisao(
    { settings, campos: fields, hoje: localDay(new Date(), organizationTimeZone(row.fuso)) },
    async (fieldsToSave) => {
      const writing = await db.query(
        `select fn_lead_anotar_campos($1::uuid, $2::uuid, $3::jsonb) as campos`,
        [args.organizationId, args.leadId, JSON.stringify(fieldsToSave)],
      );
      const stored = (writing.rows[0] as { campos?: unknown } | undefined)?.campos;
      return stored !== null && stored !== undefined;
    },
  );
}
