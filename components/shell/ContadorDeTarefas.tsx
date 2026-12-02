"use client";

import { useT } from "@/hooks/i18n/useT";
import { useTasks } from "@/hooks/tasks/useTasks";
import { tarefaEstaAberta } from "@/lib/tarefas/tipos";
import { cn } from "@/lib/utils";

export function ContadorDeTarefas({ compacto: compact }: { compacto: boolean }) {
  const t = useT();
  const { tarefas: tasks } = useTasks({ aberto: true, assigned_to: "me" }, { refetchInterval: 60_000 });
  const inOpen = tasks.filter((task) => tarefaEstaAberta(task.status)).length;
  if (inOpen === 0) return null;
  const label = inOpen === 1 ? t("1 open task") : `${inOpen} ${t("open tasks")}`;
  return (
    <span
      data-testid="contador-de-tarefas"
      aria-label={label}
      title={label}
      className={cn(
        "rounded-full bg-red-600 text-[10px] leading-none font-semibold text-white tabular-nums",
        compact ? "absolute top-1 right-1 h-2 w-2" : "ml-auto px-1.5 py-0.5",
      )}
    >
      {compact ? null : inOpen}
    </span>
  );
}
