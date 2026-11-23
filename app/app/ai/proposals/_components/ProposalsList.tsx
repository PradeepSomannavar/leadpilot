"use client";

import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";

import type { Locale } from "date-fns";
import { useState } from "react";
import { formatDistanceToNowStrict } from "date-fns";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  useProposals,
  useDecidirProposta,
  type DecisaoPassada,
  type PropostaPendente,
} from "@/hooks/leads/useProposals";
import { Check, X } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

function dateTime(iso: string, locale: Locale): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return formatDistanceToNowStrict(d, { addSuffix: true, locale: locale });
}

export function ProposalsList({ canDecide }: { canDecide: boolean }) {
  const t = useT();
  const [tab, setTab] = useState<"pending" | "history">("pending");
  const { data, isLoading } = useProposals();
  const decide = useDecidirProposta();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4">
      <Tabs value={tab} onValueChange={(v) => setTab(v as "pending" | "history")}>
        <TabsList>
          <TabsTrigger value="pending">
            {t("Awaiting decision")}{data ? ` (${data.pending.length})` : ""}
          </TabsTrigger>
          <TabsTrigger value="history">{t("Already decided")}</TabsTrigger>
        </TabsList>
      </Tabs>

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : tab === "pending" ? (
        <PendingItems
          itens={data?.pending ?? []}
          canDecide={canDecide}
          pending={decide.isPending}
          onDecidir={(leadId, decision, seq) => decide.mutate({ leadId, decision, seq })}
        />
      ) : (
        <History itens={data?.history ?? []} />
      )}
    </div>
  );
}

function PendingItems({
  itens: items,
  canDecide,
  pending,
  onDecidir: onDecide,
}: {
  itens: PropostaPendente[];
  canDecide: boolean;
  pending: boolean;
  onDecidir: (leadId: string, decision: "approve" | "dismiss", seq: number) => void;
}) {
  const dateLocale = useLocaleDeData();
  const t = useT();
  if (items.length === 0) {
    return (
      <EmptyState
        titulo={t("No proposals waiting for you")}
        detalhe={t(
          "When the assistant suggests a next step, it appears here — and disappears as soon as you decide.",
        )}
      />
    );
  }

  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {items.map((p) => (
        <li key={`${p.lead_id}-${p.seq}`} className="flex flex-col gap-3 p-4">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-sm font-medium">{p.lead_title}</span>
            {p.contact_name && (
              <span className="text-xs text-muted-foreground">· {p.contact_name}</span>
            )}
            {p.stage_name && (
              <Badge variant="secondary" className="text-[11px]">
                {p.stage_name}
              </Badge>
            )}
            {/* How long it has been waiting determines the ORDER in which people
                review it, so show it on the title line, not hidden below. */}
            <span className="text-xs text-muted-foreground">
              {t("proposal")} {dateTime(p.proposed_at, dateLocale)}
            </span>
          </div>

          <p className="text-sm text-foreground/90">{p.next_action}</p>

          <div className="flex gap-2">
            <Button
              size="sm"
              disabled={!canDecide || pending}
              onClick={() => onDecide(p.lead_id, "approve", p.seq)}
              aria-label={`${t("Approve")}: ${p.next_action}`}
            >
              <Check size={14} aria-hidden />
              {t("Approve")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!canDecide || pending}
              onClick={() => onDecide(p.lead_id, "dismiss", p.seq)}
              aria-label={`${t("Ignore")}: ${p.next_action}`}
            >
              <X size={14} aria-hidden />
              {t("Ignore")}
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function History({ itens: items }: { itens: DecisaoPassada[] }) {
  const dateLocale = useLocaleDeData();
  const t = useT();
  if (items.length === 0) {
    return (
      <EmptyState
        titulo={t("No decision logged yet")}
        detalhe={t(
          "Approve and Ignore both leave a record. Once you make either decision, it appears here.",
        )}
      />
    );
  }

  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {items.map((d) => (
        <li key={d.activity_id} className="flex flex-col gap-1.5 p-4">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
            {/* IGNORING IS NOT "NOTHING HAPPENED": give it the same visual weight as
                approval, because wave 4 exists to make a rejection an explicit,
                recorded decision rather than an omission. */}
            <Badge variant={d.decision === "approve" ? "success" : "secondary"}>
              {d.decision === "approve" ? t("Approved") : t("Ignored")}
            </Badge>
            <span className="text-sm font-medium">{d.lead_title}</span>
            <span className="text-xs text-muted-foreground">
              {t("per")} {d.decided_by ?? "—"} · {dateTime(d.decided_at, dateLocale)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{d.next_action}</p>
        </li>
      ))}
    </ul>
  );
}

function EmptyState({ titulo: title, detalhe: detail }: { titulo: string; detalhe: string }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-2 py-16 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-md text-xs text-muted-foreground">{detail}</p>
    </div>
  );
}
