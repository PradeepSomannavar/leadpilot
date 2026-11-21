/**
 * Ação `assign_owner` — valida membership ativa na org (tabela
 * `user_organizations`, `revoked_at is null`, role acima de viewer — doutrina …
 */
import { registerAction } from "@/lib/automation/actions";
import { escritaComMarca, marcaHerdadaDoEvento } from "@/lib/automation/parada-no-assistido";
import type { ActionCtx, ActionResultDetail } from "@/lib/automation/types";
import type { Actor } from "@/lib/api/handlers/types";
import {
  resolverDestinoDoAtribuir,
  type ContatoDoDestino,
  type Descarte,
  type DestinoResolvido,
  type NegocioDoDestino,
} from "@/lib/automation/destino-do-atribuir";
import { resolveOwnerPatch } from "@/lib/leads/owner-patch";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

/** O que `fn_automation_rodizio_atribuir` devolve: quem recebeu, ou o motivo de ninguém. */
type DesfechoDoRodizio =
  | { user_id: string; posicao: number }
  | { motivo: "sem_rodizio" | "fila_vazia" | "ninguem_disponivel" | "lead_nao_encontrado" };

/** Linha do negócio que a ação precisa — o contexto do motor traz a linha inteira. */
type NegocioDoContexto = { id: string; contact_id?: string | null };

/**
 * O rótulo de quem recebeu, para a frase da Atividade. Falhar aqui NÃO falha a
 * ação:
 */
async function nomeDaPessoa(ctx: ActionCtx, userId: string): Promise<string> {
  const { data } = await ctx.admin.auth.admin.getUserById(userId);
  return rotuloDoMembro({
    full_name: data?.user?.user_metadata?.full_name as string | undefined,
    user_id: userId,
  });
}

/**
 * O ator desta regra, com a marca do assistido HERDADA do evento que a disparou
 * (doc 301 = B, #4319).
 */
function atorDaRegra(ctx: ActionCtx): Actor {
  return { type: "webhook_source", id: ctx.ruleId, ...marcaHerdadaDoEvento(ctx.event) };
}

/**
 * Modo rodízio (#2041). A escolha, o registro da vez e a gravação do dono
 * acontecem na função SQL, numa transação só, com trava por regra:
 */
async function executarRodizio(ctx: ActionCtx, leadId: string): Promise<ActionResultDetail> {
  // Doc 301 = B: a função grava o dono e o GATILHO emite `lead.assigned`; a marca
  // do assistido herdada do evento chega a ele pelo cabeçalho (`atorDaRegra`).
  const { data, error } = await escritaComMarca(
    ctx.admin.rpc("fn_automation_rodizio_atribuir", {
      p_org: ctx.organizationId,
      p_rule: ctx.ruleId,
      p_lead: leadId,
      // O mesmo evento reprocessado devolve a mesma pessoa em vez de andar a fila.
      p_event: ctx.event.id,
    }),
    atorDaRegra(ctx),
  );
  if (error) return { type: "assign_owner", status: "failed", error: error.message };
  const desfecho = data as DesfechoDoRodizio | null;
  if (desfecho && "user_id" in desfecho) {
    const nome = await nomeDaPessoa(ctx, desfecho.user_id);
    return {
      type: "assign_owner",
      status: "success",
      detail: {
        user_id: desfecho.user_id,
        posicao: desfecho.posicao,
        nome,
        explicacao: `${nome}'s turn, position ${desfecho.posicao} in the round-robin queue.`,
      },
    };
  }
  switch (desfecho?.motivo) {
    case "ninguem_disponivel":
      return { type: "assign_owner", status: "skipped", detail: { reason: "ninguem_disponivel" } };
    case "fila_vazia":
      return { type: "assign_owner", status: "skipped", detail: { reason: "fila_vazia" } };
    case "lead_nao_encontrado":
      return { type: "assign_owner", status: "failed", error: "lead_nao_encontrado" };
    default:
      // `sem_rodizio`: a regra gravada não tem mais o rodízio (foi editada entre
      // o evento e a execução) — ou a função devolveu algo que não sabemos ler.
      return { type: "assign_owner", status: "failed", error: "sem_rodizio" };
  }
}

/** As duas caixas da #3514. Ausente = desligada: é o payload de quem já instalou. */
function opcoesDePassagem(config: Record<string, unknown>): { contato: boolean; conversas: boolean } {
  return { contato: config.contato === true, conversas: config.conversas === true };
}

/**
 * O contato do negócio. O `buildContext` do motor hidrata `context.contact` e
 * `context.lead` da linha do banco, então quase sempre a resposta já está na …
 */
async function contatoDoNegocio(ctx: ActionCtx, lead: NegocioDoContexto): Promise<string | null> {
  const doContexto = (ctx.context.contact as { id?: string } | undefined)?.id;
  if (doContexto) return doContexto;
  if (lead.contact_id !== undefined) return lead.contact_id;
  const { data } = await ctx.admin
    .from("crm_leads")
    .select("contact_id")
    .eq("id", lead.id)
    .eq("organization_id", ctx.organizationId)
    .maybeSingle();
  return (data as { contact_id?: string | null } | null)?.contact_id ?? null;
}

/** A carteira do contato (#2591) passa para o novo dono pela porta única. */
async function passarACarteira(ctx: ActionCtx, contatoId: string, userId: string): Promise<string | null> {
  const { error } = await ctx.admin.rpc("fn_definir_carteira_do_cliente", {
    p_org: ctx.organizationId,
    p_actor: null,
    p_contact: contatoId,
    p_dono: userId,
    p_origem: "automacao",
  });
  return error ? error.message : null;
}

/**
 * As conversas ABERTAS do contato que estão com OUTRA pessoa passam para o novo
 * dono, numa chamada só (migration 9057).
 */
async function passarAsConversas(
  ctx: ActionCtx,
  contatoId: string,
  userId: string,
): Promise<{ movidas: number } | { erro: string }> {
  const { data, error } = await ctx.admin.rpc("fn_passar_conversas_do_contato", {
    p_org: ctx.organizationId,
    p_contact: contatoId,
    p_dono: userId,
  });
  if (error) return { erro: error.message };
  return { movidas: typeof data === "number" ? data : 0 };
}

/**
 * O vínculo de quem vai receber. A régua é a mesma nos dois modos que escolhem
 * pessoa fora da regra:
 */
type Elegibilidade =
  | { ok: true }
  | { ok: false; motivo: "user_not_in_org" | "invalid_owner" }
  | { ok: false; indeterminado: string };

async function conferirElegibilidade(ctx: ActionCtx, userId: string): Promise<Elegibilidade> {
  const { data: member, error: erroDaConsulta } = await ctx.admin
    .from("user_organizations")
    .select("user_id, role")
    .eq("organization_id", ctx.organizationId)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .maybeSingle();
  if (erroDaConsulta) {
    // A consulta de membro também pode NÃO VOLTAR (rede, banco fora). Isso não é
    // "não é membro":
    return { ok: false, indeterminado: erroDaConsulta.message };
  }
  if (!member) return { ok: false, motivo: "user_not_in_org" };
  if (member.role === "viewer") {
    // Mesma régua do bulk-assign (G3-04 invalid_owner): viewer não atende.
    return { ok: false, motivo: "invalid_owner" };
  }
  return { ok: true };
}

/**
 * As passagens da #3514 para o dono que já foi gravado. Devolve o `detail` do
 * desfecho — o mesmo de antes quando ninguém ligou nenhuma caixa.
 */
async function aplicarPassagem(
  ctx: ActionCtx,
  lead: NegocioDoContexto,
  userId: string,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const opcoes = opcoesDePassagem(config);
  // Contrato de quem não marcou nada: o desfecho é o de antes da #3514, sem
  // chave nova.
  if (!opcoes.contato && !opcoes.conversas) {
    return { type: "assign_owner", status: "success", detail: { user_id: userId } };
  }

  const contatoId = await contatoDoNegocio(ctx, lead);
  if (!contatoId) {
    // O negócio não tem contato: não há carteira nem conversa a passar. Não é
    // falha da automação — é um negócio sem cliente, e o dono do negócio mudou.
    return { type: "assign_owner", status: "success", detail: { user_id: userId, passagem: "sem_contato" } };
  }

  const detalhe: Record<string, unknown> = { user_id: userId };
  let falhouCarteira = false;
  let falhouConversas = false;

  if (opcoes.contato) {
    const erroDaCarteira = await passarACarteira(ctx, contatoId, userId);
    if (erroDaCarteira) {
      falhouCarteira = true;
      detalhe.carteira = "falhou";
      detalhe.erro = erroDaCarteira;
    } else {
      detalhe.carteira = "ok";
    }
  }

  if (opcoes.conversas) {
    const conversas = await passarAsConversas(ctx, contatoId, userId);
    if ("erro" in conversas) {
      falhouConversas = true;
      detalhe.conversas = "falhou";
      // Mensagem do banco: o recibo (`resultadoParaRecibo`) a troca pelo código
      // antes de gravar. A carteira tem prioridade porque veio primeiro.
      if (detalhe.erro === undefined) detalhe.erro = conversas.erro;
    } else {
      detalhe.conversas = { movidas: conversas.movidas };
    }
  }

  // A falha de uma opção não desfaz a outra e não desfaz o negócio — mas também
  // não pode sair daqui como sucesso:
  if (falhouCarteira) {
    return { type: "assign_owner", status: "failed", error: "carteira_nao_passou", detail: detalhe };
  }
  if (falhouConversas) {
    return { type: "assign_owner", status: "failed", error: "conversas_nao_passaram", detail: detalhe };
  }
  return { type: "assign_owner", status: "success", detail: detalhe };
}

/** Grava o dono do negócio e, se a regra pediu, passa carteira/conversas. */
async function atribuirAPessoa(
  ctx: ActionCtx,
  lead: NegocioDoContexto,
  userId: string,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const patchResult = resolveOwnerPatch({ owner_user_id: userId });
  if (!patchResult.ok || !patchResult.patch) {
    return { type: "assign_owner", status: "failed", error: "invalid_owner" };
  }

  const { error } = await escritaComMarca(
    ctx.admin
      .from("crm_leads")
      .update({
        ...patchResult.patch,
        assigned_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", lead.id)
      .eq("organization_id", ctx.organizationId),
    atorDaRegra(ctx),
  );
  if (error) return { type: "assign_owner", status: "failed", error: error.message };

  return aplicarPassagem(ctx, lead, userId, config);
}

/** O desfecho do destino dinâmico: quem decidiu, e o que foi tentado antes. */
function comDestino(resultado: ActionResultDetail, destino: DestinoResolvido): ActionResultDetail {
  const descartes: Descarte[] = destino.descartes;
  return {
    ...resultado,
    detail: {
      ...(resultado.detail ?? {}),
      destino: destino.motivo,
      ...(descartes.length > 0 ? { descartes } : {}),
    },
  };
}

/**
 * A frase da Atividade quando o destino dinâmico decide (#3804). O `motivo` diz
 * QUAL elo decidiu;
 */
function explicacaoDoDestino(motivo: DestinoResolvido["motivo"], nome: string): string {
  switch (motivo) {
    case "responsavel_do_negocio":
      return `Went to ${nome}, the deal's owner.`;
    case "dono_da_carteira":
      return `Went to ${nome}, the owner of the customer's account.`;
    case "fallback_fixo":
      return `None of the deal's destinations worked: went to ${nome}, the fixed fallback person.`;
    default:
      return `Went to ${nome}.`;
  }
}

/** Quantas voltas a cadeia pode dar (dois destinos + o fallback de pessoa fixa). */
const LIMITE_DA_CADEIA = 4;

/**
 * O modo `destino` (#3804): resolve, confere o vínculo de quem a resolução
 * devolveu e — se a pessoa não puder receber — recusa e resolve de novo, até a …
 */
async function executarDestinoDinamico(
  ctx: ActionCtx,
  lead: NegocioDoContexto,
  config: Record<string, unknown>,
): Promise<ActionResultDetail> {
  const recusados: string[] = [];
  let tentativa = 0;
  while (tentativa < LIMITE_DA_CADEIA) {
    tentativa += 1;
    // `context.lead`/`context.contact` são linhas de banco (`buildContext`): a
    // resolução lê o dono do card e a carteira do cliente delas.
    const destino = resolverDestinoDoAtribuir(
      ctx.context.lead as NegocioDoDestino,
      ctx.context.contact as ContatoDoDestino,
      config,
      recusados,
    );

    if (destino.user_id) {
      const elegibilidade = await conferirElegibilidade(ctx, destino.user_id);
      if (!elegibilidade.ok && "indeterminado" in elegibilidade) {
        return {
          type: "assign_owner",
          status: "failed",
          error: "membro_indeterminado",
          detail: { reason: "membro_indeterminado", erro: elegibilidade.indeterminado },
        };
      }
      if (!elegibilidade.ok) {
        // O elo não serve: entra em `recusados` e a resolução continua de onde
        // parou — o fallback ainda pode receber.
        recusados.push(destino.user_id);
        continue;
      }
      const resultado = await atribuirAPessoa(ctx, lead, destino.user_id, config);
      // Falha de PASSAGEM fala pelo código dela (`carteira_nao_passou`, ...): a
      // frase de sucesso aqui esconderia justamente a metade que não passou.
      if (resultado.status !== "success") return comDestino(resultado, destino);
      const nome = await nomeDaPessoa(ctx, destino.user_id);
      return comDestino(
        {
          ...resultado,
          detail: { ...(resultado.detail ?? {}), nome, explicacao: explicacaoDoDestino(destino.motivo, nome) },
        },
        destino,
      );
    }

    if (destino.motivo === "fallback_rodizio") {
      return pelaFilaDoRodizio(ctx, lead, config, destino);
    }

    // Ninguém qualificado e o fallback não serve (a pessoa fixa saiu da equipe,
    // por exemplo). NÃO é sucesso calado: a Atividade recebe o motivo e a trilha.
    return {
      type: "assign_owner",
      status: "failed",
      error: "sem_destino",
      detail: {
        destino: destino.motivo,
        explicacao:
          "Nobody could receive this deal: the owner and the customer's portfolio don't exist or are off the team, and the fallback couldn't take it either. The deal was left without an owner.",
        ...(destino.descartes.length > 0 ? { descartes: destino.descartes } : {}),
      },
    };
  }

  return { type: "assign_owner", status: "failed", error: "sem_destino", detail: { destino: "sem_destino" } };
}

/**
 * O fallback em RODÍZIO: a vez é decidida por `fn_automation_rodizio_atribuir`
 * (#2041) — trava por regra, histórico e UPDATE do dono na mesma transação.
 */
async function pelaFilaDoRodizio(
  ctx: ActionCtx,
  lead: NegocioDoContexto,
  config: Record<string, unknown>,
  destino: DestinoResolvido,
): Promise<ActionResultDetail> {
  const desfecho = await executarRodizio(ctx, lead.id);
  if (desfecho.status !== "success") return desfecho;
  const userId = (desfecho.detail as { user_id?: unknown } | undefined)?.user_id;
  if (typeof userId !== "string") return desfecho;
  const passagem = await aplicarPassagem(ctx, lead, userId, config);
  // O detalhe do rodízio (posição, nome, explicação) NÃO se perde na passagem:
  // os dois lados descrevem a MESMA atribuição para quem lê a Atividade.
  return comDestino(
    { ...passagem, detail: { ...(desfecho.detail ?? {}), ...(passagem.detail ?? {}) } },
    destino,
  );
}

async function execute(ctx: ActionCtx, config: Record<string, unknown>): Promise<ActionResultDetail> {
  if (config.modo === "rodizio") {
    const lead = ctx.context.lead as { id: string } | undefined;
    if (!lead) return { type: "assign_owner", status: "skipped", detail: { reason: "missing_input" } };
    return executarRodizio(ctx, lead.id);
  }

  const lead = ctx.context.lead as NegocioDoContexto | undefined;
  if (config.modo === "destino") {
    if (!lead) return { type: "assign_owner", status: "skipped", detail: { reason: "missing_input" } };
    return executarDestinoDinamico(ctx, lead, config);
  }

  const userId = typeof config.user_id === "string" ? config.user_id : null;
  if (!userId || !lead) return { type: "assign_owner", status: "skipped", detail: { reason: "missing_input" } };

  const elegibilidade = await conferirElegibilidade(ctx, userId);
  if (!elegibilidade.ok) {
    if ("indeterminado" in elegibilidade) {
      return {
        type: "assign_owner",
        status: "failed",
        error: "membro_indeterminado",
        detail: { reason: "membro_indeterminado", erro: elegibilidade.indeterminado },
      };
    }
    return { type: "assign_owner", status: "failed", error: elegibilidade.motivo };
  }

  return atribuirAPessoa(ctx, lead, userId, config);
}

registerAction({ type: "assign_owner", execute });
