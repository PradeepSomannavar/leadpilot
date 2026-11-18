"use client";

import {
  ChatCircle,
  Kanban,
  UsersThree,
  ListMagnifyingGlass,
  Funnel,
  ArrowsLeftRight,
  Key,
  ClockCounterClockwise,
  GitBranch,
  Users,
} from "@phosphor-icons/react";
import { useT } from "@/hooks/i18n/useT";
// Do barril, e não do `@phosphor-icons/react` que as linhas acima usam: a regra
// (ADR-05) é o barril, e 116 arquivos a seguem. O import de cima é dívida
// anterior a esta feature — replicá-la para ficar "consistente com o arquivo"
// espalharia o problema em vez de parar de crescê-lo.
import { CalendarBlank } from "@/lib/ui/icons";
import { EmptyState, type EmptyStateAction } from "./EmptyState";

interface VariantProps {
  primary?: EmptyStateAction;
  secondary?: EmptyStateAction;
}

export function EmptyInbox({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={ChatCircle}
      headline={t("No conversations here yet")}
      subcopy={t("When messages arrive, they'll show up here in real time.")}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyKanban({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={Kanban}
      headline={t("Empty board")}
      subcopy={t(
        "There are no clients here yet. As soon as the first conversation starts, the card will appear in this column.",
      )}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyContacts({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={UsersThree}
      headline={t("No contacts yet")}
      subcopy={t("Contacts come in automatically via WhatsApp or Nuvemshop.")}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyAudit({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={ListMagnifyingGlass}
      headline={t("No events in this period")}
      subcopy={t("Adjust the date filter or search to see events.")}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyPipeline({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={GitBranch}
      headline={t("No pipeline yet")}
      subcopy={t(
        "A pipeline is the path the client follows until closing. Create your first one to get a board.",
      )}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyTeam({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={Users}
      headline={t("No team members")}
      subcopy={t("Invite colleagues to work together.")}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyApiTokens({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={Key}
      headline={t("No tokens created")}
      subcopy={t("Tokens enable server-to-server integrations.")}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyTimeline({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={ClockCounterClockwise}
      headline={t("No activities logged")}
      subcopy={t("The timeline shows messages, stage changes, and notes.")}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyMergeQueue({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={ArrowsLeftRight}
      headline={t("No merge candidates")}
      subcopy={t("Duplicate contacts will appear here for review.")}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyFilterResults({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={Funnel}
      headline={t("No results")}
      subcopy={t("Try adjusting the filters or search.")}
      primary={primary}
      secondary={secondary}
    />
  );
}

export function EmptyAgenda({ primary, secondary }: VariantProps = {}) {
  const t = useT();
  return (
    <EmptyState
      icon={CalendarBlank}
      headline={t("Your calendar is free this week")}
      // O vazio diz de onde VEM o próximo agendamento, em vez de constatar a
      // ausência. "Nenhum agendamento encontrado" é verdadeiro e inútil: quem
      // acabou de instalar não sabe o que fazer com essa frase.
      subcopy={t(
        "Appointments appear here when someone books through the screen, when the agent books for you, or when they come from your connected Google Calendar.",
      )}
      primary={primary}
      secondary={secondary}
    />
  );
}
