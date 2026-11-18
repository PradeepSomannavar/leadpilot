/**
 * Labels pt-br congelados da aba Automações (UI-T3). Fonte única — a timeline
 * de atividade (UI-T4) importa os mesmos mapas, nunca redeclara os textos.
 */
import type { TRIGGER_EVENTS } from "@/lib/schemas/webhooks";
import type { ModuloOpcional } from "@/lib/instalacao/modulos";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";

export type TriggerEvent = (typeof TRIGGER_EVENTS)[number];
export type ActionType =
  | "create_or_move_lead"
  | "send_whatsapp_message"
  | "send_email"
  | "send_ai_message"
  | "add_tag"
  | "remove_tag"
  | "assign_owner"
  | "call_webhook"
  | "start_message_flow"
  | "create_task"
  | "apply_task_plan"
  // #3727 — grava a data do comparecimento num campo de data do negócio; quem
  // conta os dias é a regra do gatilho de data do funil (#989).
  | "set_lead_date_field"
  // #2642 — o único destino que não é o lead: a EQUIPE.
  | "notify_team"
  // #3881 — a automação escolhe a FILA da conversa (módulo `setores`).
  | "define_sector";

export const TRIGGER_LABELS: Record<TriggerEvent, string> = {
  "lead.created": "When a new contact comes in (webhook)",
  "lead.stage_changed": "When a lead changes stage",
  // #1528 — os quatro que nascem do trigger do banco e valem para todo caminho
  // que termina num UPDATE do lead (arraste, botão, lote, IA, o mover da
  // automação). Criar já ganho/perdido ou já com dono NÃO emite: o trigger
  // retorna cedo no INSERT. A frase diz o DESFECHO, que é
  // o que quem integra escuta — não o botão que a pessoa apertou.
  "lead.won": "When a deal is won",
  "lead.lost": "When a deal is lost",
  "lead.reopened": "When a closed lead is reopened",
  "lead.assigned": "When the lead owner changes",
  "message.received": "When a WhatsApp message arrives",
  // A frase é do ponto de vista de quem RECEBE o aviso: a falha é do envio, e
  // é ela que manda o integrador verificar. "não for entregue" cobre os dois
  // caminhos que emitem (recusa da plataforma e pré-voo), sem prometer que a
  // causa é sempre a mesma.
  "message.failed": "When a message isn't delivered",
  "lead.tag_added": "When a lead gets a tag",
  "contact.tag_added": "When a contact gets a tag",
  // #2812 — a frase diz a TRANSIÇÃO (ficha que estava SEM número recebe um), e
  // não "contato atualizado": o que interessa a quem monta a regra é o fato
  // novo, e "atualizado" aconteceria em toda edição de ficha.
  "contact.phone_added": "When a contact gets a phone number",
  // A frase evita "agendamento criado", que não diz ao operador o que ele vê na
  // agenda: um horário marcado pode nascer pendente (o tipo pede confirmação) ou
  // já confirmado, e os dois caem aqui.
  "appointment.created": "When an appointment is scheduled",
  "appointment.confirmed": "When a pending appointment is confirmed",
  "appointment.rescheduled": "When an appointment is rescheduled",
  "appointment.cancelled": "When an appointment is canceled",
  // O desfecho (#1612): a frase diz o que a EQUIPE registrou na tela —
  // "compareceu" e "faltou" são os botões Realizado/Faltou do histórico, e
  // usar outro vocabulário aqui faria o operador procurar o gatilho que já viu.
  "appointment.completed": "When someone attends the appointment",
  "appointment.no_show": "When someone misses the appointment",
  "contact.birthday": "On a contact's birthday",
  // A frase diz o que a regra vê ("uma data do funil"), e não o que o operador
  // escreveu — o campo é escolhido embaixo, e o mesmo rótulo serve para "data
  // do casamento", "vencimento" e "data da prova".
  "lead.date_field_due": "When N days are left until a pipeline date",
  // #1540 — gatilhos por TEMPO: a frase diz a DURAÇÃO, e os detalhes (N, direção,
  // funil) ficam embaixo, na configuração da regra.
  "lead.silent_for": "When it goes N days without a message",
  "lead.stage_stale": "When a lead stays N days in the same stage",
  // #1749 — "negócio alterado". A frase diz o FATO (a edição do negócio) e não
  // "negócio atualizado", que sugeriria qualquer escrita do sistema: o evento
  // nasce só do PATCH de edição do negócio, e o detalhe do que mudou vai na
  // condição, embaixo.
  "lead.updated": "When a deal is changed",
  // #4365 — a frase diz o DESFECHO para quem ligou ("não for atendida"), que é
  // o fato que a regra escuta. "Recebida" separa da ligação FEITA que ninguém
  // atendeu — essa não é perdida, e não dispara este gatilho.
  "voice_call.missed": "When an incoming call isn't answered",
};

export const ACTION_LABELS: Record<ActionType, string> = {
  create_or_move_lead: "Create/move lead in the pipeline",
  send_whatsapp_message: "Send WhatsApp message",
  // #2726 — mesma altura das irmãs: a frase diz o CANAL, que é o que quem
  // monta a regra escolhe. "E-mail" e não "correo": o rótulo é o do produto.
  send_email: "Send email",
  send_ai_message: "Message written by the AI",
  add_tag: "Add tag",
  remove_tag: "Remove tag",
  assign_owner: "Assign to an agent",
  call_webhook: "Notify another system (webhook)",
  start_message_flow: "Start message flow",
  // #1540 — a ação que não fala com o cliente: o lembrete é da equipe.
  create_task: "Create internal task (no message to the client)",
  // #1752 — a SEQUÊNCIA em vez do lembrete único: aplica um plano salvo em
  // Tarefas › Planos ao negócio, criando as N tarefas de uma vez e na ordem.
  apply_task_plan: "Apply a task plan to the deal",
  // #3727 — a ação que não fala com ninguém e não espera: ela GRAVA a data do
  // atendimento, e quem conta os dias é a regra do gatilho de data do funil.
  // A frase diz o dado e o destino, que é o que quem monta a regra escolhe.
  set_lead_date_field: "Save the appointment date in a deal field",
  // #2642 — o único destino que não é o lead. A frase diz "equipe" e não
  // "WhatsApp" porque quem recebe é o WhatsApp cadastrado em Avisos, e quem
  // lê a lista precisa saber que quem recebe é GENTE DA CASA, não o cliente.
  notify_team: "Team message (won deal summary)",
  // #3881 — a frase diz o que muda na operação (a conversa passa a ser
  // distribuída para quem atende aquele setor) e não fala em "sector_id".
  define_sector: "Set the conversation's department",
};

/**
 * #3881 — ação que só existe com um módulo opcional ligado. O seletor
 * "Adicionar ação" e a paleta do canvas não a oferecem com o módulo desligado
 * (o padrão de toda instalação); uma regra que JÁ a grava continua mostrando a
 * caixa, porque o que está salvo não some da tela.
 */
const MODULO_DA_ACAO: Partial<Record<ActionType, ModuloOpcional>> = { define_sector: "setores" };

export function acaoOferecida(tipo: ActionType, modulosLigados: readonly string[] | undefined): boolean {
  const modulo = MODULO_DA_ACAO[tipo];
  return !modulo || (modulosLigados ?? []).includes(modulo);
}

/**
 * #4409 — o gatilho que só dispara com uma capacidade da organização ligada. A
 * ligação perdida nasce do worker de voz, e quem não usa telefonia (o padrão)
 * veria uma opção que nunca dispara. Mesmo desenho de `acaoOferecida`: o gatilho
 * JÁ gravado na regra (`atual`) continua na lista, porque o que está salvo não
 * some da tela.
 */
const CAPACIDADE_DO_GATILHO: Partial<Record<TriggerEvent, CapacidadeDaOrganizacao>> = {
  "voice_call.missed": "telefonia",
};

export function gatilhoOferecido(
  ev: TriggerEvent,
  capacidadesLigadas: readonly string[] | undefined,
  atual?: string,
): boolean {
  const capacidade = CAPACIDADE_DO_GATILHO[ev];
  return !capacidade || ev === atual || (capacidadesLigadas ?? []).includes(capacidade);
}
