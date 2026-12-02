"use client";

import { useState } from "react";

import { FormularioDeTarefa } from "@/app/app/tasks/_components/FormularioDeTarefa";
import { ListaDeTarefas } from "@/app/app/tasks/_components/ListaDeTarefas";
import { useUser } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useTasks } from "@/hooks/tasks/useTasks";
import { resumoDasTarefas, type NovaTarefa, type Tarefa } from "@/lib/tarefas/tipos";
import { Plus } from "@/lib/ui/icons";

interface Props {
  leadId: string;
  contactId: string | null;
  podeEditar: boolean;
  aberto: boolean;
}

export function TarefasDoNegocio({ leadId, contactId, podeEditar: canEdit, aberto: open }: Props) {
  const t = useT();
  const user = useUser();
  const [formOpen, setFormOpen] = useState(false);
  const [inEditing, setInEditing] = useState<Tarefa | null>(null);
  const [openings, setOpenings] = useState(0);

  const { tarefas: tasks, carregando: loading, falhou: failed, criarTarefa: createTask, editarTarefa: editTask, apagarTarefa: deleteTask, alternarConcluida: toggleCompleted } =
    useTasks({ lead_id: leadId }, { enabled: open });

  const summary = resumoDasTarefas(tasks);

  function openNew() {
    setInEditing(null);
    setOpenings((n) => n + 1);
    setFormOpen(true);
  }

  function openEditing(task: Tarefa) {
    setInEditing(task);
    setOpenings((n) => n + 1);
    setFormOpen(true);
  }

  async function save(entry: NovaTarefa) {
    if (inEditing) await editTask(inEditing.id, entry);
    else await createTask(entry);
  }

  return (
    <section className="border-b border-border py-3" aria-labelledby="dossie-tarefas">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3
          id="dossie-tarefas"
          className="text-xs font-medium uppercase tracking-wide text-text-muted"
        >
          {t("Tasks")}
          {summary.abertas > 0 ? (
            <span className="ml-1.5 normal-case tracking-normal">
              · {summary.abertas} {summary.abertas === 1 ? t("open") : t("open")}
              {summary.atrasadas > 0 ? (
                <span className="font-semibold text-destructive">
                  {" "}
                  · {summary.atrasadas}{" "}
                  {summary.atrasadas === 1 ? t("overdue") : t("overdue")}
                </span>
              ) : null}
            </span>
          ) : null}
        </h3>
        {canEdit ? (
          <button
            type="button"
            onClick={openNew}
            className="flex items-center gap-1 text-xs font-medium text-accent hover:underline"
          >
            <Plus size={12} aria-hidden />
            {t("New task")}
          </button>
        ) : null}
      </div>

      {failed ? (
        <p className="text-xs text-destructive">{t("Couldn't load the tasks.")}</p>
      ) : loading ? (
        <p className="text-xs text-text-muted" aria-busy>
          {t("Loading…")}
        </p>
      ) : tasks.length === 0 ? (
        <p className="text-xs text-text-muted">
          {t("No tasks on this deal. Write down the agreed next step, with a due date and an assignee.")}
        </p>
      ) : (
        <div className="-mx-3">
          <ListaDeTarefas
            tarefas={tasks}
            podeEditar={canEdit}
            aoAlternarConcluida={toggleCompleted}
            aoEditar={openEditing}
            aoApagar={(taskLocal) => deleteTask(taskLocal.id)}
            mostrarNegocio={false}
          />
        </div>
      )}

      <FormularioDeTarefa
        key={openings}
        aberto={formOpen}
        aoMudarAbertura={setFormOpen}
        tarefa={inEditing}
        aoSalvar={save}
        leadId={leadId}
        contactId={contactId}
        responsavelPadrao={user.id}
      />
    </section>
  );
}
