import type { Icon as PhosphorIcon } from "@phosphor-icons/react";

import { type Role } from "@/lib/auth/types";
import {
  Bell,
  BookOpen,
  Brain,
  Buildings,
  CalendarBlank,
  ChartBar,
  ChartLineUp,
  ClipboardText,
  ClockCountdown,
  ClockCounterClockwise,
  DeviceMobile,
  FileText,
  Flag,
  FlowArrow,
  Funnel,
  Gauge,
  Inbox,
  Kanban,
  Key,
  Lightbulb,
  ListChecks,
  Lock,
  Megaphone,
  Palette,
  PaperPlaneTilt,
  Phone,
  Plugs,
  PlugsConnected,
  PuzzlePiece,
  Receipt,
  Robot,
  ScalesSimple,
  ShieldCheck,
  Signpost,
  Storefront,
  Tag,
  UserCircle,
  Users,
  UsersThree,
  WebhooksLogo,
} from "@/lib/ui/icons";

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
const ICONS = {
  Bell,
  BookOpen,
  Brain,
  Buildings,
  CalendarBlank,
  ChartBar,
  ChartLineUp,
  ClipboardText,
  ClockCountdown,
  ClockCounterClockwise,
  DeviceMobile,
  FileText,
  Flag,
  FlowArrow,
  Funnel,
  Gauge,
  Inbox,
  Kanban,
  Key,
  Lightbulb,
  ListChecks,
  Lock,
  Megaphone,
  Palette,
  PaperPlaneTilt,
  Phone,
  Plugs,
  PlugsConnected,
  PuzzlePiece,
  Receipt,
  Robot,
  ScalesSimple,
  ShieldCheck,
  Signpost,
  Storefront,
  Tag,
  UserCircle,
  Users,
  UsersThree,
  WebhooksLogo,
};
export interface NavDestination extends Omit<NavMetadata, "icon"> {
  icon: PhosphorIcon;
}
export const NAV_DESTINATIONS: NavDestination[] = NAV_CATALOG.map((d) => ({
  ...d,
  icon: ICONS[d.icon],
}));
/** Único ponto de decisão de permissão da navegação. */
export { canSee } from "./interface";

/** Projeção do sidebar: só o uso diário, agrupado, sem grupo vazio. */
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
