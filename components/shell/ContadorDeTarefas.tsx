"use client";

import { useT } from "@/hooks/i18n/useT";
import { useTasks } from "@/hooks/tasks/useTasks";
import { tarefaEstaAberta } from "@/lib/tarefas/tipos";
import { cn } from "@/lib/utils";

/**
 * Quantas tarefas EM ABERTO são do usuário logado — o número ao lado de
 * "Tarefas" no menu.
 */
export function ContadorDeTarefas({ compacto }: { compacto: boolean }) {
  const t = useT();
  const { tarefas } = useTasks({ aberto: true, assigned_to: "me" }, { refetchInterval: 60_000 });
  const emAberto = tarefas.filter((tarefa) => tarefaEstaAberta(tarefa.status)).length;
  if (emAberto === 0) return null;
  const rotulo = emAberto === 1 ? t("1 open task") : `${emAberto} ${t("open tasks")}`;
  return (
    <span
      data-testid="contador-de-tarefas"
      aria-label={rotulo}
      title={rotulo}
      className={cn(
        "rounded-full bg-red-600 text-[10px] leading-none font-semibold text-white tabular-nums",
        compacto ? "absolute top-1 right-1 h-2 w-2" : "ml-auto px-1.5 py-0.5",
      )}
    >
      {compacto ? null : emAberto}
    </span>
  );
}
