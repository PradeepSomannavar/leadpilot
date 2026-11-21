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

const ROTULO_DA_PRIORIDADE: Record<(typeof PRIORIDADES_DA_TAREFA)[number], string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  urgent: "Urgent",
};

/** O nó `internal_task` (#1540) — o formulário que faltava no construtor. */
export function InternalTaskForm({
  config,
  onChange,
}: {
  config: ConfigOf<"internal_task">;
  onChange: (c: ConfigOf<"internal_task">) => void;
}) {
  const t = useT();
  const { data: members } = useAssignableMembers(true);
  const [erro, setErro] = useState<string | null>(null);

  const gravar = (candidato: ConfigOf<"internal_task">) => {
    const parsed = internalTaskConfigSchema.safeParse(candidato);
    if (!parsed.success) {
      setErro(parsed.error.issues[0]?.message ?? t("Invalid configuration."));
      return;
    }
    setErro(null);
    onChange(parsed.data);
  };

  const atribuido =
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
          onChange={(e) => gravar({ ...config, titulo: e.target.value })}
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
          onChange={(e) => gravar({ ...config, vence_em_dias: Number(e.target.value) })}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor="internal-task-prioridade">{t("Priority")}</Label>
        <Select
          value={config.prioridade}
          onValueChange={(v) => gravar({ ...config, prioridade: v as PrioridadeDaTarefa })}
        >
          <SelectTrigger id="internal-task-prioridade">
            <SelectValue placeholder={t("Priority")} />
          </SelectTrigger>
          <SelectContent>
            {PRIORIDADES_DA_TAREFA.map((valor) => (
              <SelectItem key={valor} value={valor}>
                {t(ROTULO_DA_PRIORIDADE[valor])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1 sm:col-span-2">
        <Label htmlFor="internal-task-atribuir">{t("Assign to")}</Label>
        <Select
          value={atribuido}
          onValueChange={(v) =>
            gravar({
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
      {erro && (
        <p className="text-xs text-error-fg sm:col-span-2" role="alert">
          {erro}
        </p>
      )}
    </div>
  );
}
