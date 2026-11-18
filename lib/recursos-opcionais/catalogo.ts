/**
 * OS RECURSOS OPCIONAIS — a lista única de tudo que se liga e desliga.
 *
 * ─── O defeito que ela fecha ────────────────────────────────────────────────
 *
 * Pedido do mantenedor (doc 73, desenho no doc 80): "estamos acumulando muitas
 * coisas opcionais e até agora não entendi onde ficam os lugares para
 * ativar/desativar". Não existia um lugar que as juntasse: os módulos do
 * servidor moravam numa tela chamada "Comportamento", as chaves de cada empresa
 * em pelo menos nove telas, e as que dependem do servidor em tela nenhuma.
 *
 * ─── O que esta lista É, e o que ela NÃO é ──────────────────────────────────
 *
 * É o MAPA: o que cada recurso faz, quem decide, o padrão, onde se liga e, onde
 * dá para ler, se está ligado. As duas telas que a projetam
 * (`/admin/sistema` e `/app/settings/recursos`) só mostram e levam até lá.
 *
 * NÃO é um segundo caminho de escrita. Quem liga continua sendo a tela do
 * assunto (`href`); duas telas gravando a mesma chave acabariam discordando.
 *
 * ─── Por que ninguém esquece de pôr um recurso aqui ─────────────────────────
 *
 * Os módulos da instalação saem DIRETO de `MODULOS_OPCIONAIS`: o texto de cada
 * um é um `Record<ModuloOpcional, …>`, então módulo novo sem texto não compila.
 * E `tests/unit/recursos-opcionais-catalogo.test.ts` reprova porta com
 * `modulo:`/`capacidade:` no menu que não esteja aqui — o mesmo mecanismo que
 * impede tela sem porta.
 *
 * Os textos são a CHAVE em português do dicionário (`lib/i18n/dicionario.ts`);
 * quem desenha passa por `t()`/`traduzir()`.
 */
import { type Role, visibilidadeRestritaAoAtendente } from "@/lib/auth/types";
import { MODULOS_AINDA_NAO_LIGAVEIS, MODULOS_OPCIONAIS, MODULOS_OPCIONAIS_POR_FLAG, MODULOS_SO_DA_INSTALACAO, type ModuloOpcional } from "@/lib/instalacao/modulos";
import { moduloDoCatalogo } from "@/lib/modulos/catalogo";
import { NAV_CATALOG, type NavMetadata } from "@/lib/navigation/catalogo";
import { vendaPeloCanalLigada } from "@/lib/conversoes/venda-pelo-canal";
import { lerConfigDoJev } from "@/lib/ai/decisao/config";
import { capacidadesLigadas, type CapacidadeDaOrganizacao } from "@/lib/organizacao/capacidades";
import { conversaFicaComQuemAtendeu } from "@/lib/schemas/routing";
import { configAssinatura } from "@/lib/messaging/assinatura";

/** Quem decide: o servidor inteiro, a empresa, cada agente, ou o arquivo do servidor. */
export type NivelDoRecurso = "instalacao" | "organizacao" | "agente" | "servidor";

/**
 * `varia`: vale por número, etapa ou agente — não há um "ligado" da empresa.
 * `nao_verificado`: o estado mora na tela do recurso e esta lista não o lê.
 * `nao_lido`: a leitura falhou agora. Nunca vira "desligado" — "não sei"
 * disfarçado de "desligado" faz procurar um interruptor quando o problema é o banco.
 */
export type EstadoDoRecurso = "ligado" | "desligado" | "varia" | "nao_verificado" | "nao_lido";

export type QuemDecide = "dono_do_servidor" | "admin" | "manager";

/** O que as leituras precisam. `null` = aquela fonte não respondeu. */
export interface FontesDeEstado {
  modulos: readonly ModuloOpcional[] | null;
  /** `organizations.settings` da empresa ativa. */
  settings: Record<string, unknown> | null;
  /** Detecção dos recursos do servidor, por `id`. Ausente/`null` = não detectado. */
  servidor: Readonly<Record<string, boolean | null>>;
  /**
   * A telefonia está em uso NESTA organização (#1290) — o mesmo sinal que decide
   * o item Chamadas no menu (`lib/telefonia/em-uso.ts`): o tronco SIP salvo.
   * `null` = não lido. Booleano porque a leitura compartilhada falha fechada e
   * não distingue "desligada" de "não li" — igual a `modulosLigados()`.
   */
  telefonia: boolean | null;
}

export interface RecursoOpcional {
  id: string;
  nome: string;
  oQueFaz: string;
  nivel: NivelDoRecurso;
  padrao: "ligado" | "desligado" | "varia";
  quemDecide: QuemDecide;
  /** Onde se liga. `null` = não há tela (só o arquivo do servidor). */
  href: string | null;
  /** O módulo da instalação — o próprio (nível instalação) ou o que o recurso exige. */
  modulo?: ModuloOpcional;
  capacidade?: CapacidadeDaOrganizacao;
  /** Só `servidor`: o que fazer, em uma linha. */
  comoLigar?: string;
  ler?: (f: FontesDeEstado) => EstadoDoRecurso;
}

function objeto(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const varia = (): EstadoDoRecurso => "varia";

/** Leitura de uma chave de `organizations.settings`. Nunca lança (quem chama embrulha). */
function peloSettings(ligado: (s: Record<string, unknown>) => boolean) {
  return (f: FontesDeEstado): EstadoDoRecurso =>
    f.settings === null ? "nao_lido" : ligado(f.settings) ? "ligado" : "desligado";
}

function peloServidor(id: string) {
  return (f: FontesDeEstado): EstadoDoRecurso => {
    const v = f.servidor[id];
    return v === true ? "ligado" : v === false ? "desligado" : "nao_lido";
  };
}

/** Nome e linha de cada módulo. `Record` exaustivo: módulo novo sem texto não compila. */
const TEXTO_DO_MODULO: Record<ModuloOpcional, { nome: string; oQueFaz: string }> = {
  banco_externo: {
    nome: "External database",
    oQueFaz: "The agent queries the database of another system the company uses, like an ERP or another CRM.",
  },
  fluxos_atendimento: {
    nome: "Support flows",
    oQueFaz: "The AI runs a script of questions in the conversation and saves the answers to the client's record.",
  },
  propostas: {
    nome: "Commercial proposals",
    oQueFaz: "The AI builds the proposal from the company's templates and the PDF goes out over WhatsApp.",
  },
  crm_b2b: {
    nome: "Companies and people (B2B sales)",
    oQueFaz: "Company registration by CNPJ, the people who decide within them, and spreadsheet import.",
  },
  cadencias: { nome: "Email sequences", oQueFaz: "Optional email sequences per deal, with unsubscribe and authorized tracking." },
  honorarios: {
    nome: "Fees",
    oQueFaz: "Fee contracts with installments and tracking of what's already been paid.",
  },
  // #1907 item 4 — a linha do catálogo de recursos opcionais (#1876): a
  // comanda, o caixa e as comissões. Módulo de tabela, então o `href` do mapa
  // (`MODULOS_OPCIONAIS_POR_FLAG`) já aponta para `/admin/modulos`.
  financeiro: {
    nome: "Service orders",
    oQueFaz: "The service tab: items, payment method, commissions and loyalty.",
  },
  lista_de_espera: {
    nome: "Calendar waitlist",
    oQueFaz: "When a time slot opens, the spot is offered to one person at a time, among those who agreed to be notified.",
  },
  ouvidoria: {
    nome: "Ombudsman",
    oQueFaz: "Complaints, reports, compliments and suggestions with their own protocol number, read only by administrators and outside the pipeline.",
  },
  cobranca: {
    nome: "Billing your customers",
    oQueFaz: "You create plans and bill the companies in this installation, with a free trial and suspension for those who don't pay.",
  },
  login_codex: {
    nome: "Codex subscription login",
    oQueFaz:
      "Connects the ChatGPT subscription (the same login as Codex): each company connects its own account, in Credentials, with the same company's API key as a fallback. Off by default.",
  },
  setores: {
    nome: "Service sectors",
    oQueFaz:
      "Groups the team's agents by area and distributes conversations that have a department set among those serving that area, within the department's hours. Conversations without a department still go by number, as before.",
  },
  avisos: {
    nome: "Team announcements",
    oQueFaz: "The company admin writes an announcement and it arrives as a notification on the team's devices.",
  },  conferir_whatsapp: {
    nome: "Check WhatsApp in prospecting",
    oQueFaz: "Before reaching out, asks WhatsApp whether the found company's phone has an account, and leaves out those that don't.",
  },
  mcp_por_agente: {
    nome: "External tools per agent",
    oQueFaz:
      "Each agent connects its own external tool servers, and the customer can authorize, through the conversation, access to their account in a third-party system.",
  },
  cold_call: {
    nome: "Cold Call (call queue)",
    oQueFaz: "A queue to call a list of leads, one at a time, with a script and each call's outcome moving the lead in the pipeline.",
  },
  status_whatsapp: {
    nome: "WhatsApp Status through integrations",
    oQueFaz: "Posts an image to the Status of a number connected by QR code, at the request of a system connected to the MCP server, to a contact list or to everyone.",
  },
  painel_atendimento: {
    nome: "Support dashboard",
    oQueFaz: "A screen with three columns, per number: who's waiting for a reply, who's being served and who was served today.",
  },
  reservas_de_lugar: {
    nome: "Place reservations",
    oQueFaz: "The calendar books a place, such as a table, box or court, with capacity in people.",
  },
  link_de_pagamento: {
    nome: "Payment link in the conversation",
    oQueFaz:
      "The amount to charge is recorded on a conversation through the API, at /api/v1/conversations/[id]/pagamentos (an integration; there is no button on screen yet), and the response includes an address to paste into the payment link; when the customer pays, the provider sends a notice and the deal moves to won.",
  },
  canal_bot: {
    nome: "Messaging bot (@BotFather)",
    oQueFaz: "Each company connects in Connections a bot created with @BotFather, and private conversations with it arrive in the Inbox.",
  },
  campanha_por_email: {
    nome: "Email campaign (under construction)",
    oQueFaz: "The foundation of email campaigns: subject, body and audience. It can't be turned on yet, because sending with unsubscribe is missing.",
  },
  revisao_por_km: {
    nome: "Mileage-based service",
    oQueFaz: "The mileage entered on the deal becomes the expected date of the next service, in the date field the pipeline chose.",
  },  agencias: {
    nome: "Agencies manage clients",
    oQueFaz: "An agency company creates its clients' companies and enters them to manage, without a separate login in each one; everything it does there is recorded with the agency's name.",
  },
  catalogo_por_feed: {
    nome: "Catalog synced by feed",
    oQueFaz:
      "The catalog follows on its own the feed the reseller's inventory system publishes: every 2 hours it creates, updates and deactivates products, without deleting any.",
  },
};

/**
 * Onde a EMPRESA usa o módulo: a primeira porta do menu que o declara. Lido do
 * menu, e não escrito aqui, para não haver segunda lista de endereços.
 */
export function portaDoModuloNaEmpresa(modulo: ModuloOpcional): { href: string; minRole?: Role } | null {
  const porta = (NAV_CATALOG as readonly NavMetadata[]).find((d) => d.modulo === modulo);
  return porta ? { href: porta.href, minRole: porta.minRole } : null;
}

const porFlag = (modulo: ModuloOpcional) => (MODULOS_OPCIONAIS_POR_FLAG as readonly ModuloOpcional[]).includes(modulo);

/** Módulo de tabela (ADR-0002) fora de `CATALOGO_DE_MODULOS` não se instala ainda
 * (`instalarModulo` o recusa): a linha mandaria a `/admin/modulos`, onde ele não está.
 * A linha volta sozinha quando o slug entra no catálogo. */
function moduloTemLinha(modulo: ModuloOpcional): boolean {
  return porFlag(modulo) || moduloDoCatalogo(modulo) !== undefined;
}

const MODULOS: RecursoOpcional[] = MODULOS_OPCIONAIS.filter(moduloTemLinha).map((modulo) => ({
  id: `modulo:${modulo}`,
  ...TEXTO_DO_MODULO[modulo],
  nivel: "instalacao" as const,
  padrao: "desligado" as const,
  quemDecide: "dono_do_servidor" as const,
  // Módulo por chave liga em /admin/sistema; módulo de tabela (ADR-0002) se instala em /admin/modulos.
  href: porFlag(modulo) ? "/admin/sistema" : "/admin/modulos",
  modulo,
  ler: (f: FontesDeEstado): EstadoDoRecurso =>
    f.modulos === null ? "nao_lido" : f.modulos.includes(modulo) ? "ligado" : "desligado",
}));

const DA_INSTALACAO: RecursoOpcional[] = [
  {
    id: "orcamento_de_ia",
    nome: "AI spend protection",
    oQueFaz: "Decides what happens when a company goes over the AI spend cap.",
    nivel: "instalacao",
    padrao: "ligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/sistema",
  },
  {
    id: "assinatura_no_webhook",
    nome: "Require signature on channel deliveries",
    oQueFaz: "Refuses to deliver a WhatsApp message that doesn't arrive signed.",
    nivel: "instalacao",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/sistema",
  },
  {
    id: "divulgacao_de_pagamento",
    nome: "Payment disclosure in support",
    oQueFaz: "Adds the disclosure text to the first message, or blocks sending without it.",
    nivel: "instalacao",
    padrao: "ligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/sistema",
  },
  {
    id: "promessa_semantica",
    nome: "Promise check before sending",
    oQueFaz: "Every AI message is checked so it doesn't promise what the company can't deliver.",
    nivel: "instalacao",
    padrao: "ligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/sistema",
  },
  {
    id: "cadastro",
    nome: "Who can create an account",
    oQueFaz: "Open sign-up, invite-only, or with approval.",
    nivel: "instalacao",
    padrao: "ligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/cadastro",
  },
  {
    id: "destinos_internos",
    nome: "Internal destinations",
    oQueFaz: "Allows internal network addresses, like an AI model running on the machine itself.",
    nivel: "instalacao",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/destinos-internos",
  },
];

const DO_SERVIDOR: RecursoOpcional[] = [
  {
    id: "email",
    nome: "Email",
    oQueFaz: "Without it, no team invitation, password recovery, or LGPD data delivery goes out.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/email",
    comoLigar: "Register the mail server or the external service on the Email screen.",
    ler: peloServidor("email"),
  },
  {
    id: "google_agenda",
    nome: "Google Calendar",
    oQueFaz: "Each person connects their own Google calendar in Calendar.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/google",
    comoLigar: "Register the Google app on the Google Calendar screen.",
    ler: peloServidor("google_agenda"),
  },
  {
    id: "meta",
    nome: "Meta Official API",
    oQueFaz: "Lets you connect numbers through WhatsApp's official API.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: "/admin/meta",
    comoLigar: "Register the Meta app on the Official API (Meta) screen.",
    ler: peloServidor("meta"),
  },
  {
    id: "graph_parceiro",
    nome: "Official WhatsApp via partner",
    oQueFaz: "A second official WhatsApp provider, in its own tab under Connections.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: null,
    comoLigar: "In the server's environment file, turn on the partner's channel (the partner's block in .env.example) and restart the app.",
    ler: peloServidor("graph_parceiro"),
  },
  {
    id: "voz_whatsapp",
    nome: "WhatsApp voice calling",
    oQueFaz: "Make and receive voice calls through the number. Then each company accepts the risk and turns it on.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: null,
    comoLigar: "In the environment file, WACALLS_API_BASE_URL and WACALLS_API_TOKEN, and voice in COMPOSE_PROFILES.",
    ler: peloServidor("voz_whatsapp"),
  },
  {
    // Entra aqui pelo review do #2441: a feature passa a ser visível ao dono
    // do servidor do mesmo jeito que a voz — `JITSI_SERVER_URL` no `.env`,
    // liga ou não, sem rebuild. A linha existe mesmo o teste não cobrando
    // recurso que vive só em env: quem chega nesta tela é justamente para
    // saber o que está ligado, e a videochamada não pode ser a uma que só
    // aparece quando alguém lembra do `.env`.
    id: "videochamada_jitsi",
    nome: "Video call (Jitsi Meet)",
    oQueFaz:
      "Open a video room in the conversation header: the contact joins through the link in the chat, without installing anything.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: null,
    comoLigar:
      "In the environment file, JITSI_SERVER_URL pointing to the room's origin (e.g.: https://meet.jit.si). Empty = the Video button doesn't appear.",
    ler: peloServidor("videochamada_jitsi"),
  },
  {
    id: "telefonia_sip",
    nome: "SIP telephony",
    oQueFaz: "Answer and make real phone calls, with a voice agent.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: null,
    comoLigar: "On the server, telephony in COMPOSE_PROFILES and the Asterisk files. This app can't see that.",
    ler: () => "nao_verificado",
  },
  {
    id: "nuvemshop",
    nome: "Nuvemshop",
    oQueFaz: "Connects the company's Nuvemshop store: orders and customers.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: null,
    comoLigar: "In the environment file, NUVEMSHOP_APP_ID, NUVEMSHOP_CLIENT_ID and NUVEMSHOP_CLIENT_SECRET.",
    ler: peloServidor("nuvemshop"),
  },
  {
    id: "google_ads",
    nome: "Google Ads",
    oQueFaz: "Lets companies report the sale back to the Google ad.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: null,
    comoLigar: "In the environment file, the three GOOGLE_ADS_* variables.",
    ler: peloServidor("google_ads"),
  },
  {
    id: "web_push",
    nome: "Notification with the tab closed",
    oQueFaz: "Alerts reach the computer's tray even with the system closed.",
    nivel: "servidor",
    padrao: "ligado",
    quemDecide: "dono_do_servidor",
    href: null,
    comoLigar: "Comes ready with the installation kit, but only works on an https address (on http://IP no browser delivers the notification with the system closed). If it shows as off, run on the server: bash hostgator-setup-kit/update.sh",
    ler: peloServidor("web_push"),
  },
  {
    id: "transcricao",
    nome: "Audio transcription by another service",
    oQueFaz: "Sends audio transcription to a compatible service you choose.",
    nivel: "servidor",
    padrao: "desligado",
    quemDecide: "dono_do_servidor",
    href: null,
    comoLigar: "In the environment file, TRANSCRIPTION_BASE_URL.",
    ler: peloServidor("transcricao"),
  },
];

const DA_EMPRESA: RecursoOpcional[] = [
  { id: "cadencias_da_empresa", nome: "Company email sequences", oQueFaz: "Optional sequences with manual enrollment and unsubscribe, using the installation's email.", nivel: "organizacao", padrao: "desligado", quemDecide: "admin", href: "/app/settings/cadencias", modulo: "cadencias", capacidade: "cadencias", ler: (f) => f.settings === null || f.modulos === null ? "nao_lido" : capacidadesLigadas(f.settings, f.modulos).includes("cadencias") ? "ligado" : "desligado" },
  {
    id: "conversa_fica_com_quem_atendeu",
    nome: "The conversation stays with whoever handled it",
    oQueFaz: "Whoever replies becomes the conversation's owner, and the AI stays quiet until someone hands it back.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/settings/atendimento",
    ler: peloSettings((s) => conversaFicaComQuemAtendeu(s)),
  },
  {
    id: "ia_volta_sozinha",
    nome: "The AI comes back on its own with no reply from the team",
    oQueFaz: "Hands the conversation back to the agent after a while with no reply from a person.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/settings/atendimento",
    ler: peloSettings((s) => typeof objeto(s.routing)?.handoff_return_after_minutes === "number"),
  },
  {
    id: "atendente_so_ve_os_seus",
    nome: "Agents only see their own",
    oQueFaz: "Restricts what each agent sees in conversations and in the pipeline.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/settings/atendimento",
    ler: peloSettings((s) => visibilidadeRestritaAoAtendente(s.visibility_mode)),
  },
  {
    id: "assinatura_do_emissor",
    nome: "Show who is speaking in the message",
    oQueFaz: "Puts the agent's or the AI's name in bold on the line above the message to the client.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/settings/atendimento",
    ler: peloSettings((s) => {
      const c = configAssinatura(s);
      return c.humanos || c.ia;
    }),
  },
  {
    id: "etapa_move_o_card",
    nome: "Where the card goes at each step",
    oQueFaz: "Tells the agent which pipeline stage to move the deal to when it qualifies or schedules.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/settings/tenant/pipelines",
    ler: varia,
  },
  {
    id: "etapa_avisa_na_central",
    nome: "Notify the team when the deal enters the stage",
    oQueFaz: "Opens a notice in the Center when a card enters that stage.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/settings/tenant/pipelines",
    ler: varia,
  },
  {
    id: "conversoes_meta",
    nome: "Report sales to Meta",
    oQueFaz: "Reports back to the Meta ad the sales it brought in.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/conversoes",
  },
  {
    id: "venda_pelo_canal",
    nome: "Send sales through the conversation channel",
    oQueFaz: "Without a direct connection to Meta, the sale goes out through the conversation channel's provider.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/conversoes",
    ler: peloSettings((s) => vendaPeloCanalLigada(s)),
  },
  {
    id: "conversoes_google",
    nome: "Report sales to Google Ads",
    oQueFaz: "Reports the sale back to Google Ads, with the phone number protected and only at the chosen stages.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/conversoes",
  },
  {
    id: "captura_de_origem",
    nome: "Source capture address",
    oQueFaz: "A link that records which campaign brought in whoever messages on WhatsApp.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/conversoes",
  },
  {
    id: "cliente_pela_agenda",
    nome: "Anyone with a scheduled appointment becomes a client",
    oQueFaz: "A contact with a scheduled appointment gets the client tag automatically.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/tenant/agenda",
    ler: peloSettings((s) => objeto(s.crm)?.cliente_pela_agenda === true),
  },
  {
    id: "cliente_pela_venda",
    nome: "Returning buyers come back through the customer pipeline",
    oQueFaz:
      "A contact with a won deal and none open enters the customer pipeline, not the acquisition one.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/atendimento",
    ler: peloSettings((s) => objeto(s.crm)?.cliente_pela_venda === true),
  },
  {
    id: "colegas_mexem_na_agenda",
    nome: "Agents can modify colleagues' calendars",
    oQueFaz: "Any agent can book and reschedule on another's calendar.",
    nivel: "organizacao",
    padrao: "ligado",
    quemDecide: "manager",
    href: "/app/settings/tenant/agenda",
    // Mesma régua do banco (`fn_colegas_podem_mexer_na_agenda`): só o `false` explícito desliga.
    ler: peloSettings((s) => s.colegas_podem_mexer_na_agenda !== false),
  },
  {
    id: "conta_de_email_da_empresa",
    nome: "Company email account",
    oQueFaz:
      "Automation emails go out through the company's Resend account, with its address. Invitations, password recovery and LGPD stay on system sending.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/marca",
  },
  {
    id: "aviso_no_whatsapp",
    nome: "Receive alerts on WhatsApp",
    oQueFaz: "Notices from the Center arrive on a team WhatsApp number.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/ai/cases/avisos",
  },
  {
    id: "acesso_da_ia_por_numero",
    nome: "AI access by number",
    oQueFaz: "On each number, the AI answers everyone, only test numbers, nobody, or only whoever came from a source.",
    nivel: "organizacao",
    padrao: "varia",
    quemDecide: "admin",
    href: "/app/connections",
    ler: varia,
  },
  {
    id: "protecao_de_envio",
    nome: "Send protection by number",
    oQueFaz: "Reply and outbound windows, pace, daily cap, Sunday sending and warm-up for each number.",
    nivel: "organizacao",
    padrao: "varia",
    quemDecide: "admin",
    href: "/app/connections",
    ler: varia,
  },
  {
    id: "grupos_na_inbox",
    nome: "Groups in the inbox",
    oQueFaz: "On each number, choose which WhatsApp groups appear in the conversations.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/connections",
    ler: varia,
  },
  {
    id: "mfa_obrigatorio",
    nome: "Mandatory two-step verification",
    oQueFaz: "Requires two-step verification from whoever administers the company.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/security",
    ler: peloSettings((s) => objeto(s.security)?.mfa_required === true),
  },
  {
    id: "voz_da_empresa",
    nome: "Company voice calling",
    oQueFaz: "The company accepts the risk and turns on voice calling over WhatsApp, if the server offers it.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/security",
  },
  {
    id: "tronco_sip",
    nome: "SIP trunk",
    oQueFaz: "The company's telephony provider credentials, if the server has telephony.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/voip-trunk",
  },
  {
    id: "jev",
    nome: "Quick decisions by another provider",
    oQueFaz: "A second intelligence decides the quick parts of the conversation.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/ai/providers",
    ler: peloSettings((s) => lerConfigDoJev(s).ligado),
  },
  {
    id: "base_com_google",
    nome: "Knowledge base with Google",
    oQueFaz: "Prepares the knowledge base with the Google key instead of OpenAI. Switching rebuilds the knowledge base.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/ai/knowledge/sources",
    // Sem escolha gravada, a família vem da chave cadastrada — e esta lista não lê chave.
    ler: (f) => {
      if (f.settings === null) return "nao_lido";
      const familia = objeto(f.settings.base_de_conhecimento)?.familia;
      return familia === "google" ? "ligado" : familia === "openai" ? "desligado" : "nao_verificado";
    },
  },
  {
    id: "mapas",
    nome: "Approximate address of the pin",
    oQueFaz: "With a Google key, the client's location pin arrives with an approximate street and city.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    // A chave mora em `map_provider_credentials`, e esta lista não lê chave: o estado fica na tela.
    href: "/app/ai/providers",
  },
  {
    id: "teto_de_gasto",
    nome: "AI spend cap",
    oQueFaz: "Monthly cap, warning, and whether the AI stops when it's reached.",
    nivel: "organizacao",
    padrao: "varia",
    quemDecide: "manager",
    href: "/app/ai/usage",
  },
  {
    id: "interface",
    nome: "Which menus appear",
    oQueFaz: "Full interface, simplified, or only the chosen entry points.",
    nivel: "organizacao",
    padrao: "varia",
    quemDecide: "admin",
    href: "/app/settings/tenant",
  },
  {
    id: "extensoes",
    nome: "Extensions",
    oQueFaz: "Packages from outside the core, installed and activated per company.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/extensions",
  },
  {
    /**
     * O par da empresa para a telefonia (#1290), no molde de
     * `propostas_da_empresa`: `telefonia_sip` é o profile do servidor, que o app
     * não lê; ESTA linha é o que a empresa fez — salvou o tronco em
     * `/app/settings/voip-trunk`. É o mesmo sinal que o menu lê para mostrar (ou
     * esconder) Chamadas: uma régua, dois lugares.
     */
    id: "telefonia_da_empresa",
    nome: "Company telephony",
    oQueFaz:
      "With the server prepared for telephony, the company saves the carrier's SIP trunk and starts seeing calls in Calls.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/voip-trunk",
    capacidade: "telefonia",
    ler: (f) => (f.telefonia === null ? "nao_lido" : f.telefonia ? "ligado" : "desligado"),
  },
  {
    id: "apresentacao_do_catalogo",
    nome: "AI catalog presentation",
    oQueFaz:
      "Each product can have a presentation in text or audio, with photos and price, which the AI agent sends in sequence when the customer asks.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/tenant",
    capacidade: "apresentacao_do_catalogo",
    ler: peloSettings((s) => capacidadesLigadas(s, []).includes("apresentacao_do_catalogo")),
  },
  {
    id: "capacidade_do_produto",
    nome: "Product capacity",
    oQueFaz:
      "An extra catalog field for 128GB, 1TB or 500ml. The AI agent starts finding the product by it, even when the name does not repeat the capacity.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "admin",
    href: "/app/settings/tenant",
    capacidade: "capacidade_do_produto",
    ler: peloSettings((s) => capacidadesLigadas(s, []).includes("capacidade_do_produto")),
  },
  {
    id: "propostas_da_empresa",
    nome: "Company's commercial proposal",
    oQueFaz: "With the server's module turned on, the company turns proposals on for itself.",
    nivel: "organizacao",
    padrao: "desligado",
    quemDecide: "manager",
    href: "/app/settings/tenant/proposals",
    modulo: "propostas",
    capacidade: "propostas",
    ler: (f) =>
      f.settings === null || f.modulos === null
        ? "nao_lido"
        : capacidadesLigadas(f.settings, f.modulos).includes("propostas")
          ? "ligado"
          : "desligado",
  },
];

const DE_CADA_AGENTE: RecursoOpcional[] = [
  {
    id: "passagem_por_assunto_juridico",
    nome: "Handoff on legal matters",
    oQueFaz:
      "Per agent and set by the admin: pass the conversation to a person when the customer brings up a legal matter (Procon, lawyer, lawsuit). Turned off, a legal matter becomes this agent's normal work and is not by itself a reason to pass — anyone who asks for a person is still passed on. It is ANOTHER switch: the \"call a person\" one under \"Each agent's settings\" turns the whole tool off; this one only drops the legal-matter pass.",
    nivel: "agente",
    padrao: "ligado",
    quemDecide: "admin",
    href: "/app/ai/agents",
    ler: varia,
  },
  {
    id: "ajustes_do_agente",
    nome: "Each agent's settings",
    oQueFaz:
      "Turning on and off, #on/#off from the phone, short messages, calling a person in, trigger filters, tools and voice.",
    nivel: "agente",
    padrao: "varia",
    quemDecide: "manager",
    href: "/app/ai/agents",
    ler: varia,
  },
  {
    id: "roteiro_nao_recomeca",
    nome: "Script that doesn't restart",
    oQueFaz: "In each script, whoever already answered isn't asked again.",
    nivel: "agente",
    padrao: "varia",
    quemDecide: "manager",
    href: "/app/ai/atendimento",
    modulo: "fluxos_atendimento",
    ler: varia,
  },
];

export const RECURSOS_OPCIONAIS: readonly RecursoOpcional[] = [
  ...MODULOS,
  ...DA_INSTALACAO,
  ...DO_SERVIDOR,
  ...DA_EMPRESA,
  ...DE_CADA_AGENTE,
];

/**
 * Os módulos que a EMPRESA vê em Configurações › Recursos opcionais: todos os da
 * instalação, menos os que são decisão só de quem administra o servidor
 * (`MODULOS_SO_DA_INSTALACAO`) e os que ninguém consegue ligar ainda
 * (`MODULOS_AINDA_NAO_LIGAVEIS`): "desligado por quem administra o servidor"
 * faria a empresa pedir um interruptor que o servidor não oferece.
 */
export const MODULOS_DA_EMPRESA: readonly RecursoOpcional[] = RECURSOS_OPCIONAIS.filter(
  (r) =>
    r.nivel === "instalacao" &&
    !!r.modulo &&
    !MODULOS_SO_DA_INSTALACAO.includes(r.modulo) &&
    !MODULOS_AINDA_NAO_LIGAVEIS.includes(r.modulo),
);

/**
 * O estado de um recurso. NUNCA lança: leitura que explode vira `nao_lido`,
 * nunca "desligado" (falha aberta na informação). Recurso que exige um módulo
 * desligado no servidor fica desligado, seja qual for a chave da empresa.
 */
export function estadoDoRecurso(recurso: RecursoOpcional, fontes: FontesDeEstado): EstadoDoRecurso {
  try {
    if (recurso.modulo && recurso.nivel !== "instalacao") {
      if (fontes.modulos === null) return "nao_lido";
      if (!fontes.modulos.includes(recurso.modulo)) return "desligado";
    }
    return recurso.ler ? recurso.ler(fontes) : "nao_verificado";
  } catch {
    return "nao_lido";
  }
}

/** O rótulo de cada estado, na voz da tela. Chave do dicionário. */
export const ROTULO_DO_ESTADO: Record<EstadoDoRecurso, string> = {
  ligado: "On",
  desligado: "Off",
  varia: "Varies by item",
  nao_verificado: "See it on its own screen",
  nao_lido: "I couldn't read it right now",
};

export const ROTULO_DE_QUEM_DECIDE: Record<QuemDecide, string> = {
  dono_do_servidor: "Whoever administers the server",
  admin: "Company administrator",
  manager: "Manager or administrator",
};

export const ROTULO_DO_PADRAO: Record<RecursoOpcional["padrao"], string> = {
  ligado: "Default: on",
  desligado: "Default: off",
  varia: "Default: varies",
};
