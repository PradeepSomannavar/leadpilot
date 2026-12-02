"use client";

import { useT } from "@/hooks/i18n/useT";
import type { ResumoDasTarefas } from "@/lib/tarefas/tipos";
import { ListChecks, Warning } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

export function TarefasNoCard({ tarefas: tasks }: { tarefas?: ResumoDasTarefas }) {
  const t = useT();
  if (!tasks || tasks.abertas === 0) return null;

  const description =
    `${tasks.abertas} ${tasks.abertas === 1 ? t("open task") : t("open tasks")}` +
    (tasks.atrasadas > 0
      ? ` · ${tasks.atrasadas} ${tasks.atrasadas === 1 ? t("overdue") : t("overdue")}`
      : "");

  return (
    <span
      role="img"
      aria-label={description}
      title={description}
      className={cn(
        "flex shrink-0 items-center gap-0.5 text-[11px] tabular-nums",
        tasks.atrasadas > 0 ? "font-semibold text-destructive" : "text-text-muted",
      )}
    >
      <ListChecks size={12} aria-hidden />
      {tasks.abertas}
      {tasks.atrasadas > 0 ? (
        <>
          <Warning size={12} aria-hidden className="ml-1" />
          {tasks.atrasadas}
        </>
      ) : null}
    </span>
  );
}
