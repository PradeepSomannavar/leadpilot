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
import type { OptionalModule } from "@/lib/installation/modules";

export type AdminGrupoId = "operacao" | "clientes" | "canais" | "plataforma";

export interface AdminGrupo {
  id: AdminGrupoId;
  label: string;
}

export const ADMIN_GROUPS: readonly AdminGrupo[] = [
  { id: "operacao", label: "Operations" },
  { id: "clientes", label: "Clients" },
  { id: "canais", label: "Channels" },
  { id: "plataforma", label: "Platform" },
];

export interface AdminDestination {
  href: string;
  label: string;
  description: string;
  termosDeBusca?: readonly string[];
  group: AdminGrupoId;
  icon: PhosphorIcon;
  modulo?: OptionalModule;
}

export const ADMIN_DESTINATIONS: readonly AdminDestination[] = [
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
    href: "/admin/internal-destinations",
    label: "Internal destinations",
    description: "Internal network addresses allowed for the installation",
    group: "canais",
    icon: Plugs,
  },

  {
    href: "/admin/branding",
    label: "Branding",
    description: "Installation name, logo and colors",
    group: "plataforma",
    icon: Palette,
  },
  {
    href: "/admin/registration",
    label: "Sign-up",
    description: "Who can create an account in this installation",
    group: "plataforma",
    icon: Key,
  },
  {
    href: "/admin/configuration",
    label: "Credentials",
    description: "Stored keys and secrets of the installation",
    termosDeBusca: ["credenciais", "chave", "segredo"],
    group: "plataforma",
    icon: Lock,
  },
  {
    href: "/admin/system",
    label: "Optional features",
    description: "Turn installation modules and behaviors on and off",
    group: "plataforma",
    icon: Gear,
  },
  {
    href: "/admin/extensions",
    label: "Extensions",
    description: "Server extension catalog",
    group: "plataforma",
    icon: PuzzlePiece,
  },
  {
    href: "/admin/modules",
    label: "Modules",
    description: "Install and turn on optional modules (fees, billing…)",
    termosDeBusca: ["módulos"],
    group: "plataforma",
    icon: Stack,
  },
  {
    href: "/admin/billing",
    label: "Billing",
    description: "Reseller plans and billing",
    termosDeBusca: ["cobrança"],
    group: "plataforma",
    icon: Receipt,
    modulo: "cobranca",
  },
];

export function destinosDoAdmin(
  enabledModules: readonly OptionalModule[] = [],
): AdminDestination[] {
  return ADMIN_DESTINATIONS.filter(
    (destination) => !destination.modulo || enabledModules.includes(destination.modulo),
  );
}
