import type { Role } from "@/lib/auth/types";
import { PAPEL_MINIMO_DA_CENTRAL } from "@/lib/ai/inbox-destino";
import type { ModuloOpcional } from "@/lib/instalacao/modulos";
import type { CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";

/** Registro de navegação — a ÚNICA lista de destinos do app do tenant. */

export type NavGroupId = "atendimento" | "crm" | "ia" | "canais" | "analise" | "organizacao";

export interface NavGroup {
  id: NavGroupId;
  label: string;
  /**
   * Hub do grupo, quando ele tem telas demais para caber no sidebar.
   * O rótulo é declarado junto do href porque não é derivável:
   */
  hub?: { href: string; label: string };
}

export interface NavMetadata {
  agenciaOnly?: boolean;
  href: string;
  label: string;
  /** Aparece no card do hub e é texto buscável no ⌘K. Nunca vazio. */
  description: string;
  icon: string;
  group: NavGroupId;
  /** Obrigatória em grupo com hub — é o agrupamento por jornada dentro dele. */
  section?: string;
  /** Ausente = viewer. Ver a regra de escolha abaixo. */
  minRole?: Role;
  /** Ausente = só no hub. `true` = uso diário, sobe para o sidebar. */
  sidebar?: boolean;
  healthDot?: boolean;
  /**
   * Contador de pendências ao lado do rótulo. `casos`: casos em que a IA espera
   * uma pessoa (`awaiting_human`) — quem desenha é `ContadorDeCasos`.
   */
  contador?: "casos" | "fila" | "tarefas";
  /** A porta de um MÓDULO OPCIONAL da instalação (`lib/instalacao/modulos.ts`). */
  modulo?: ModuloOpcional;
  /**
   * A porta de uma CAPACIDADE que a organização liga para si
   * (`lib/organizacao/capacidades.ts`).
   */
  capacidade?: CapacidadeDaOrganizacao;
}

/**
 * Grupos por OBJETIVO, na ordem de uso: o que se abre toda hora primeiro, o que
 * se ajusta uma vez por mês por último.
 */
export const NAV_GROUPS: NavGroup[] = [
  { id: "atendimento", label: "Support" },
  { id: "crm", label: "CRM", hub: { href: "/app/crm", label: "See all in CRM" } },
  { id: "ia", label: "AI agent", hub: { href: "/app/ai", label: "See all in AI" } },
  { id: "canais", label: "Channels" },
  { id: "analise", label: "Analytics", hub: { href: "/app/analise", label: "See all in Analytics" } },
  {
    id: "organizacao",
    label: "Organization",
    hub: { href: "/app/settings", label: "Settings" },
  },
];

/** Grupo cujo hub vive no RODAPÉ fixo do sidebar, fora da área que rola. */
export const GRUPO_NO_RODAPE: NavGroupId = "organizacao";

/** A PORTA SOBE AO MENU LATERAL? — a regra, num lugar só. */
export function sobeAoMenuLateral(
  d: Pick<NavMetadata, "sidebar" | "group">,
  temEscolhaExplicita: boolean,
): boolean {
  const grupo = NAV_GROUPS.find((g) => g.id === d.group);
  return !!d.sidebar || (!grupo?.hub && temEscolhaExplicita);
}

/** Como `minRole` foi escolhido — medido tela a tela, não estimado: */
export const NAV_CATALOG = [
  { href: "/app/settings/organizacoes", label: "Client organizations", description: "Create and manage your agency's clients.", icon: "Buildings", group: "organizacao", section: "Business", minRole: "admin", agenciaOnly: true },
  {
    // SEM `sidebar: true`, e a razão não tem nada a ver com a qualidade desta
    // tela: o menu lateral está no limite medido.
    href: "/app/prospecting",
    label: "Prospecting",
    description: "Find companies and run gradual outreach with AI.",
    icon: "Funnel",
    group: "crm",
    minRole: "admin",
    section: "The day-to-day of selling",
  },
  // ---- Atendimento — onde o operador passa o dia ----
  {
    href: "/app/inbox",
    label: "Inbox",
    description: "Your WhatsApp conversations, with you and the AI responding side by side.",
    icon: "Inbox",
    group: "atendimento",
    sidebar: true,
    // Quantas conversas a IA passou para a equipe e esperam uma pessoa (aba Fila).
    contador: "fila",
  },
  {
    href: "/app/radar",
    label: "Radar",
    description: "Who's gone cold and is still open — what's at risk of dying without a response.",
    icon: "ClockCountdown",
    group: "atendimento",
    sidebar: true,
  },
  {
    // Entra em "atendimento", e não em "organizacao", porque a Agenda é onde o
    // dia acontece e não onde ele se configura:
    href: "/app/agenda",
    label: "Calendar",
    description: "What's booked, with whom, and who's attending — yours and your team's.",
    icon: "CalendarBlank",
    group: "atendimento",
    sidebar: true,
  },
  {
    // Módulo opcional (ADR-0002, doc 208): a porta só existe depois que o
    // administrador da instalação instala `lista_de_espera` em `/admin/modulos`.
    href: "/app/agenda/lista-de-espera",
    label: "Waitlist",
    description: "People who agreed to be notified when a time slot opens, in queue order.",
    icon: "CalendarBlank",
    group: "crm",
    section: "The day-to-day of selling",
    minRole: "viewer",
    modulo: "lista_de_espera",
  },
  {
    // Renomeado de "Templates": estes são scripts do atendente, consumidos pelo
    // Composer do inbox.
    href: "/app/templates",
    label: "Quick replies",
    description: "Saved scripts to respond faster, yours or your team's.",
    icon: "FileText",
    group: "atendimento",
    sidebar: true,
  },

  // ---- CRM — o funil ----
  {
    // ⚠️ ERA "Kanban", e a URL continua sendo. O nome saiu da interface porque o
    // produto tinha CINCO vocabulários para a mesma coisa — "Kanban" no menu …
    href: "/app/kanban",
    label: "Pipelines",
    description: "Your sales pipelines — click one to open the client board.",
    icon: "Kanban",
    group: "crm",
    section: "The day-to-day of selling",
    sidebar: true,
  },
  {
    // A campanha vive no CRM e não em Conexões: quem a usa está pensando em
    // QUEM vai falar, não no número que fala.
    href: "/app/campaigns",
    label: "Campaigns",
    description: "Talk to a list of contacts you choose, at the number's pace.",
    icon: "Megaphone",
    group: "crm",
    section: "The day-to-day of selling",
    // SÓ NO HUB, como as demais telas de preparação: o quinto item do sidebar do
    // CRM já fez o menu rolar 13px em 900px (e2e `navegacao.spec.ts`), e a
    // campanha é montada de vez em quando, não aberta todo dia.
  },
  {
    href: "/app/contacts",
    label: "Contacts",
    description: "The people on the other side of the conversation and their history.",
    icon: "Users",
    group: "crm",
    section: "The day-to-day of selling",
    sidebar: true,
  },
  {
    href: "/app/companies",
    label: "Companies",
    description: "B2B registration — company name, CNPJ and decision-makers.",
    icon: "Buildings",
    group: "crm",
    section: "The day-to-day of selling",
    // SEM sidebar: o CRM já tem Funis/Contatos/Tarefas no menu diário; este trio
    // mora no hub "Ver tudo em CRM" para não reabrir a corrida por pixel.
    minRole: "viewer",
    // Módulo opcional da instalação, desligado por padrão (doc 68, #1621).
    modulo: "crm_b2b",
  },
  {
    href: "/app/people",
    label: "People",
    description: "Decision-makers and contacts linked to companies, with multiple phone numbers.",
    icon: "UserCircle",
    group: "crm",
    section: "The day-to-day of selling",
    minRole: "viewer",
    // Módulo opcional da instalação, desligado por padrão (doc 68, #1621).
    modulo: "crm_b2b",
  },
  {
    // Extraída do PR #418 (@clinicacentrodosorrisosc-code). Fica no CRM e no
    // sidebar porque é tela de USO DIÁRIO — quem atende abre para ver o que …
    href: "/app/tasks",
    label: "Tasks",
    description: "What was agreed on, with a deadline — and what's already overdue with no one doing it.",
    icon: "ListChecks",
    group: "crm",
    section: "The day-to-day of selling",
    sidebar: true,
    // As tarefas em aberto DE QUEM ESTÁ LOGADO. Automação, follow-up e aviso de
    // carteira criam tarefa para cada atendente;
    contador: "tarefas",
  },
  {
    // A porta dos planos de tarefa (#1752): montar a sequência UMA vez e o
    // `apply_task_plan` aplicá-la a cada negócio.
    href: "/app/tasks/planos",
    label: "Task plans",
    description: "Reusable task sequences — build once and apply to every deal.",
    icon: "FlowArrow",
    group: "crm",
    section: "The day-to-day of selling",
  },
  {
    // Módulo VoIP (migration 0347). No grupo do CRM pelo mesmo critério de
    // Tarefas:
    href: "/app/calls",
    label: "Calls",
    description: "Call history (AI voice) with transcription.",
    icon: "Phone",
    group: "crm",
    section: "The day-to-day of selling",
    minRole: "manager",
    capacidade: "telefonia",
  },
  {
    // Fila de ligações sobre um funil próprio. A régua está em lib/cold-call/regras.ts.
    href: "/app/cold-call",
    label: "Cold Call",
    description: "Call a list of leads, one at a time, with a script and the outcome of each call.",
    icon: "Phone",
    // No CRM, e não em Atendimento: porta de módulo mora em grupo com hub ("Ver tudo em CRM"),
    // que é o que dá a ela um caminho sem depender de quem personalizou o menu.
    group: "crm",
    section: "The day-to-day of selling",
    minRole: "agent",
    // Módulo opcional da instalação, desligado por padrão (#3933).
    modulo: "cold_call",
  },
  {
    // ⚠️ Esta tela nasceu porque a FERRAMENTA já existia sem ela. O agente de IA
    // vinha com "procurar produto na loja" ligada por padrão, lendo uma tabela …
    href: "/app/products",
    label: "Products",
    description: "The store catalog, with the price the AI agent quotes.",
    icon: "Storefront",
    group: "crm",
    section: "Prepare the sale",
    // SEM `sidebar`: mora atrás de "Ver tudo em CRM".
    //
    // O critério é QUEM CONSOME a tela, e a descrição acima já o entrega: o
    // preço quem responde é o atendente de IA, dentro da conversa. Esta tela é
    // onde o catálogo se CADASTRA — trabalho de quando entra produto novo ou
    // muda preço, não de toda manhã. Quem atende não a abre para vender; abre o
    // Inbox e o funil, que continuam no menu.
  },
  {
    href: "/app/imports",
    label: "Imports",
    description: "CSV/XLSX batches of companies, people and phone numbers.",
    icon: "FileText",
    group: "crm",
    section: "Prepare the sale",
    minRole: "manager",
    // Módulo opcional da instalação, desligado por padrão (doc 68, #1621).
    modulo: "crm_b2b",
  },
  {
    href: "/app/proposals",
    label: "Proposals",
    description: "Draft, review and send commercial proposals — from quote to acceptance.",
    icon: "FileText",
    group: "crm",
    section: "Close the sale",
    capacidade: "propostas",
  },
  {
    // A promessa que o comentário da Agenda fazia desde que ela nasceu.
    href: "/app/settings/tenant/agenda",
    label: "Appointment types",
    description: "What can be booked, how long it lasts, where it happens, and who attends.",
    icon: "CalendarBlank",
    group: "organizacao",
    // "Sua empresa", junto de Atendimento e Empresa: é configuração do NEGÓCIO,
    // não da conta de quem está logado.
    section: "Your company",
    // SEM `sidebar`, como as outras DEZ entradas de "organizacao": este grupo
    // tem hub, e se chega às telas dele por "Configurações". Eu tinha posto
    // `sidebar: true` e a cerca reprovou dizendo "a tela existe e não tem porta
    // na navegação" — a porta existia, era outra.
  },
  {
    // O aviso de agendamento no WhatsApp do dono (migration 0753).
    href: "/app/agenda/avisos",
    label: "Appointment alert",
    description: "Get each booked, rescheduled or canceled appointment on WhatsApp, plus the 7 a.m. summary.",
    icon: "PaperPlaneTilt",
    group: "organizacao",
    section: "Your company",
    // `admin`: escolhe um número conectado e manda nome de cliente para um
    // celular — o mesmo gate da rota e da RLS de `config_aviso_de_agendamento`.
    minRole: "admin",
  },
  {
    href: "/app/settings/tenant/proposals",
    label: "Proposals",
    description: "Configure the default validity and terms for commercial proposals.",
    icon: "FileText",
    group: "organizacao",
    section: "Your company",
    minRole: "manager",
    // Doc 79: é aqui que a EMPRESA liga — então a porta depende só da chave da
    // INSTALAÇÃO (a capacidade da empresa ainda está desligada quando se chega).
    modulo: "propostas",
    // SEM `sidebar`: mora atrás de "Configurações", como as demais telas de
    // settings/tenant que não são de acompanhamento diário.
  },
  {
    href: "/app/settings/tenant/proposals/modelos",
    label: "Proposal templates",
    description: "Customize the platform's templates or create your company's own, including from a proposal you already use.",
    icon: "FileText",
    group: "organizacao",
    section: "Your company",
    minRole: "manager",
    capacidade: "propostas",
    // SEM `sidebar`, como a tela-mãe de Propostas: chega-se por Configurações.
  },
  {
    // O BALCÃO. Fica em CRM, e não em Configurações, porque é uso diário de quem
    // está com a cliente na frente — a tela irmã, em Configurações › Financeiro …
    href: "/app/comandas",
    label: "Service orders",
    description: "What was done, by whom, and how much the client pays.",
    icon: "Receipt",
    group: "crm",
    section: "The day-to-day of selling",
    // ⚠️ FORA do sidebar, e isto foi MEDIDO, não escolhido por gosto. Com
    // `sidebar:
    minRole: "viewer",
    // Módulo de tabela (ADR-0002, #1907): as cinco tabelas da comanda nascem na
    // instalação do `financeiro` em `/admin/modulos`;
    modulo: "financeiro",
  },
  {
    // O catálogo financeiro: contas, formas de pagamento e plano de contas.
    href: "/app/settings/tenant/financeiro",
    label: "Finance",
    description: "Accounts, payment methods, and how each entry is classified.",
    icon: "ChartBar",
    group: "organizacao",
    section: "Your company",
    // Leitura para a organização, escrita para manager+ (é a RLS que decide).
    // `viewer` aqui e não `manager`:
    minRole: "viewer",
  },
  {
    // Estava enterrado em Configurações e ninguém sabia que existia — o achado
    // que originou esta reorganização. A URL não muda; só o lugar na navegação.
    href: "/app/settings/tenant/pipelines",
    label: "Pipeline stages",
    description: "The columns of each pipeline, the business vocabulary, and the loss reasons.",
    icon: "Funnel",
    group: "crm",
    section: "Prepare the sale",
    minRole: "manager",
    // SEM `sidebar`: mora atrás de "Ver tudo em CRM".
    //
    // ⚠️ O ACHADO ORIGINAL NÃO FOI DESFEITO. Ele era "esta tela está enterrada
    // em CONFIGURAÇÕES e ninguém sabe que existe" — o problema era o GRUPO
    // errado, não a profundidade. Ela continua sendo CRM: aparece no hub do
    // CRM, no ⌘K, e o caminho é "CRM › Ver tudo em CRM", nunca mais
    // "Configurações". O que muda é a frequência: desenhar as colunas do funil
    // e escrever os motivos de perda é trabalho de montagem, feito uma vez e
    // revisitado por `manager` de vez em quando — enquanto Funis, Contatos e
    // Tarefas se abrem todo dia. É esse o corte que decide quem fica no menu.
  },

  // ---- Agente de IA — montar, ensinar, acompanhar ----
  {
    href: "/app/ai/agents",
    label: "Agents",
    description: "Who handles conversations for you: instructions, model, tools, and publishing.",
    icon: "Robot",
    group: "ia",
    section: "Set up the agent",
    minRole: "manager",
    sidebar: true,
  },
  {
    href: "/app/ai/followups",
    label: "Follow-ups",
    description: "How the agent follows up on a conversation that's gone cold, so none dies in silence.",
    icon: "FlowArrow",
    group: "ia",
    section: "Set up the agent",
    minRole: "manager",
    sidebar: true,
  },
  {
    // Os roteiros de atendimento (#1130, de @vgamkt): perguntas que a IA conduz
    // durante a conversa.
    href: "/app/ai/atendimento",
    label: "Support flows",
    description: "Questions the AI runs through during the conversation, with the answers stored on the client's profile.",
    icon: "ListChecks",
    group: "ia",
    section: "Set up the agent",
    minRole: "manager",
    modulo: "fluxos_atendimento",
  },
  {
    href: "/app/ai/routers",
    label: "Routers",
    description: "Which agent takes which conversation, and when a human takes over.",
    icon: "Signpost",
    group: "ia",
    section: "Set up the agent",
    minRole: "manager",
    // Saiu do sidebar para dar lugar a Casos: roteador se configura poucas
    // vezes, e o caso pede resposta no mesmo dia. A troca é um-por-um porque o
    // menu inteiro tem de caber em 900px (e2e `navegacao.spec.ts`).
  },
  {
    href: "/app/ai/credentials",
    label: "Credentials",
    description: "The AI provider key that agents use to think.",
    icon: "Key",
    // VOLTOU para "ia"/"Montar o agente" na triagem, e a razão de quem tinha
    // movido VENCEU em vez de estar errada:
    group: "ia",
    section: "Set up the agent",
    minRole: "manager",
  },
  {
    // O sistema chama modelo em 23 lugares e, até esta tela, a escolha vivia
    // espalhada por três pilhas de código e sete variáveis de ambiente — não …
    href: "/app/ai/providers",
    label: "Providers",
    // O "Jev" vem cedo: o ⌘K mostra só o começo da descrição, e a versão
    // longa cortava antes do nome — quem procurava "jev" achava, mas não via por quê.
    description: "Turn on Jev for quick decisions and choose which intelligence handles each part of the system.",
    icon: "Plugs",
    group: "ia",
    section: "Set up the agent",
    minRole: "manager",
    // SEM `sidebar: true`, como as outras nove telas deste grupo. Adicionar as
    // duas telas novas à sidebar estourou a dobra em 900px — medido pelo e2e
    // `navegacao.spec.ts`, que existe justamente porque agrupar o menu o faz
    // crescer. Configurar provedor é tarefa de poucas vezes; o caminho é o hub
    // "Ver tudo em IA", igual a Credenciais, Conhecimento, Memória e Skills.
  },
  {
    href: "/app/ai/knowledge/sources",
    label: "Knowledge",
    description: "The materials the agent checks before answering about your business.",
    icon: "BookOpen",
    group: "ia",
    section: "Teach the agent",
    minRole: "manager",
  },
  {
    href: "/app/ai/memory",
    label: "Memory",
    description: "What the agent has already learned about your operation and reuses.",
    icon: "Brain",
    group: "ia",
    section: "Teach the agent",
    minRole: "manager",
  },
  {
    href: "/app/ai/skills",
    label: "Skills",
    description: "The actions the agent can take on its own during a conversation.",
    icon: "PuzzlePiece",
    group: "ia",
    section: "Teach the agent",
    minRole: "manager",
  },
  {
    href: "/app/ai/cases",
    label: "Cases",
    description: "The conversations the agent has handled, from start to finish.",
    icon: "ClipboardText",
    group: "ia",
    section: "Monitor the agent",
    minRole: "agent",
    // Uso diário: a IA abre caso quando precisa de uma pessoa e segue
    // atendendo enquanto espera.
    sidebar: true,
    contador: "casos",
  },
  {
    href: "/app/ai/inbox",
    label: "Alerts",
    description: "What the AI found and needs a decision from you.",
    icon: "Flag",
    group: "ia",
    section: "Monitor the agent",
    // ⚠️ ESTA ENTRADA NÃO TINHA PISO, E POR ISSO OFERECIA UMA PORTA FECHADA.
    minRole: PAPEL_MINIMO_DA_CENTRAL,
  },
  {
    // "Aviso no WhatsApp", NUNCA "Avisos": a vizinha de cima chama-se "Alertas"
    // e É a central de avisos — todo o vocabulário interno dela é "aviso" …
    href: "/app/ai/cases/avisos",
    label: "WhatsApp alert",
    description: "Get notified on WhatsApp when the assistant opens a case.",
    icon: "PaperPlaneTilt",
    group: "ia",
    section: "Monitor the agent",
    // `admin` porque escolhe um número conectado e manda dado de cliente para um
    // celular — o mesmo gate da rota e da RLS de `config_aviso_de_caso`.
    minRole: "admin",
    // SEM `sidebar`: o grupo IA já tem treze telas e o e2e de navegação exige
    // que o menu inteiro caiba em 900px de altura. Configurar isto é tarefa de
    // poucas vezes; o caminho é o hub "Ver tudo em IA".
  },
  {
    // Órfã: nenhum lugar do app linkava para cá. O flywheel gerava propostas de
    // melhoria do agente e a fila só era vista por quem soubesse a URL.
    href: "/app/ai/proposals",
    label: "Proposals",
    description: "Improvements the AI suggests for itself, waiting on your decision.",
    icon: "Lightbulb",
    group: "ia",
    section: "Monitor the agent",
  },
  {
    // A tela de Uso responde "quanto gastei". Esta responde a pergunta que não
    // tinha lugar nenhum:
    href: "/app/ai/runs",
    label: "Runs",
    description: "What the AI did — and, when it failed, what happened and what to do.",
    icon: "ListChecks",
    group: "ia",
    section: "Monitor the agent",
    minRole: "manager",
    // Idem: fora da sidebar para o menu não passar da dobra. Quem vem para cá
    // está diagnosticando, e chega pelo hub ou pelo link do aviso na Central.
  },
  {
    href: "/app/ai/usage",
    label: "Usage and budget",
    description: "How much the AI has used and what the month's spending cap is.",
    icon: "Gauge",
    group: "ia",
    section: "Monitor the agent",
    minRole: "manager",
  },

  // ---- Canais — por onde as mensagens entram e saem ----
  {
    href: "/app/connections",
    label: "Connections",
    // Cobre os DOIS caminhos desde o PR #105: número por QR e canal oficial da
    // Meta (com os templates dele), cada um numa aba.
    description:
      "Your WhatsApp numbers: via QR or Meta's official channel, with health, reconnection, and templates.",
    icon: "PlugsConnected",
    group: "canais",
    minRole: "admin",
    sidebar: true,
    healthDot: true,
  },
  {
    // Não tinha link nenhum no app inteiro: só se chegava digitando a URL.
    href: "/app/integrations/nuvemshop",
    label: "Nuvemshop",
    description: "Connect the store to bring orders and clients into the CRM.",
    icon: "Storefront",
    group: "canais",
    // A página não filtra por papel, mas as Server Actions de conectar e
    // desconectar exigem admin — mostrar a um viewer seria oferecer botão morto.
    minRole: "admin",
    // SEM `sidebar`: fora do menu lateral por decisão do dono do produto — a
    // integração não é usada nesta instalação e ocupava uma linha de "Canais"
    // toda vez que alguém abria o app.
    //
    // Continua sendo DESTINO, e é por isso que a linha some em vez do bloco
    // inteiro: `searchable()` (abaixo) filtra só por papel, então a tela segue
    // no ⌘K; a rota, a página e as Server Actions ficam intactas; e
    // `tests/unit/navegacao-completude.test.ts` continua vendo uma porta para
    // `/app/integrations/nuvemshop` — apagar a entrada exigiria justificá-la na
    // allowlist de "rota sem porta", que é coisa de rota morta, e esta não está.
    //
    // ⚠️ O grupo "canais" não tem hub, então o ⌘K passa a ser a ÚNICA porta
    // navegável. Para voltar a mostrá-la, basta devolver `sidebar: true`.
  },
  {
    href: "/app/webhooks",
    label: "Webhooks",
    description: "Notify other systems when something happens in here.",
    icon: "WebhooksLogo",
    group: "canais",
    minRole: "manager",
    sidebar: true,
  },

  // ---- Análise — olhar o sistema funcionando ----
  {
    // A terceira ponta do módulo financeiro: Configurações › Financeiro descreve
    // para onde o dinheiro vai, CRM › Comandas é onde o dia acontece, e aqui se …
    href: "/app/faturamento",
    label: "Revenue",
    description: "How much came in, in what form, and how much each person has to receive.",
    icon: "ChartBar",
    group: "analise",
    section: "Money",
    minRole: "viewer",
  },
  {
    // Módulo opcional (ADR-0002), fonte `modulos_instalados` — a porta só existe
    // depois que o administrador da instalação instala `honorarios` em …
    href: "/app/cadencias",
    label: "Email sequences",
    description: "Email sequences per deal, with unsubscribe.",
    icon: "PaperPlaneTilt",
    group: "crm",
    section: "The day-to-day of selling",
    minRole: "manager",
    modulo: "cadencias",
    capacidade: "cadencias",
  },
  {
    href: "/app/settings/cadencias",
    label: "Set up sequences",
    description: "Turn on email sequences in this company.",
    icon: "PaperPlaneTilt",
    group: "organizacao",
    section: "Your company",
    minRole: "admin",
    modulo: "cadencias",
  },
  {
    href: "/app/honorarios",
    label: "Fees",
    description: "Each case's billing model and installment schedule.",
    icon: "ChartBar",
    group: "analise",
    section: "Money",
    minRole: "viewer",
    modulo: "honorarios",
  },
  {
    href: "/app/metrics",
    label: "Performance",
    description: "Pipeline and performance by agent over the last 30 days.",
    icon: "ChartBar",
    group: "analise",
    section: "This period's numbers",
    sidebar: true,
  },
  {
    // Mora aqui, ao lado de Desempenho, porque é a metade que faltava da MESMA
    // tela:
    href: "/app/settings/metas",
    label: "Sales goal",
    description: "How much the company wants to sell in the month, so Performance can measure progress.",
    // `Gauge` (já exportado por lib/ui/icons.ts) e não um gráfico novo:
    icon: "Gauge",
    group: "organizacao",
    section: "Your company",
    // `manager`, a MESMA régua da action: o alvo é o número pelo qual a
    // empresa cobra o próprio time, e quem o define não é quem o persegue.
    minRole: "manager",
  },
  {
    // Logo abaixo de Desempenho porque responde a metade da MESMA pergunta: lá
    // está o que aconteceu depois que a pessoa chegou;
    href: "/app/ads/meta",
    label: "Meta Ads",
    description: "How much each result cost from the campaigns that bring people here.",
    icon: "Megaphone",
    group: "analise",
    section: "This period's numbers",
    // `manager`, e não o `viewer` de Desempenho: aqui não há recorte por
    // pessoa — orçamento e criativo são da empresa inteira.
    minRole: "manager",
    sidebar: true,
  },
  {
    // Irmã de "Desempenho", não a mesma coisa: lá é DESFECHO (funil agora,
    // ganho/perdido por atendente);
    href: "/app/activities",
    label: "Activities",
    description:
      "A report of what the team and agents did in the period: how much, who, and of what type.",
    icon: "ClockCounterClockwise",
    group: "analise",
    section: "This period's numbers",
    sidebar: true,
  },
  {
    // Em Análise, e não em Atendimento: porta de módulo mora em grupo com hub
    // ("Ver tudo em Análise"), como a do Cold Call.
    href: "/app/painel",
    label: "Support dashboard",
    description: "Who's waiting for a reply, who's being served and who was served today, per number.",
    icon: "ListChecks",
    group: "analise",
    section: "This period's numbers",
    // Módulo opcional da instalação, desligado por padrão (#3403).
    modulo: "painel_atendimento",
  },
  {
    // Observabilidade, não configuração: por isso não fica junto dos agentes.
    href: "/app/ai/evolution",
    label: "AI evolution",
    description: "Whether the agent is improving, where it gets things wrong, and what's left to teach it.",
    icon: "ChartLineUp",
    group: "analise",
    section: "The history you can look up",
    minRole: "manager",
  },
  {
    href: "/app/audit",
    label: "Audit Log",
    description: "Who did what, when — the history that never gets erased.",
    icon: "ClockCounterClockwise",
    group: "analise",
    section: "The history you can look up",
    minRole: "manager",
  },

  // ---- Organização — conta, empresa, acesso ----
  {
    href: "/app/settings/profile",
    label: "Profile",
    description: "Your name, language, time zone, and avatar.",
    icon: "UserCircle",
    group: "organizacao",
    section: "Your account",
  },
  {
    href: "/app/settings/security",
    label: "Security",
    description: "Two-step verification, recovery codes, and sessions.",
    icon: "ShieldCheck",
    group: "organizacao",
    section: "Your account",
  },
  {
    href: "/app/settings/notifications",
    label: "Notifications",
    description: "Where and about what you want to be notified.",
    icon: "Bell",
    group: "organizacao",
    section: "Your account",
  },
  {
    href: "/app/settings/aplicativo",
    label: "Mobile app",
    description: "Install the system on your phone's home screen and receive alerts.",
    icon: "DeviceMobile",
    group: "organizacao",
    section: "Your account",
  },
  {
    href: "/app/team",
    label: "Team",
    description: "Who works here, with what role, and how many conversations each person can handle.",
    icon: "UsersThree",
    group: "organizacao",
    section: "Your company",
  },
  {
    // A porta que faltava (issue #144): rodízio de atendimento e restrição de
    // visibilidade existiam inteiros no backend e não tinham NENHUMA tela — só …
    href: "/app/settings/atendimento",
    label: "Conversation distribution",
    description: "Who receives each new client, and what each agent sees.",
    icon: "UsersThree",
    group: "organizacao",
    section: "Your company",
    minRole: "manager",
  },
  {
    // A porta do freio POR EMPRESA do passo `ai_decide` (issue #2367). O #2228
    // criou o passo e o deixou opcional POR REGRA;
    href: "/app/settings/automacoes",
    label: "Automations",
    description: "The single brake for the step where the AI chooses among a rule's options, for the whole company.",
    icon: "FlowArrow",
    group: "organizacao",
    section: "Your company",
    minRole: "manager",
  },
  {
    // A porta que faltava para o vocabulário de etiquetas (issue #852).
    href: "/app/settings/tags",
    label: "Tags",
    description:
      "The company's tag vocabulary: where each one is used and how to rename, merge, or delete it.",
    icon: "Tag",
    group: "organizacao",
    section: "Your company",
    minRole: "manager",
  },
  {
    // A área única dos recursos opcionais (pedido do mantenedor, doc 73/80):
    href: "/app/settings/recursos",
    label: "Optional features",
    description: "Everything that turns on and off, whether it's on, and where to adjust it.",
    icon: "ListChecks",
    group: "organizacao",
    section: "Your company",
    // `manager`: o gerente decide metade das chaves da lista. Atendente e
    // leitor não ajustam nenhuma, e a tela redireciona os dois para /403.
    minRole: "manager",
  },
  {
    href: "/app/settings/tenant",
    label: "Organization",
    description: "Company data, data retention, and LGPD officer.",
    icon: "Buildings",
    group: "organizacao",
    section: "Your company",
    minRole: "admin",
  },
  {
    // Mora em Organização e não em Canais de propósito: o que se configura aqui
    // é a CONTA DE ANÚNCIOS da empresa — dinheiro e identidade comercial, ao lado …
    href: "/app/settings/conversoes",
    label: "Conversions",
    description:
      "Attribute back to the ad the sales it brought, and mark the source of who arrives through the site.",
    icon: "ChartLineUp",
    group: "organizacao",
    section: "Your company",
    // `admin` pelo mesmo critério das vizinhas: o token grava na conta de
    // anúncios da empresa, e quem o troca decide para onde vai o dinheiro de …
    minRole: "admin",
  },
  {
    // Vizinha de Conversões, e SEPARADA dela de propósito. As duas conectam "a
    // Meta" e a tentação de fundi-las é real — mas são credenciais de escopos …
    href: "/app/settings/meta-ads",
    label: "Meta Ads",
    description: "Connect the ad account to read campaign performance.",
    icon: "Megaphone",
    group: "organizacao",
    section: "Your company",
    // `admin` pelo mesmo critério da vizinha, mesmo o token sendo só de
    // leitura:
    minRole: "admin",
  },
  {
    href: "/app/settings/marca",
    label: "Branding",
    description: "The name and color your company shows inside the system.",
    icon: "Palette",
    group: "organizacao",
    section: "Your company",
    // `admin` pelo mesmo motivo da linha de cima: o que se edita ali é
    // identidade da empresa, e dá-lo a `manager` o colocaria abaixo de billing e …
    minRole: "admin",
    // SEM `sidebar`: fica só no hub. Trocar a marca é tarefa de uma vez, e
    // agrupar o menu já o fez crescer — duas telas a mais estouraram a dobra em
    // 900px, medido pelo e2e `navegacao.spec.ts`.
  },
  {
    href: "/app/settings/billing",
    // Spec da cobrança §9: as mensagens de limite e a Central mandam para
    // "Configurações › Plano e cobrança" — o item precisa ter esse nome.
    label: "Plan and billing",
    description: "Your company's payment, plan changes and invoices.",
    icon: "Receipt",
    group: "organizacao",
    section: "Your company",
    minRole: "admin",
  },
  {
    href: "/app/lgpd/requests",
    label: "LGPD",
    description: "Data export and deletion requests made by clients.",
    icon: "ScalesSimple",
    group: "organizacao",
    section: "Data and access",
    minRole: "admin",
  },
  {
    // A tela de gestão da Ouvidoria (#3611, fatia 3). `admin` porque é a régua
    // da leitura:
    href: "/app/ouvidoria",
    label: "Ombudsman",
    description: "Complaints, reports and compliments received by the company, with a protocol number.",
    icon: "Flag",
    group: "organizacao",
    section: "Data and access",
    minRole: "admin",
    modulo: "ouvidoria",
  },
  {
    href: "/app/settings/api-tokens",
    label: "API Tokens",
    description: "Keys for another system to talk to your CRM.",
    icon: "Lock",
    group: "organizacao",
    section: "Data and access",
    minRole: "admin",
  },
  {
    href: "/app/settings/voip-trunk",
    label: "SIP trunk",
    description: "SIP provider credentials for AI voice calls.",
    icon: "Phone",
    group: "organizacao",
    section: "Data and access",
    minRole: "admin",
  },
  {
    // A porta do cadastro do servidor MCP externo (#2948). Em "Dados e acesso"
    // pela MESMA razão de API Tokens e Dados externos:
    href: "/app/settings/servidor-mcp-externo",
    label: "External MCP server",
    description: "The address and key of the outside system the company's AI can query.",
    icon: "Plugs",
    group: "organizacao",
    section: "Data and access",
    minRole: "admin",
  },
  {
    href: "/app/extensions",
    label: "Extensions",
    description:
      "Guides installed to steer work in the CRM, with permissions and state visible.",
    icon: "PuzzlePiece",
    group: "organizacao",
    section: "Your company",
  },
  {
    // A porta da fonte de dados externa (migration 0372). Fica em "Dados e
    // acesso" porque é o MESMO eixo de API Tokens:
    href: "/app/integracao-dados",
    label: "External data",
    description:
      "Connect a database from another system for the agent to query in real time.",
    icon: "PlugsConnected",
    group: "organizacao",
    section: "Data and access",
    // SEM `sidebar`: o menu de Organização já estourou a dobra uma vez e hub é
    // onde se agrupa por uso. Configurar fonte de dados é tarefa de uma vez.
    modulo: "banco_externo",
  },
  {
    // A porta da ajuda dentro do produto (issue #3567, fatia F1). Fica por
    // ÚLTIMO, e isso é a decisão e não a sobra:
    href: "/app/ajuda",
    label: "Help",
    description: "The path for each task, and where to go when something does not go as expected.",
    icon: "BookOpen",
    group: "organizacao",
    section: "Help",
    sidebar: true,
  },
] as const satisfies readonly NavMetadata[];

export type NavDestinationId = (typeof NAV_CATALOG)[number]["href"];
