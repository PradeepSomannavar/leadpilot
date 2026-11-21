/** A ação `notify_team` — MENSAGEM PARA A EQUIPE (#2642). */
import type { SupabaseClient } from "@supabase/supabase-js";

import { carregarResumoParaAEquipe, leadDoContexto } from "../resumo-do-evento";
import type { ActionCtx, ActionExecutor, ActionResultDetail } from "../types";
import { registerAction } from "@/lib/automation/actions";
import type { ModeloDoAviso } from "@/lib/escalacao/modelo-do-aviso";

const TIPO = "notify_team";

/** A configuração da ação — e ela não escolhe DESTINO nem PESSOA. */
interface ConfigNotifyTeam {
  canal?: string;
}

/** O que `config_aviso_de_caso` tem que ter para o WhatsApp sair. */
interface NumeroDaEquipe {
  channel_session_id: string;
  telefone_destino: string;
  /** O modelo aprovado que leva o aviso pela conexão que só manda modelo (9094). */
  modelo_id: string | null;
}

/** A linha de `channel_sessions` que a checagem de capacidade olha. */
interface CanalDaEquipe {
  id: string;
  status: string;
  archived_at: string | null;
  provider: string;
  /** `null` quando o canal está ligado; o valor, quando desligado. */
  metadata: unknown;
}

type Admin = SupabaseClient;

/** O NÚMERO DA EQUIPE é o que o ADMIN registrou em `config_aviso_de_caso`. */
async function numeroDaEquipe(admin: Admin, organizationId: string): Promise<NumeroDaEquipe | null> {
  const { data } = await admin
    .from("config_aviso_de_caso")
    .select("channel_session_id, telefone_destino, ligado, modelo_id")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (data === null) return null;
  const linha = data as {
    channel_session_id: string | null;
    telefone_destino: string | null;
    ligado: boolean | null;
    modelo_id?: string | null;
  };
  if (linha.ligado !== true) return null;
  if (typeof linha.channel_session_id !== "string" || linha.channel_session_id === "") return null;
  if (typeof linha.telefone_destino !== "string" || linha.telefone_destino === "") return null;
  return {
    channel_session_id: linha.channel_session_id,
    telefone_destino: linha.telefone_destino,
    modelo_id: linha.modelo_id ?? null,
  };
}

/** A linha de `channel_sessions` que decide se o canal aceita envio agora. */
async function canalDaEquipe(
  admin: Admin,
  organizationId: string,
  canalId: string,
): Promise<CanalDaEquipe | null> {
  const { data } = await admin
    .from("channel_sessions")
    .select("id, status, archived_at, provider, metadata")
    .eq("organization_id", organizationId)
    .eq("id", canalId)
    .maybeSingle();
  if (data === null) return null;
  const linha = data as {
    id?: string;
    status?: string | null;
    archived_at?: string | null;
    provider?: string | null;
    metadata?: unknown;
  };
  const desligado =
    typeof linha.metadata === "object" &&
    linha.metadata !== null &&
    (linha.metadata as { disabled?: unknown }).disabled === true;
  return {
    id: typeof linha.id === "string" ? linha.id : canalId,
    status: typeof linha.status === "string" ? linha.status : "",
    archived_at: typeof linha.archived_at === "string" ? linha.archived_at : null,
    provider: typeof linha.provider === "string" ? linha.provider : "",
    metadata: desligado ? linha.metadata : null,
  };
}

/** A CHECAGEM DE CAPACIDADE do canal, antes de qualquer envio. */
async function motivoDeBloqueioDoCanal(
  canal: CanalDaEquipe,
  modelo: ModeloDoAviso | null,
): Promise<string | null> {
  if (canal.archived_at !== null) return "canal_arquivado";
  if (canal.status !== "WORKING") return "canal_pausado";
  if (canal.metadata !== null) return "canal_desligado";
  if (canal.provider === "") return "canal_sem_provedor";
  if (!(await aceitaTextoLivre(canal)) && modelo === null) return "canal_nao_aceita_texto_livre";
  return null;
}

async function aceitaTextoLivre(canal: CanalDaEquipe): Promise<boolean> {
  const { capabilitiesOf } = await import("@/lib/channels/capabilities");
  return capabilitiesOf(canal.provider as never).freeformOutsideWindow;
}

/**
 * O MODELO APROVADO que leva o aviso quando a conexão só manda modelo
 * (migration 9094) — o mesmo que o ADMIN escolheu em Avisos para o aviso de …
 */
async function modeloSeOCanalPedir(
  admin: Admin,
  organizationId: string,
  canal: CanalDaEquipe,
  numero: NumeroDaEquipe,
): Promise<ModeloDoAviso | null> {
  if (canal.provider === "" || numero.modelo_id === null) return null;
  if (await aceitaTextoLivre(canal)) return null;
  const { carregarModeloDoAviso } = await import("@/lib/escalacao/modelo-do-aviso");
  const avaliacao = await carregarModeloDoAviso(admin, {
    organizationId,
    channelSessionId: canal.id,
    modeloId: numero.modelo_id,
  });
  return avaliacao.ok ? avaliacao.modelo : null;
}

function resumoVazio(motivo: string): ActionResultDetail {
  return { type: TIPO, status: "skipped", detail: { reason: motivo } };
}

/** WhatsApp: número do ADMIN → capacidade do canal → transporte direto. */
async function enviaPorWhatsApp(
  ctx: ActionCtx,
  resumo: string,
): Promise<ActionResultDetail> {
  const numero = await numeroDaEquipe(ctx.admin, ctx.organizationId);
  if (numero === null) {
    // Nada de "número colado na ação": o que falta é a configuração do ADMIN.
    return { type: TIPO, status: "skipped", detail: { reason: "sem_numero_de_aviso_cadastrado" } };
  }
  const canal = await canalDaEquipe(ctx.admin, ctx.organizationId, numero.channel_session_id);
  if (canal === null) {
    return { type: TIPO, status: "skipped", detail: { reason: "canal_da_equipe_nao_encontrado" } };
  }
  const modelo = await modeloSeOCanalPedir(ctx.admin, ctx.organizationId, canal, numero);
  const bloqueio = await motivoDeBloqueioDoCanal(canal, modelo);
  if (bloqueio !== null) {
    return { type: TIPO, status: "skipped", detail: { reason: bloqueio } };
  }

  const { criarTransporteDoAviso } = await import("@/lib/escalacao/aviso-ao-suporte.handler");
  const transporte = await criarTransporteDoAviso(ctx.admin as never);
  if (!(await transporte.configurado(ctx.organizationId, canal as never))) {
    return { type: TIPO, status: "skipped", detail: { reason: "canal_sem_chave" } };
  }
  const destino = await transporte.resolveDestino(ctx.organizationId, canal as never, numero.telefone_destino);
  if (destino === null) {
    return { type: TIPO, status: "failed", detail: { reason: "telefone_da_equipe_invalido" } };
  }

  const agora = new Date();
  // Mesma forma de `aviso-ao-suporte` e `aviso-no-whatsapp`: o contrato do
  // transporte é `{ externalId }` — NÃO existe `ok`. Falha é EXCEÇÃO;
  try {
    if (modelo) {
      await transporte.envia(ctx.organizationId, canal as never, destino, resumo, { modelo });
    } else {
      await transporte.envia(ctx.organizationId, canal as never, destino, resumo);
    }
  } catch (err) {
    return {
      type: TIPO,
      status: "failed",
      detail: { reason: "whatsapp_falhou", error: String(err instanceof Error ? err.message : err) },
    };
  }

  // Mesma disciplina do aviso de caso: o envio entra no ledger, que é quem
  // cobra o teto diário e o espaçamento da próxima rodada.
  const { criarPacingDoCanal } = await import("@/lib/agent-engine/pacing/ledger-supabase");
  await (await criarPacingDoCanal(ctx.admin)).registraEnvio(ctx.organizationId, canal.id, agora);

  return {
    type: TIPO,
    status: "success",
    detail: { reason: "whatsapp_enviado", canal: "whatsapp", ...(modelo ? { modelo: modelo.name } : {}) },
  };
}

/** O resumo sai quando o WhatsApp da EQUIPE pode enviar AGORA. */
async function decideEspera(ctx: ActionCtx): Promise<string | null> {
  const numero = await numeroDaEquipe(ctx.admin, ctx.organizationId);
  if (numero === null) return null;
  const canal = await canalDaEquipe(ctx.admin, ctx.organizationId, numero.channel_session_id);
  if (canal === null) return null;
  const modelo = await modeloSeOCanalPedir(ctx.admin, ctx.organizationId, canal, numero);
  if ((await motivoDeBloqueioDoCanal(canal, modelo)) !== null) return null;
  const { criarPacingDoCanal } = await import("@/lib/agent-engine/pacing/ledger-supabase");
  const pacing = await criarPacingDoCanal(ctx.admin);
  const decisao = await pacing.decide(ctx.organizationId, canal.id, new Date());
  if (decisao.liberado) return null;
  return decisao.liberaEm.toISOString();
}

/** `canal` só aceita `whatsapp`; qualquer outra coisa é configuração torta. */
function canalDesconhecido(config: Record<string, unknown>): boolean {
  const bruto = (config as ConfigNotifyTeam).canal;
  return bruto !== undefined && bruto !== "whatsapp";
}

export async function executeNotifyTeam(
  ctx: ActionCtx,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  if (canalDesconhecido(config)) {
    return { type: TIPO, status: "failed", detail: { reason: "canal_nao_suportado" } };
  }

  const lead = leadDoContexto(ctx.context.lead);
  if (lead === null) return resumoVazio("sem_negocio_no_evento");

  const resumo = await carregarResumoParaAEquipe({
    admin: ctx.admin,
    organizationId: ctx.organizationId,
    regra: ctx.ruleName,
    contexto: ctx.context,
  });
  // O PISO existe porque uma linha `Pontuação: ` vazia AFIRMARIA pontuação
  // nenhuma. Sem lead não há o que a equipe ler.
  if (resumo === null || resumo.trim() === "") return resumoVazio("sem_resumo_para_enviar");

  return enviaPorWhatsApp(ctx, resumo);
}

/** Uma entrega por disparo, e o texto NUNCA sai pela conversa do lead. */
const executor: ActionExecutor = {
  type: TIPO,
  postponeUntil: decideEspera,
  execute: executeNotifyTeam,
};

registerAction(executor);
