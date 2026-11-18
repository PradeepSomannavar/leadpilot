import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { InboxKind } from "@/lib/agent-engine/db/repository";
import { ROLE_RANK, type Role } from "@/lib/auth/types";
import { logger } from "@/lib/logger";

/** DTO projetado no servidor. O browser nunca deriva URLs de referências livres. */
export type DestinoDoAviso =
  | { estado: "disponivel"; rotulo: string; href: string; orientacao?: string }
  | { estado: "sem_permissao" | "indisponivel" | "sem_destino"; orientacao: string };

interface ReferenciaDoAviso { kind: string; ref_kind: string | null; ref_id: string | null }
interface Alvo { tabela: string; papel: Role; rotulo: string; href: (id: string, pipelineId?: string) => string; ativo?: boolean }

/** Apenas entidades que têm produtor e superfície atual; agenda nasce com a Task 6. */
export const REFERENCIAS_DE_AVISO = {
  ai_agent: { tabela: "ai_agents", papel: "admin", rotulo: "Review agent", href: (id: string) => `/app/ai/agents/${id}`, ativo: true },
  agenda_reminder_sender: { tabela: "calendar_appointments", papel: "manager", rotulo: "Set up the reminder channel", href: () => "/app/settings/tenant/agenda" },
  appointment: {tabela:"calendar_appointments",papel:"agent",rotulo:"Open appointment",href:(id:string)=>`/app/agenda?compromisso=${id}`},
  conversation: { tabela: "conversations", papel: "agent", rotulo: "Open conversation", href: (id: string) => `/app/inbox/${id}` },
  contact: { tabela: "contacts", papel: "agent", rotulo: "View contact", href: (id: string) => `/app/contacts/${id}` },
  lead: { tabela: "crm_leads", papel: "agent", rotulo: "Open deal", href: (id: string, pipelineId?: string) => `/app/pipelines/${pipelineId}?lead=${id}` },
  followup_enrollment: { tabela: "followup_enrollments", papel: "viewer", rotulo: "Open follow-up", href: (id: string) => `/app/ai/followups/enrollments/${id}` },
  channel_session: { tabela: "channel_sessions", papel: "admin", rotulo: "Review connection", href: () => "/app/connections", ativo: true },
  ai_knowledge_source: { tabela: "ai_knowledge_sources", papel: "manager", rotulo: "Open knowledge base", href: () => "/app/ai/knowledge/sources" },
  agent_case: { tabela: "agent_cases", papel: "agent", rotulo: "Open conversation", href: (id: string) => `/app/ai/cases?caso=${id}` },
  proposal: { tabela: "crm_proposals", papel: "agent", rotulo: "Open proposal", href: (id: string) => `/app/proposals/${id}` },
  // O PONTEIRO do fluxo, não a inscrição: o aviso de `followup_sem_agente` é
  // sobre um fluxo que não tem inscrição nenhuma — é exatamente essa a queixa.
  // `manager` é a mesma régua da aba Fluxos (`canWrite` em FlowsList).
  followup_flow: { tabela: "followup_flow_pointers", papel: "manager", rotulo: "Open the flow", href: (id: string) => `/app/ai/followups/${id}` },
  // A credencial do provedor que ficou sem saldo (`lib/agent-engine/queue/espera-de-saldo.ts`).
  // O remédio é recarregar na conta do provedor, fora do CRM; a tela de
  // credenciais é onde se confere QUAL chave é, e onde se troca por outra.
  ai_provider_credential: { tabela: "ai_provider_credentials", papel: "admin", rotulo: "Review credential", href: () => "/app/ai/credentials" },
  // (migration 0655, issue #2529) A tarefa que vence ou que já venceu: o aviso
  // de prazo leva ao TRABALHO que pede gente, e a lista de tarefas é onde ele
  // está (o mesmo destino do push de tarefa criada, em
  // `lib/tarefas/criar-tarefa.ts`). Sem referência o botão cairia na Central,
  // meio caminho — quem recebe o aviso já está nela.
  task: { tabela: "crm_tasks", papel: "agent", rotulo: "Open task", href: () => "/app/tasks" },
  // Doc 301 = B: o run em que a automação SEGUROU o que fala com o cliente
  // porque a IA mexeu no modo assistido (`lib/automation/parada-no-assistido.ts`).
  // O botão de disparar mora na própria Central; este leva à aba Atividade, onde
  // o run mostra o que rodou e o que ficou parado. `manager`: a mesma régua da
  // tela de Webhooks e da rota que dispara.
  automation_rule_run: { tabela: "automation_rule_runs", papel: "manager", rotulo: "View in automations activity", href: () => "/app/webhooks?aba=atividade" },
} satisfies Record<string, Alvo>;

export type InboxRefKind = keyof typeof REFERENCIAS_DE_AVISO | "organization" | "ai_budget" | "plano" | "job_queue" | "cron_jobs";
type ContextoGeral = { papel: Role; href: string; rotulo: string };
interface Politica { refs: readonly InboxRefKind[]; orientacao: string; geral?: ContextoGeral }
const EVOLUCAO: ContextoGeral = { papel: "manager", href: "/app/ai/evolution", rotulo: "Open assistant evolution" };
const CONEXOES: ContextoGeral = { papel: "admin", href: "/app/connections", rotulo: "Review connections" };

/** Completude em compile time; pares desconhecidos em clones falham fechados. */
export const POLITICAS_DE_AVISO = {
  // O caso parado.  traz só  porque o aviso SEMPRE nasce com
  // o id do caso — nunca é genérico.
  case_stale: { refs: ["agent_case"], orientacao: "Open the conversation and say what to do: close it, ask the client for information, or hand it off to a person." },
  // Aponta para o FLUXO, e não para a tela de agentes onde mora o conserto, por
  // uma razão só: a organização pode ter vários agentes, e nenhum deles é "o"
  // agente deste fluxo — é justamente isso que falta. O botão leva a quem o
  // aviso é sobre; o passo que conserta está escrito no corpo, com as três
  // telas na ordem.
  followup_sem_agente: { refs: ["followup_flow"], orientacao: "Open the agent that handles this number, turn on this flow under «follow-ups it arms» and publish the version." },
  appointment_outcome_required:{refs:["appointment"],orientacao:"Open the appointment and confirm attendance."},
  appointment_recovery_review:{refs:["appointment"],orientacao:"Check the reason and choose the next step on the appointment."},
  routing_unassigned: { refs: ["conversation"], orientacao: "Check the owners in Settings → Support." },
  routing_ia_wait_expired: { refs: ["conversation"], orientacao: "Open the conversation to see how far the AI got. If this keeps happening, check this number's AI agent." },
  qr_rescan: { refs: ["channel_session"], orientacao: "Ask an administrator to review the WhatsApp connection." },
  job_dead: { refs: ["conversation", "job_queue", "cron_jobs"], orientacao: "Check the reason for this alert with an administrator before trying the operation again." },
  event_dead: { refs: [], orientacao: "Ask an administrator to check the processing described in this alert." },
  // `plano` é o teto de IA do plano de cobrança (spec cobrança §5): a IA parou
  // porque o uso incluído acabou, e quem resolve é o admin, na tela do plano.
  budget_exceeded: { refs: ["ai_budget", "plano"], orientacao: "Ask the manager to review the AI limit and usage." },
  budget_warning: { refs: ["ai_budget"], orientacao: "Ask the manager to review the AI limit and usage." },
  // `conversation` primeiro porque é o que o produtor grava hoje (o corpo do
  // aviso ficou CURTO e o contexto foi para dentro da conversa, onde a RLS o
  // protege). `contact` continua na lista por causa dos itens de clone antigo,
  // gravados antes da troca — tirá-lo faria aqueles avisos perderem o destino.
  handoff: { refs: ["conversation", "contact"], orientacao: "Open the conversation: the card at the end of the thread says why the AI handed it off, what it already tried, and whether the client was notified." },
  promotion_review: { refs: [], orientacao: "In the assistant evolution, check the available proposals. This alert doesn't identify a specific proposal.", geral: EVOLUCAO },
  judge_unaligned: { refs: [], orientacao: "In the assistant evolution, check the quality evaluation. This alert doesn't identify a specific evaluation.", geral: EVOLUCAO },
  followup_dead: { refs: ["followup_enrollment"], orientacao: "Ask the manager to review the follow-up that stopped." },
  snooze_expired: { refs: ["conversation"], orientacao: "Check whether it makes sense to resume the support case described in this alert." },
  next_action_ambiguous: { refs: ["contact"], orientacao: "Check the contact's deals and choose which one the next action belongs to." },
  risk_backlog_seeded: { refs: ["organization"], orientacao: "Review the stalled deals in Radar and define the next step." },
  reactivation_expired: { refs: ["organization"], orientacao: "Check in Radar whether it still makes sense to resume the deals indicated." },
  capabilities_missing: { refs: ["conversation"], orientacao: "Ask the manager to review the tools enabled for this conversation's assistant." },
  message_send_stuck: { refs: ["conversation"], orientacao: "Check the reply that didn't arrive before deciding whether you need to send it again." },
  midia_nao_lida: { refs: [], orientacao: "Ask the manager to review the provider and credentials for reading photos and audio.", geral: { papel: "manager", href: "/app/ai/providers", rotulo: "Review AI providers" } },
  channel_template_review: { refs: [], orientacao: "Check the templates in the WhatsApp via Partner connection. This alert doesn't identify a specific template.", geral: { papel: "admin", href: "/app/connections?aba=parceiro&sub=templates", rotulo: "Review channel templates" } },
  // (migration 9327, issue #3635) O mesmo evento no canal OFICIAL DIRETO. O
  // `ref_kind='channel_session'` do produtor é o que responde "QUAL conexão" —
  // a empresa pode ter dois números com modelos homônimos —, e o destino geral
  // é a sub-aba de modelos da aba oficial, não a do parceiro: o modelo reprovado
  // se conserta lá, e mandar para a outra aba é um aviso que leva ao lugar errado.
  channel_template_review_direct: { refs: ["channel_session"], orientacao: "Open Connections › Official channel templates: the rejected template needs a text fix before going back to review.", geral: { papel: "admin", href: "/app/connections?aba=oficial&sub=templates", rotulo: "Review official channel templates" } },
  channel_number_alert: { refs: ["channel_session"], orientacao: "Ask an administrator to review the number's status in Connections.", geral: CONEXOES },
  // Sem `geral`, ao contrário do vizinho acima: o `canal-mudo-watcher` SEMPRE
  // nasce apontando para a conexão que ficou muda (`ref_kind: channel_session`),
  // nunca genérico — quem emite sem referência é uma ponte de canal que este
  // aviso não tem. Um contexto geral aqui seria caminho que nunca executa.
  // A orientação evita "revisar a conexão": nada caiu, e o conserto é um clique
  // de autorização em Conexões — dizer "revisar" mandaria procurar um defeito.
  canal_mudo_sem_numero: { refs: ["channel_session"], orientacao: "Ask an administrator to authorize the test numbers in Connections or open the channel to the public." },
  // Sem `geral`, pelo mesmo motivo do vizinho acima: o item nasce SEMPRE
  // apontando para a conexão que foi pausada (`ref_kind: channel_session`).
  // Nada quebrou, então a orientação não manda "revisar" — manda retomar a
  // pausa, que é o único clique que devolve o canal ao ar. E o aviso fecha
  // sozinho quando isso acontecer.
  canal_pausado: { refs: ["channel_session"], orientacao: "If this channel needs to go back in service, resume the pause in Connections — this notice resolves itself once the pause is lifted." },
  promise_unfulfilled: { refs: ["conversation"], orientacao: "Check the appointment described and define who's responsible." },
  contact_proposal_expired: { refs: ["organization"], orientacao: "The suggestion expired. If the information is still relevant, confirm it with the client before editing their record." },
  conhecimento_nao_indexado: { refs: ["ai_knowledge_source"], orientacao: "Ask the manager to review the material and the reason for the failure in the knowledge base." },
  // Aponta para o CONTATO, e não para a chamada: a ficha do contato é onde mora
  // o botão de ligar (`components/voice/DialButton.tsx`), então "abrir o
  // contexto" e "fazer o que o aviso pede" viram o mesmo clique. Uma tela de
  // detalhe da ligação mostraria o registro de algo que já acabou e deixaria a
  // ação — retornar — a mais dois passos de distância.
  //
  // Chamada de número que não casou com contato nenhum entra sem referência e
  // cai em "sem destino" com a orientação abaixo: o telefone está no corpo do
  // aviso, escrito pelo worker.
  voice_call_missed: { refs: ["contact"], orientacao: "Call back when you can — the caller wasn't answered." },
  proposal_expired_notice: {
    refs: ["proposal"],
    orientacao: "The validity period passed with no decision from the client. Confirm whether the offer is still worth keeping or revise the price.",
  },
  proposal_acceptance_rate_drop: {
    refs: ["organization"],
    orientacao: "The share of accepted proposals has dropped consistently — review the price, term or the default text.",
  },
  proposal_promised_not_created: {
    refs: ["lead"],
    orientacao: "A promised proposal expired without the proposal being created. Open the deal and put together the draft.",
  },
  // Leva AO CASO (`REFERENCIAS_DE_AVISO.agent_case` já aponta para
  // `/app/ai/cases?caso=<id>`), e não a uma tela genérica de conexões: o que
  // está pendente é o ATENDIMENTO, e quem abre o aviso precisa cair nele. A
  // conferência da conexão é o segundo passo, e vai na orientação.
  aviso_de_caso_nao_entregue: { refs: ["agent_case"], orientacao: "This conversation's alert didn't go out on WhatsApp. Open the conversation — it's still waiting — and check the alert connection in Settings." },
  // O Jev percebeu o pedido NA conversa (`lib/ai/decisao/pedidos.ts`): o botão
  // leva a ela, onde está o que o cliente escreveu — a Central não o repete.
  jev_pedido_de_humano: { refs: ["conversation"], orientacao: "Open the conversation and decide whether someone on the team takes over." },
  jev_parar_de_receber: { refs: ["conversation"], orientacao: "Open the conversation and check whether the client really wants to stop receiving messages." },
  // Mesmo par de `message_send_stuck`, para a proposta — o cron devolve a
  // rascunho sozinho, sem reenviar; quem lê decide se envia de novo.
  proposta_travada: { refs: ["proposal"], orientacao: "Check the proposal before deciding whether you need to send it again." },
  proposta_pronta_para_revisao: {
    refs: ["proposal"],
    orientacao: "The AI drafted this proposal — confirm the suggested template (or choose another) and check that every item has a price before sending.",
  },
  // A revisão depois da reativação (`fn_reativar_organizacao`). Nasce SEM
  // referência: o aviso é sobre N conversas, não sobre uma, e com
  // `ref_kind='organization'` o resolvedor não chegaria ao Inbox. O Inbox não
  // tem parâmetro de aba na URL (`app/app/inbox/page.tsx` só lê `id` e
  // `rascunho`), por isso o botão leva ao Inbox e a orientação nomeia as abas.
  // As DUAS: numa empresa com IA, a conversa sem dono e sem silêncio é
  // classificada como `automatico` (comando-da-conversa.ts) e só cai na Fila
  // quando a empresa não tem atendimento automático.
  // 0583: o aviso também nasce SEM conversa (agendamento de disparo único
  // desligado, passo de follow-up descartado). A fila deles é a de
  // IA › Follow-ups (QueueTab lê cron_jobs); a orientação nomeia os dois lugares.
  org_reativada: {
    refs: [],
    orientacao: "The AI didn't reply and won't reply on its own to conversations that arrived during the suspension: open the Inbox and look for them in the Queue and Automatic tabs. The appointments and follow-up steps this alert mentions don't come back on their own either: check AI › Follow-ups.",
    geral: { papel: "agent", href: "/app/inbox", rotulo: "Open the Inbox" },
  },
  // A cobrança do revendedor (spec cobrança §2.5). Os avisos da régua nascem
  // SEM referência e vão pelo `geral`; o de 80% do teto de IA nasce com
  // `ref_kind='plano'` e usa o ramo de `plano` do resolvedor. Os dois levam ao
  // mesmo lugar — Plano e cobrança, onde está o "Pagar agora" — e só quem
  // administra a empresa chega lá (a entrada do menu é `minRole: "admin"`).
  cobranca: {
    refs: ["plano"],
    orientacao:
      "Open Plan and billing: that's where the payment link, card change and plan change are. Only whoever manages the company sees that screen.",
    geral: { papel: "admin", href: "/app/settings/billing", rotulo: "Open plan and billing" },
  },
  // A troca do e-mail de login pelo admin da plataforma. Sem referência: o
  // aviso não leva o id da pessoa (a Central é lida por toda a empresa), e
  // quem precisa conferir é quem administra a equipe.
  email_de_login_trocado: {
    refs: [],
    orientacao: "Confirm with the person that they recognize the change. If they don't, talk to whoever manages the server.",
    geral: { papel: "admin", href: "/app/team", rotulo: "Open the team" },
  },
  // Os dois avisos de prazo de tarefa (#2529) levam à tarefa, e a orientação
  // diz as DUAS saídas possíveis — concluir ou reagendar — porque as duas são
  // conclusões legítimas do aviso: ele não pede que a pessoa se desculpe pelo
  // atraso, pede que o prazo volte a ser verdade.
  task_due: {
    refs: ["task"],
    orientacao: "Open the task and complete it before the deadline — or reschedule now, if you can already see it won't fit.",
  },
  task_overdue: {
    refs: ["task"],
    orientacao: "The task passed its due date without being completed. Open it and complete it, or reschedule the deadline if it's no longer possible.",
  },
  // Spec 32. O resumo nasce SEMPRE apontando para a conexão (`ref_kind: channel_session`),
  // como o `canal_pausado` e o `canal_mudo_sem_numero` — por isso sem `geral`. Papel
  // admin pela entrada `channel_session` de REFERENCIAS_DE_AVISO: é a conexão e o
  // histórico dela que o administrador confere, não a conversa de um cliente.
  recuperacao_da_queda: { refs: ["channel_session"], orientacao: "Check in Connections whether the number is back and whether the history from the downtime came in as expected." },
  // Spec 32. Nasce SEMPRE com `ref_kind: conversation` (a conversa recuperada), como o
  // `message_send_stuck` e o `promise_unfulfilled`. Papel agent pela entrada
  // `conversation`: quem pode ver a conversa pode responder; não há "dono" a quem
  // mandar, porque a conversa recuperada pode não ter responsável.
  cliente_sem_resposta_na_queda: { refs: ["conversation"], orientacao: "Open the conversation and reply to the customer — they wrote while the number was down." },
  // (migration 9027, issue #3371) O aviso nasce SEM referência: o que o conserta
  // não é uma linha do banco, é o login da conta — e o login mora na tela de
  // Credenciais. O botão diz o que fazer ("Reconectar"), não "revisar", porque
  // nada há para inspecionar: a conta precisa ser conectada de novo.
  assinatura_desconectada: { refs: [], orientacao: "The account that pays for the subscription rejected the login. Reconnect in AI › Credentials; this alert resolves itself when the login comes back.", geral: { papel: "admin", href: "/app/ai/credentials", rotulo: "Reconnect the subscription" } },
  // `conversation`: a apresentação do catálogo interrompida
  // (`lib/catalogo/retomada-de-apresentacao.ts`) nasce `other` apontando para a
  // conversa. Nenhum kind de conversa existente diz o que ela diz, e o
  // `message_send_stuck` cala o aviso de automação aberto na mesma janela. A porta
  // passa pela MESMA conferência dos outros kinds: RLS de `conversations` no
  // client da request, papel `agent` da entrada `conversation`.
  other: { refs: ["agenda_reminder_sender", "lead", "conversation", "channel_session", "appointment", "ai_agent", "ai_provider_credential", "agent_case", "automation_rule_run"], orientacao: "Check the situation described in this notification with the person responsible." },
} satisfies Record<InboxKind, Politica>;

/**
 * Quando o rótulo do BOTÃO depende do aviso, não do alvo.
 *
 * `REFERENCIAS_DE_AVISO.contact` diz "Ver contato" — certo para um aviso que
 * pede conferência, errado para um que pede AÇÃO. Numa chamada perdida o botão
 * tem de dizer o que a pessoa vai fazer ao clicar; "ver contato" transforma um
 * pedido em um convite a olhar.
 */
const ROTULO_POR_KIND: Record<string, string> = {
  message_send_stuck: "Open an affected conversation",
  proposta_travada: "Open proposal",
  voice_call_missed: "Call back",
  // "Abrir o fluxo" convida a olhar; o aviso pede CONFERIR qual fluxo está
  // parado antes de ir ligá-lo no agente.
  followup_sem_agente: "View the stalled flow",
  // O aviso é sobre o que o cliente escreveu ali: a ação é ler e decidir.
  jev_pedido_de_humano: "Open the conversation",
  jev_parar_de_receber: "Open the conversation",
};

const SEM_DESTINO: DestinoDoAviso = { estado: "sem_destino", orientacao: "This notification doesn't have a context that can be opened in this version." };
const INDISPONIVEL: DestinoDoAviso = { estado: "indisponivel", orientacao: "This context isn't available to you. It may have been removed or your access may have changed." };
const uuid = z.uuid();
function politica(item: ReferenciaDoAviso): Politica | undefined {
  return Object.hasOwn(POLITICAS_DE_AVISO, item.kind) ? POLITICAS_DE_AVISO[item.kind as InboxKind] : undefined;
}
function alvo(ref: string | null): Alvo | undefined {
  return ref && Object.hasOwn(REFERENCIAS_DE_AVISO, ref) ? REFERENCIAS_DE_AVISO[ref as keyof typeof REFERENCIAS_DE_AVISO] : undefined;
}
function permite(papel: Role, minimo: Role) { return ROLE_RANK[papel] >= ROLE_RANK[minimo]; }
function semPermissao(minimo: Role): DestinoDoAviso {
  return { estado: "sem_permissao", orientacao: minimo === "admin" ? "Ask the admin to review this context." : "Ask the manager to review this context." };
}

/**
 * Recebe EXCLUSIVAMENTE o client autenticado da request. A RLS é dona da regra
 * own/own_and_unassigned, inclusive em suporte; existência via admin não basta.
 * Uma consulta por tipo, não por aviso. Erro, ausência e referência externa não
 * revelam existência nem liberam URL. Não há escrita ou resolução automática.
 */
export async function resolverDestinosDosAvisos<T extends ReferenciaDoAviso>(
  leitor: SupabaseClient, organizationId: string, papel: Role, itens: T[],
): Promise<Array<T & { destination: DestinoDoAviso }>> {
  const grupos = new Map<string, Set<string>>();
  for (const item of itens) {
    const p = politica(item), a = alvo(item.ref_kind);
    if (!p || !a || !p.refs.includes(item.ref_kind as InboxRefKind) || !permite(papel, a.papel) || !uuid.safeParse(item.ref_id).success) continue;
    const ids = grupos.get(item.ref_kind!) ?? new Set<string>();
    ids.add(item.ref_id!);
    grupos.set(item.ref_kind!, ids);
  }
  const visiveis = new Map<string, Set<string>>();
  const funilPorLead = new Map<string, string>();
  await Promise.all([...grupos].map(async ([ref, ids]) => {
    const a = alvo(ref)!;
    try {
      let query = leitor.from(a.tabela).select(ref === "lead" ? "id, pipeline_id" : "id").eq("organization_id", organizationId).in("id", [...ids]);
      if (a.ativo) query = query.is("archived_at", null);
      const { data, error } = await query;
      if (error) throw new Error("consulta_indisponivel");
      if (ref === "lead") {
        const leads = (data ?? []) as unknown as Array<{ id: string; pipeline_id: string }>;
        const idsDeFunis = [...new Set(leads.map(l => l.pipeline_id).filter(id => uuid.safeParse(id).success))];
        if (idsDeFunis.length > 0) {
          // A FK simples não prova organização: legado inconsistente também
          // precisa falhar fechado. Um segundo lote valida a superfície real.
          const { data: funis, error: erroFunis } = await leitor.from("crm_pipelines").select("id").eq("organization_id", organizationId).in("id", idsDeFunis);
          if (erroFunis) throw new Error("consulta_indisponivel");
          const permitidos = new Set((funis ?? []).map((f: { id: string }) => f.id));
          for (const lead of leads) if (permitidos.has(lead.pipeline_id)) funilPorLead.set(lead.id, lead.pipeline_id);
        }
        visiveis.set(ref, new Set(funilPorLead.keys()));
      } else visiveis.set(ref, new Set(((data ?? []) as unknown as Array<{ id: string }>).map(linha => linha.id)));
    } catch {
      // Somente catálogo fechado e contagem. Nunca erro bruto, título, UUID ou payload.
      logger.warn("[inbox] contexto indisponível na projeção", { referencia: ref, quantidade: ids.size });
    }
  }));
  return itens.map((item) => {
    const p = politica(item);
    let destination: DestinoDoAviso = SEM_DESTINO;
    if (p) {
      if (item.ref_kind === null && item.ref_id === null) {
        destination = p.geral
          ? permite(papel, p.geral.papel) ? { estado: "disponivel", href: p.geral.href, rotulo: p.geral.rotulo, orientacao: p.orientacao } : semPermissao(p.geral.papel)
          : { estado: "sem_destino", orientacao: p.orientacao };
      } else if (!p.refs.includes(item.ref_kind as InboxRefKind) || !uuid.safeParse(item.ref_id).success) {
        destination = INDISPONIVEL;
      } else {
        const a = alvo(item.ref_kind);
        if (a) {
          destination = !permite(papel, a.papel) ? semPermissao(a.papel)
            : visiveis.get(item.ref_kind!)?.has(item.ref_id!)
              ? { estado: "disponivel", rotulo: ROTULO_POR_KIND[item.kind] ?? a.rotulo, href: a.href(item.ref_id!, funilPorLead.get(item.ref_id!)) }
              : INDISPONIVEL;
        } else if (item.ref_kind === "ai_budget" || item.ref_kind === "organization") {
          destination = item.ref_id !== organizationId ? INDISPONIVEL
            : item.kind === "contact_proposal_expired" ? { estado: "sem_destino", orientacao: p.orientacao }
            : !permite(papel, item.ref_kind === "ai_budget" ? "manager" : "agent") ? semPermissao("manager")
            : { estado: "disponivel", href: item.ref_kind === "ai_budget" ? "/app/ai/usage" : "/app/radar", rotulo: item.ref_kind === "ai_budget" ? "Open AI usage" : "Open Radar" };
        } else if (item.ref_kind === "plano") {
          // Plano é assunto do ADMIN (a entrada de Configurações é `minRole: "admin"`).
          destination = item.ref_id !== organizationId ? INDISPONIVEL
            : !permite(papel, "admin") ? semPermissao("admin")
            : { estado: "disponivel", href: "/app/settings/billing", rotulo: "Open plan and billing" };
        } else destination = { estado: "sem_destino", orientacao: p.orientacao };
      }
    }
    return { ...item, destination };
  });
}

/**
 * O papel mínimo para enxergar a Central de avisos: a lista, o contador do sino,
 * o resolver de um aviso e o "Marcar todos resolvidos" exigem este papel, e o
 * push dos avisos (`lib/notifications/push-dos-avisos.ts`) usa o mesmo.
 */
export const PAPEL_MINIMO_DA_CENTRAL: Role = "agent";

/**
 * Quem ENXERGA um aviso da Central (migration 0689, doc de decisão 162): sem
 * `para_user_id` é da empresa inteira; com ele, só daquela pessoa. É o filtro
 * `.or()` do PostgREST que a lista, o contador do sino, o "Marcar todos
 * resolvidos" e o resolver de um aviso aplicam — os quatro com o mesmo texto,
 * para que o que a pessoa vê seja exatamente o que ela resolve. `userId` vem do
 * JWT validado (`requireRole` → `getUser`), nunca do corpo.
 */
export function avisoVisivelPara(userId: string): string {
  return `para_user_id.is.null,para_user_id.eq.${userId}`;
}
