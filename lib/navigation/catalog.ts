import type { Role } from "@/lib/auth/types";
import { INBOX_MINIMUM_ROLE } from "@/lib/ai/inbox-destination";
import type { OptionalModule } from "@/lib/installation/modules";
import type { OrganizationCapability } from "@/lib/organization/capabilities";


export type NavGroupId = "atendimento" | "crm" | "ia" | "canais" | "analise" | "organizacao";

export interface NavGroup {
  id: NavGroupId;
  label: string;
  hub?: { href: string; label: string };
}

export interface NavMetadata {
  agenciaOnly?: boolean;
  href: string;
  label: string;
  description: string;
  icon: string;
  group: NavGroupId;
  section?: string;
  minRole?: Role;
  sidebar?: boolean;
  healthDot?: boolean;
  contador?: "casos" | "fila" | "tarefas";
  modulo?: OptionalModule;
  capacidade?: OrganizationCapability;
}

export const NAV_GROUPS: NavGroup[] = [
  { id: "atendimento", label: "Support" },
  { id: "crm", label: "CRM", hub: { href: "/app/crm", label: "See all in CRM" } },
  { id: "ia", label: "AI agent", hub: { href: "/app/ai", label: "See all in AI" } },
  { id: "canais", label: "Channels" },
  { id: "analise", label: "Analytics", hub: { href: "/app/analytics", label: "See all in Analytics" } },
  {
    id: "organizacao",
    label: "Organization",
    hub: { href: "/app/settings", label: "Settings" },
  },
];

export const FOOTER_GROUP: NavGroupId = "organizacao";

export function movesToSidebar(
  d: Pick<NavMetadata, "sidebar" | "group">,
  hasChoiceExplicit: boolean,
): boolean {
  const group = NAV_GROUPS.find((g) => g.id === d.group);
  return !!d.sidebar || (!group?.hub && hasChoiceExplicit);
}

export const NAV_CATALOG = [
  { href: "/app/settings/organizations", label: "Client organizations", description: "Create and manage your agency's clients.", icon: "Buildings", group: "organizacao", section: "Business", minRole: "admin", agenciaOnly: true },
  {
    href: "/app/prospecting",
    label: "Prospecting",
    description: "Find companies and run gradual outreach with AI.",
    icon: "Funnel",
    group: "crm",
    minRole: "admin",
    section: "The day-to-day of selling",
  },
  {
    href: "/app/inbox",
    label: "Inbox",
    description: "Your WhatsApp conversations, with you and the AI responding side by side.",
    icon: "Inbox",
    group: "atendimento",
    sidebar: true,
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
    href: "/app/calendar",
    label: "Calendar",
    description: "What's booked, with whom, and who's attending — yours and your team's.",
    icon: "CalendarBlank",
    group: "atendimento",
    sidebar: true,
  },
  {
    href: "/app/calendar/waitlist",
    label: "Waitlist",
    description: "People who agreed to be notified when a time slot opens, in queue order.",
    icon: "CalendarBlank",
    group: "crm",
    section: "The day-to-day of selling",
    minRole: "viewer",
    modulo: "lista_de_espera",
  },
  {
    // Composer do inbox.
    href: "/app/templates",
    label: "Quick replies",
    description: "Saved scripts to respond faster, yours or your team's.",
    icon: "FileText",
    group: "atendimento",
    sidebar: true,
  },

  {
    href: "/app/kanban",
    label: "Pipelines",
    description: "Your sales pipelines — click one to open the client board.",
    icon: "Kanban",
    group: "crm",
    section: "The day-to-day of selling",
    sidebar: true,
  },
  {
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
    minRole: "viewer",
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
    modulo: "crm_b2b",
  },
  {
    href: "/app/tasks",
    label: "Tasks",
    description: "What was agreed on, with a deadline — and what's already overdue with no one doing it.",
    icon: "ListChecks",
    group: "crm",
    section: "The day-to-day of selling",
    sidebar: true,
    contador: "tarefas",
  },
  {
    href: "/app/tasks/plans",
    label: "Task plans",
    description: "Reusable task sequences — build once and apply to every deal.",
    icon: "FlowArrow",
    group: "crm",
    section: "The day-to-day of selling",
  },
  {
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
    href: "/app/cold-call",
    label: "Cold Call",
    description: "Call a list of leads, one at a time, with a script and the outcome of each call.",
    icon: "Phone",
    group: "crm",
    section: "The day-to-day of selling",
    minRole: "agent",
    modulo: "cold_call",
  },
  {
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
    href: "/app/settings/tenant/calendar",
    label: "Appointment types",
    description: "What can be booked, how long it lasts, where it happens, and who attends.",
    icon: "CalendarBlank",
    group: "organizacao",
    section: "Your company",
    // SEM `sidebar`, como as outras DEZ entradas de "organizacao": este grupo
    // tem hub, e se chega às telas dele por "Configurações". Eu tinha posto
    // `sidebar: true` e a cerca reprovou dizendo "a tela existe e não tem porta
    // na navegação" — a porta existia, era outra.
  },
  {
    href: "/app/calendar/notices",
    label: "Appointment alert",
    description: "Get each booked, rescheduled or canceled appointment on WhatsApp, plus the 7 a.m. summary.",
    icon: "PaperPlaneTilt",
    group: "organizacao",
    section: "Your company",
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
    modulo: "propostas",
    // SEM `sidebar`: mora atrás de "Configurações", como as demais telas de
    // settings/tenant que não são de acompanhamento diário.
  },
  {
    href: "/app/settings/tenant/proposals/templates",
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
    href: "/app/tabs",
    label: "Service orders",
    description: "What was done, by whom, and how much the client pays.",
    icon: "Receipt",
    group: "crm",
    section: "The day-to-day of selling",
    // `sidebar:
    minRole: "viewer",
    modulo: "financeiro",
  },
  {
    href: "/app/settings/tenant/finance",
    label: "Finance",
    description: "Accounts, payment methods, and how each entry is classified.",
    icon: "ChartBar",
    group: "organizacao",
    section: "Your company",
    minRole: "viewer",
  },
  {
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
    href: "/app/ai/customer-service",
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
    // movido VENCEU em vez de estar errada:
    group: "ia",
    section: "Set up the agent",
    minRole: "manager",
  },
  {
    href: "/app/ai/providers",
    label: "Providers",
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
    minRole: INBOX_MINIMUM_ROLE,
  },
  {
    href: "/app/ai/cases/notices",
    label: "WhatsApp alert",
    description: "Get notified on WhatsApp when the assistant opens a case.",
    icon: "PaperPlaneTilt",
    group: "ia",
    section: "Monitor the agent",
    minRole: "admin",
    // SEM `sidebar`: o grupo IA já tem treze telas e o e2e de navegação exige
    // que o menu inteiro caiba em 900px de altura. Configurar isto é tarefa de
    // poucas vezes; o caminho é o hub "Ver tudo em IA".
  },
  {
    href: "/app/ai/proposals",
    label: "Proposals",
    description: "Improvements the AI suggests for itself, waiting on your decision.",
    icon: "Lightbulb",
    group: "ia",
    section: "Monitor the agent",
  },
  {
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

  {
    href: "/app/connections",
    label: "Connections",
    description:
      "Your WhatsApp numbers: via QR or Meta's official channel, with health, reconnection, and templates.",
    icon: "PlugsConnected",
    group: "canais",
    minRole: "admin",
    sidebar: true,
    healthDot: true,
  },
  {
    href: "/app/integrations/nuvemshop",
    label: "Nuvemshop",
    description: "Connect the store to bring orders and clients into the CRM.",
    icon: "Storefront",
    group: "canais",
    minRole: "admin",
    // SEM `sidebar`: fora do menu lateral por decisão do dono do produto — a
    // integração não é usada nesta instalação e ocupava uma linha de "Canais"
    // toda vez que alguém abria o app.
    //
    // Continua sendo DESTINO, e é por isso que a linha some em vez do bloco
    // inteiro: `searchable()` (abaixo) filtra só por papel, então a tela segue
    // no ⌘K; a rota, a página e as Server Actions ficam intactas; e
    // `tests/unit/navigation-completeness.test.ts` continua vendo uma porta para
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

  {
    href: "/app/revenue",
    label: "Revenue",
    description: "How much came in, in what form, and how much each person has to receive.",
    icon: "ChartBar",
    group: "analise",
    section: "Money",
    minRole: "viewer",
  },
  {
    href: "/app/cadences",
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
    href: "/app/settings/cadences",
    label: "Set up sequences",
    description: "Turn on email sequences in this company.",
    icon: "PaperPlaneTilt",
    group: "organizacao",
    section: "Your company",
    minRole: "admin",
    modulo: "cadencias",
  },
  {
    href: "/app/fees",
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
    href: "/app/settings/goals",
    label: "Sales goal",
    description: "How much the company wants to sell in the month, so Performance can measure progress.",
    icon: "Gauge",
    group: "organizacao",
    section: "Your company",
    minRole: "manager",
  },
  {
    href: "/app/ads/meta",
    label: "Meta Ads",
    description: "How much each result cost from the campaigns that bring people here.",
    icon: "Megaphone",
    group: "analise",
    section: "This period's numbers",
    minRole: "manager",
    sidebar: true,
  },
  {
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
    href: "/app/dashboard",
    label: "Support dashboard",
    description: "Who's waiting for a reply, who's being served and who was served today, per number.",
    icon: "ListChecks",
    group: "analise",
    section: "This period's numbers",
    modulo: "painel_atendimento",
  },
  {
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
    href: "/app/settings/app",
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
    href: "/app/settings/customer-service",
    label: "Conversation distribution",
    description: "Who receives each new client, and what each agent sees.",
    icon: "UsersThree",
    group: "organizacao",
    section: "Your company",
    minRole: "manager",
  },
  {
    href: "/app/settings/automations",
    label: "Automations",
    description: "The single brake for the step where the AI chooses among a rule's options, for the whole company.",
    icon: "FlowArrow",
    group: "organizacao",
    section: "Your company",
    minRole: "manager",
  },
  {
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
    href: "/app/settings/optional-features",
    label: "Optional features",
    description: "Everything that turns on and off, whether it's on, and where to adjust it.",
    icon: "ListChecks",
    group: "organizacao",
    section: "Your company",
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
    href: "/app/settings/conversions",
    label: "Conversions",
    description:
      "Attribute back to the ad the sales it brought, and mark the source of who arrives through the site.",
    icon: "ChartLineUp",
    group: "organizacao",
    section: "Your company",
    minRole: "admin",
  },
  {
    href: "/app/settings/meta-ads",
    label: "Meta Ads",
    description: "Connect the ad account to read campaign performance.",
    icon: "Megaphone",
    group: "organizacao",
    section: "Your company",
    minRole: "admin",
  },
  {
    href: "/app/settings/branding",
    label: "Branding",
    description: "The name and color your company shows inside the system.",
    icon: "Palette",
    group: "organizacao",
    section: "Your company",
    minRole: "admin",
    // SEM `sidebar`: fica só no hub. Trocar a marca é tarefa de uma vez, e
    // agrupar o menu já o fez crescer — duas telas a mais estouraram a dobra em
    // 900px, medido pelo e2e `navegacao.spec.ts`.
  },
  {
    href: "/app/settings/billing",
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
    href: "/app/ombudsman",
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
    href: "/app/settings/external-mcp-server",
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
    href: "/app/data-integration",
    label: "External data",
    description:
      "Connect a database from another system for the agent to query in real time.",
    icon: "PlugsConnected",
    group: "organizacao",
    section: "Data and access",
    modulo: "banco_externo",
  },
  {
    href: "/app/help",
    label: "Help",
    description: "The path for each task, and where to go when something does not go as expected.",
    icon: "BookOpen",
    group: "organizacao",
    section: "Help",
    sidebar: true,
  },
] as const satisfies readonly NavMetadata[];

export type NavDestinationId = (typeof NAV_CATALOG)[number]["href"];
