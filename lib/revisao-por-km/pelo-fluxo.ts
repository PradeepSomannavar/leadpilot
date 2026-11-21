/** A porta da CAPTURA DO ROTEIRO para a revisão por quilometragem (issue #4376). */
import { diaLocal, fusoDaOrganizacao } from "@/lib/automation/cron-de-data";
import { armarProximaRevisao, type ResultadoDaArmacao } from "@/lib/revisao-por-km/decisao";
import { configuracaoDeRevisaoPorKm } from "@/lib/revisao-por-km/conta";
import { revisaoPorKmLigadaComMemo } from "@/lib/revisao-por-km/modulo";

/** O mínimo que a revisão precisa do pool — o teste injeta um dublê. */
export interface BancoDaRevisao {
  query: (sql: string, params?: unknown[]) => Promise<{ rows: unknown[] }>;
}

interface LinhaDoNegocio {
  campos: unknown;
  settings: unknown;
  fuso: string | null;
}

function objeto(valor: unknown): Record<string, unknown> | null {
  return valor !== null && typeof valor === "object" && !Array.isArray(valor)
    ? (valor as Record<string, unknown>)
    : null;
}

/**
 * Depois de a resposta do roteiro ser gravada no card: se o campo gravado é o
 * km da configuração do funil, projeta e grava a data prevista.
 */
export async function armarProximaRevisaoPeloFluxo(
  db: BancoDaRevisao,
  args: { organizationId: string; leadId: string; campoGravado?: string },
): Promise<ResultadoDaArmacao> {
  // ANTES da leitura do negócio: sem isto, toda resposta de roteiro de toda
  // instalação pagaria a consulta abaixo para um módulo que ninguém ligou.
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
  const linha = rows[0] as LinhaDoNegocio | undefined;
  if (!linha) return { status: "nenhuma_escrita", motivo: "sem_km" };

  const settings = objeto(linha.settings);
  const campos = objeto(linha.campos) ?? {};

  const leitura = configuracaoDeRevisaoPorKm(settings);
  if (!leitura.ok) {
    return leitura.motivo === "ausente"
      ? { status: "nenhuma_escrita", motivo: "sem_configuracao" }
      : { status: "nenhuma_escrita", motivo: "configuracao_invalida", detalhe: leitura.motivo };
  }
  const config = leitura.config;

  const chavesDeLeitura = [
    config.campo_km,
    config.campo_km_da_ultima_revisao ?? "",
    config.campo_da_ultima_revisao ?? "",
  ].filter((chave) => chave !== "");
  if (args.campoGravado !== undefined && !chavesDeLeitura.includes(args.campoGravado)) {
    return { status: "nenhuma_escrita", motivo: "sem_km", detalhe: args.campoGravado };
  }

  return armarProximaRevisao(
    { settings, campos, hoje: diaLocal(new Date(), fusoDaOrganizacao(linha.fuso)) },
    async (camposParaGravar) => {
      const escrita = await db.query(
        `select fn_lead_anotar_campos($1::uuid, $2::uuid, $3::jsonb) as campos`,
        [args.organizationId, args.leadId, JSON.stringify(camposParaGravar)],
      );
      const gravado = (escrita.rows[0] as { campos?: unknown } | undefined)?.campos;
      return gravado !== null && gravado !== undefined;
    },
  );
}
