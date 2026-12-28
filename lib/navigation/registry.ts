import { createElement, type ComponentType } from "react";
import {
  Activity,
  Bell,
  BookOpen,
  Bot,
  Brain,
  Building2,
  Calendar,
  ChartBar,
  CircleUserRound,
  ClipboardList,
  Clock,
  Filter,
  Flag,
  FileText,
  Gauge,
  GitBranch,
  History,
  Inbox,
  Kanban,
  KeyRound,
  Lightbulb,
  ListChecks,
  Lock,
  Megaphone,
  Palette,
  Phone,
  Plug,
  PlugZap,
  Puzzle,
  Receipt,
  Scale,
  Send,
  ShieldCheck,
  Signpost,
  Smartphone,
  Store,
  Tag,
  TrendingUp,
  Users,
  UsersRound,
  Webhook,
  type LucideIcon,
} from "lucide-react";

import { type Role } from "@/lib/auth/types";

import {
  NAV_CATALOG,
  NAV_GROUPS,
  type NavMetadata,
  type NavGroup,
  type NavGroupId,
  movesToSidebar,
} from "./catalog";
import type { OptionalModule } from "@/lib/installation/modules";
import type { OrganizationCapability } from "@/lib/organization/capabilities";

import { interfaceDestinations, type InterfaceSettings } from "./interface";
export { NAV_GROUPS, FOOTER_GROUP } from "./catalog";
export type { NavGroup, NavGroupId } from "./catalog";

export type NavIconProps = {
  size?: number | string;
  className?: string;
  weight?: string;
  "aria-hidden"?: boolean;
};

export type NavIcon = ComponentType<NavIconProps>;

function wrapLucide(Icon: LucideIcon): NavIcon {
  const Wrapped: NavIcon = ({ size = 16, className, "aria-hidden": ariaHidden }) =>
    createElement(Icon, {
      size: typeof size === "string" ? Number(size) || 16 : size,
      strokeWidth: 1.7,
      className,
      "aria-hidden": ariaHidden,
    });
  Wrapped.displayName = Icon.displayName ?? "NavIcon";
  return Wrapped;
}

const ICONS = {
  Bell: wrapLucide(Bell),
  BookOpen: wrapLucide(BookOpen),
  Brain: wrapLucide(Brain),
  Buildings: wrapLucide(Building2),
  CalendarBlank: wrapLucide(Calendar),
  ChartBar: wrapLucide(ChartBar),
  ChartLineUp: wrapLucide(TrendingUp),
  ClipboardText: wrapLucide(ClipboardList),
  ClockCountdown: wrapLucide(Clock),
  ClockCounterClockwise: wrapLucide(History),
  DeviceMobile: wrapLucide(Smartphone),
  FileText: wrapLucide(FileText),
  Flag: wrapLucide(Flag),
  FlowArrow: wrapLucide(GitBranch),
  Funnel: wrapLucide(Filter),
  Gauge: wrapLucide(Gauge),
  Inbox: wrapLucide(Inbox),
  Kanban: wrapLucide(Kanban),
  Key: wrapLucide(KeyRound),
  Lightbulb: wrapLucide(Lightbulb),
  ListChecks: wrapLucide(ListChecks),
  Lock: wrapLucide(Lock),
  Megaphone: wrapLucide(Megaphone),
  Palette: wrapLucide(Palette),
  PaperPlaneTilt: wrapLucide(Send),
  Phone: wrapLucide(Phone),
  Plugs: wrapLucide(Plug),
  PlugsConnected: wrapLucide(PlugZap),
  PuzzlePiece: wrapLucide(Puzzle),
  Receipt: wrapLucide(Receipt),
  Robot: wrapLucide(Bot),
  ScalesSimple: wrapLucide(Scale),
  ShieldCheck: wrapLucide(ShieldCheck),
  Signpost: wrapLucide(Signpost),
  Storefront: wrapLucide(Store),
  Tag: wrapLucide(Tag),
  UserCircle: wrapLucide(CircleUserRound),
  Users: wrapLucide(Users),
  UsersThree: wrapLucide(UsersRound),
  WebhooksLogo: wrapLucide(Webhook),
  Activity: wrapLucide(Activity),
};

export interface NavDestination extends Omit<NavMetadata, "icon"> {
  icon: NavIcon;
}

export const NAV_DESTINATIONS: NavDestination[] = NAV_CATALOG.map((d) => ({
  ...d,
  icon: ICONS[d.icon],
}));
export { canSee } from "./interface";

export function sidebarGroups(
  isPlatformAdmin: boolean,
  role: Role | null,
  settings?: InterfaceSettings,
  modules?: readonly OptionalModule[],
  capabilities?: readonly OrganizationCapability[],
): Array<{ group: NavGroup; items: NavDestination[] }> {
  const visible = new Set<string>(
    interfaceDestinations(settings, isPlatformAdmin, role, modules, capabilities).map((d) => d.href),
  );
  return NAV_GROUPS.map((group) => ({
    group,
    items: NAV_DESTINATIONS.filter(
      (d) =>
        d.group === group.id &&
        movesToSidebar(d, !!settings?.destinations) &&
        visible.has(d.href),
    ),
  })).filter(
    (g) =>
      g.items.length > 0 ||
      (g.group.hub && NAV_DESTINATIONS.some((d) => d.group === g.group.id && visible.has(d.href))),
  );
}

export function hubSections(
  group: NavGroupId,
  isPlatformAdmin: boolean,
  role: Role | null,
  settings?: InterfaceSettings,
  modules?: readonly OptionalModule[],
  capabilities?: readonly OrganizationCapability[],
): Array<{ section: string; items: NavDestination[] }> {
  const bySection = new Map<string, NavDestination[]>();
  const visible = new Set<string>(
    interfaceDestinations(settings, isPlatformAdmin, role, modules, capabilities).map((d) => d.href),
  );
  for (const d of NAV_DESTINATIONS) {
    if (d.group !== group || !visible.has(d.href)) continue;
    const sectionLocal = d.section ?? "";
    const current = bySection.get(sectionLocal);
    if (current) current.push(d);
    else bySection.set(sectionLocal, [d]);
  }
  return [...bySection.entries()].map(([section, items]) => ({ section, items }));
}

export function searchable(
  isPlatformAdmin: boolean,
  role: Role | null,
  settings?: InterfaceSettings,
  modules?: readonly OptionalModule[],
  capabilities?: readonly OrganizationCapability[],
): NavDestination[] {
  const visible = new Set<string>(
    interfaceDestinations(settings, isPlatformAdmin, role, modules, capabilities).map((d) => d.href),
  );
  return NAV_DESTINATIONS.filter((d) => visible.has(d.href));
}
