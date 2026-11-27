"use client";

import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAssignableMembers } from "@/hooks/inbox/useAssignableMembers";
import { useT } from "@/hooks/i18n/useT";
import { internalTaskConfigSchema } from "@/lib/followup/graph-schema";
import { PRIORIDADES_DA_TAREFA, type PrioridadeDaTarefa } from "@/lib/tarefas/tipos";

import type { ConfigOf } from "./shared";
import { rotuloDoMembro } from "@/lib/users/rotulo-do-atendente";

const PRIORITY_LABEL: Record<(typeof PRIORIDADES_DA_TAREFA)[number], string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

/** The `internal_task` node (#1540) — the missing builder form. */
export function InternalTaskForm({
  config,
  onChange,
}: {
  config: ConfigOf<"internal_task">;
  onChange: (c: ConfigOf<"internal_task">) => void;
}) {
  const t = useT();
  const { data: members } = useAssignableMembers(true);
  const [error, setError] = useState<string | null>(null);

  const save = (candidate: ConfigOf<"internal_task">) => {
    const parsed = internalTaskConfigSchema.safeParse(candidate);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? t("Invalid configuration."));
      return;
    }
    setError(null);
    onChange(parsed.data);
  };

  const assigned =
    typeof config.atribuir_a === "object" ? config.atribuir_a.usuario_id : "dono_do_lead";

  return (
    <div className="grid gap-2 sm:grid-cols-2" data-testid="internal-task-form">
      <div className="space-y-1 sm:col-span-2">
        <p className="text-xs text-text-muted">
          {t("This node creates a task for the team — no message goes out to the client.")}
        </p>
      </div>
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="internal-task-titulo">{t("Task title")}</Label>
        <Input
          id="internal-task-titulo"
          value={config.titulo}
          onChange={(e) => save({ ...config, titulo: e.target.value })}
          placeholder={t("Call {{contact.name}} about {{lead.title}}")}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="internal-task-prazo">{t("Due in (days)")}</Label>
        <Input
          id="internal-task-prazo"
          type="number"
          min={0}
          max={365}
          value={config.vence_em_dias}
          onChange={(e) => save({ ...config, vence_em_dias: Number(e.target.value) })}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="internal-task-prioridade">{t("Priority")}</Label>
        <Select
          value={config.prioridade}
          onValueChange={(v) => save({ ...config, prioridade: v as PrioridadeDaTarefa })}
        >
          <SelectTrigger id="internal-task-prioridade">
            <SelectValue placeholder={t("Priority")} />
          </SelectTrigger>
          <SelectContent>
            {PRIORIDADES_DA_TAREFA.map((value) => (
              <SelectItem key={value} value={value}>
                {t(PRIORITY_LABEL[value])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="internal-task-atribuir">{t("Assign to")}</Label>
        <Select
          value={assigned}
          onValueChange={(v) =>
            save({
              ...config,
              atribuir_a: v === "dono_do_lead" ? "dono_do_lead" : { usuario_id: v },
            })
          }
        >
          <SelectTrigger id="internal-task-atribuir">
            <SelectValue placeholder={t("Deal owner")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="dono_do_lead">{t("Deal owner")}</SelectItem>
            {(members ?? []).map((m) => (
              <SelectItem key={m.user_id} value={m.user_id}>
                {rotuloDoMembro(m, t)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {error && (
        <p className="text-xs text-error-fg sm:col-span-2" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
