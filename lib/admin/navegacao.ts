/**
 * Navegação do ADMINISTRADOR DA INSTALAÇÃO — fonte única.
 *
 * Esta lista morava dentro de `components/admin/AdminSidebar.tsx`. Saiu de lá
 * porque ganhou um segundo consumidor: a busca (⌘K) do painel. Duas listas
 * copiadas divergem no primeiro item novo que alguém esquece de duplicar, e a
 * busca passaria a levar a telas que o menu não mostra (ou o contrário).
 *
 * Ela NÃO entra em `lib/navigation/registry.ts` e isto é deliberado: aquele
 * registro descreve a navegação do TENANT (`app/app/**`) e o teste de
 * completude que o vigia varre só aquela raiz. O administrador de plataforma
 * tem navegação própria — e é esta.
 *
 * Quem vigia a completude daqui é `tests/unit/admin-navegacao-completude.test.ts`:
 * tela de primeiro nível em `app/admin/(protected)/` sem porta nesta lista
 * reprova. Ele lê ESTE arquivo, então mover uma entrada de volta para o
 * componente não é uma opção: o guard apontaria para o vazio.
 */
import type { Icon as PhosphorIcon } from "@phosphor-icons/react";

import {
  Buildings,
  CalendarBlank,
  ChartBar,
  ChatsCircle,
  ClipboardText,
  EnvelopeSimple,
  Gauge,
  Gear,
  Key,
  Lock,
  Palette,
  Plugs,
  PuzzlePiece,
  Receipt,
  Scales,
  ShieldCheck,
  Stack,
  Users,
  Warning,
  WebhooksLogo,
} from "@/lib/ui/icons";
import type { ModuloOpcional } from "@/lib/instalacao/modulos";

export type AdminGrupoId = "operacao" | "clientes" | "canais" | "plataforma";

export interface AdminGrupo {
  id: AdminGrupoId;
  /** Texto em português: é a CHAVE do dicionário (ver `lib/i18n/dicionario.ts`). */
  label: string;
}

/**
 * Os grupos existem para a busca conseguir mostrar o catálogo inteiro sem
 * digitar nada — 20 telas numa lista corrida é a mesma rolagem que a sidebar.
 *
 * A ordem aqui é a ordem na tela, e a paleta ordena por ela.
 */
export const ADMIN_GROUPS: readonly AdminGrupo[] = [
  { id: "operacao", label: "Operations" },
  { id: "clientes", label: "Clients" },
  { id: "canais", label: "Channels" },
  { id: "plataforma", label: "Platform" },
];

export interface AdminDestination {
  href: string;
  label: string;
  /**
   * Uma linha dizendo o que a tela resolve. Não é enfeite: é o que faz a busca
   * achar por INTENÇÃO e não só por nome ("smtp" → E-mail, "chave" →
   * Credenciais, "whatsapp" → API Oficial (Meta)). Sem ela, quem não sabe o
   * nome da tela continua sem achar.
   */
  description: string;
  /** Termos de busca legados, sem aparecer no menu. */
  termosDeBusca?: readonly string[];
  group: AdminGrupoId;
  icon: PhosphorIcon;
  /** Só aparece com este módulo da instalação ligado (spec da cobrança §9). */
  modulo?: ModuloOpcional;
}

export const ADMIN_DESTINATIONS: readonly AdminDestination[] = [
  // ── Operação ──────────────────────────────────────────────────────────────
  {
    href: "/admin/dashboard",
    label: "Dashboard",
    description: "Installation overview: today's numbers and service health",
    group: "operacao",
    icon: Gauge,
  },
  {
    href: "/admin/inbox",
    label: "Inbox",
    description: "Conversations from all companies in the installation in one inbox",
    group: "operacao",
    icon: ChatsCircle,
  },
  {
    href: "/admin/incidents",
    label: "Incidents",
    description: "Platform incidents and what was done about each one",
    group: "operacao",
    icon: Warning,
  },
  {
    href: "/admin/audit",
    label: "Audit",
    description: "Audit trail: who did what and when",
    group: "operacao",
    icon: ClipboardText,
  },
  {
    href: "/admin/lgpd",
    label: "LGPD",
    description: "Data subject requests: export, anonymize and deadlines",
    group: "operacao",
    icon: Scales,
  },

  // ── Clientes ──────────────────────────────────────────────────────────────
  {
    href: "/admin/tenants",
    label: "Tenants",
    description: "Installation companies: create, list and open each one",
    group: "clientes",
    icon: Buildings,
  },
  {
    href: "/admin/users",
    label: "Users",
    description: "Installation users and each one's roles",
    group: "clientes",
    icon: Users,
  },
  {
    href: "/admin/platform-admins",
    label: "Platform Admins",
    description: "Who has platform powers in this installation",
    group: "clientes",
    icon: ShieldCheck,
  },
  {
    href: "/admin/usage",
    label: "Usage",
    description: "AI and message usage per company",
    group: "clientes",
    icon: ChartBar,
  },

  // ── Canais e integrações da instalação ────────────────────────────────────
  {
    href: "/admin/google",
    label: "Google Calendar",
    description: "Google OAuth app: client and secret for the calendar",
    group: "canais",
    icon: CalendarBlank,
  },
  {
    href: "/admin/meta",
    label: "Official API (Meta)",
    description: "Meta app: secret key and webhook token for the official WhatsApp",
    group: "canais",
    icon: WebhooksLogo,
  },
  {
    href: "/admin/email",
    label: "Email",
    description: "SMTP server: host, port, sender and password",
    group: "canais",
    icon: EnvelopeSimple,
  },
  {
    href: "/admin/destinos-internos",
    label: "Internal destinations",
    description: "Internal network addresses allowed for the installation",
    group: "canais",
    icon: Plugs,
  },

  // ── Plataforma (configuração da instalação) ───────────────────────────────
  {
    href: "/admin/marca",
    label: "Branding",
    description: "Installation name, logo and colors",
    group: "plataforma",
    icon: Palette,
  },
  {
    href: "/admin/cadastro",
    label: "Sign-up",
    description: "Who can create an account in this installation",
    group: "plataforma",
    icon: Key,
  },
  {
    href: "/admin/configuracao",
    label: "Credentials",
    description: "Stored keys and secrets of the installation",
    termosDeBusca: ["credenciais", "chave", "segredo"],
    group: "plataforma",
    icon: Lock,
  },
  {
    href: "/admin/sistema",
    label: "Optional features",
    description: "Turn installation modules and behaviors on and off",
    group: "plataforma",
    icon: Gear,
  },
  {
    href: "/admin/extensoes",
    label: "Extensions",
    description: "Server extension catalog",
    group: "plataforma",
    icon: PuzzlePiece,
  },
  {
    href: "/admin/modulos",
    label: "Modules",
    description: "Install and turn on optional modules (fees, billing…)",
    termosDeBusca: ["módulos"],
    group: "plataforma",
    icon: Stack,
  },
  // A tela só existe com a chave `cobranca` ligada — desligada,
  // `/admin/cobranca` responde 404 e o menu do dono segue sem ela.
  {
    href: "/admin/cobranca",
    label: "Billing",
    description: "Reseller plans and billing",
    termosDeBusca: ["cobrança"],
    group: "plataforma",
    icon: Receipt,
    modulo: "cobranca",
  },
];

/**
 * O que o menu e a busca mostram: mesma lista, mesmo filtro de módulo.
 *
 * Padrão `[]` = nenhum módulo ligado, igual ao que a sidebar fazia como
 * `modulosLigados = []` — um chamador que esqueça a prop esconde as entradas
 * condicionais em vez de mostrá-las por engano.
 */
export function destinosDoAdmin(
  modulosLigados: readonly ModuloOpcional[] = [],
): AdminDestination[] {
  return ADMIN_DESTINATIONS.filter(
    (destino) => !destino.modulo || modulosLigados.includes(destino.modulo),
  );
}
