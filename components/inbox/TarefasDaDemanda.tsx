"use client";

import { useState } from "react";

import { FormularioDeTarefa } from "@/app/app/tasks/_components/FormularioDeTarefa";
import { ListaDeTarefas } from "@/app/app/tasks/_components/ListaDeTarefas";
import { Separator } from "@/components/ui/separator";
import { useUser } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { useTasks } from "@/hooks/tasks/useTasks";
import { resumoDasTarefas, type NovaTarefa, type Tarefa } from "@/lib/tarefas/tipos";
import { Plus } from "@/lib/ui/icons";

interface Props {
  demandaId: string | null;
  contactId: string | null;
  leadId?: string | null;
  podeEditar: boolean;
}

export function TarefasDaDemanda({ demandaId: requestId, contactId, leadId, podeEditar: canEdit }: Props) {
  if (!requestId && !contactId) return null;
  return (
    <>
      <Separator />
      <SectionOfTasksOfRequest
        demandaId={requestId}
        contactId={contactId}
        leadId={leadId}
        podeEditar={canEdit}
      />
    </>
  );
}

function SectionOfTasksOfRequest({ demandaId: requestIdLocal, contactId, leadId, podeEditar: canEditLocal }: Props) {
  const t = useT();
  const user = useUser();
  const [formOpen, setFormOpen] = useState(false);
  const [inEditing, setInEditing] = useState<Tarefa | null>(null);
  const [openings, setOpenings] = useState(0);

  const { tarefas: tasks, carregando: loading, falhou: failed, criarTarefa: createTask, editarTarefa: editTask, apagarTarefa: deleteTask, alternarConcluida: toggleCompleted } =
    useTasks(
      requestIdLocal
        ? { demanda_id: requestIdLocal, aberto: true }
        : { contact_id: contactId ?? undefined, aberto: true },
      { enabled: true },
    );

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
    <section data-testid="inbox-tarefas-da-demanda">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-xs font-semibold text-text">
          {requestIdLocal ? t("Tasks for this request") : t("Contact tasks")}
          {summary.abertas > 0 ? (
            <span className="ml-1.5 font-normal text-muted-foreground">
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
        {canEditLocal ? (
          <button
            type="button"
            data-testid="inbox-nova-tarefa"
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
        <p className="text-xs text-muted-foreground" aria-busy>
          {t("Loading…")}
        </p>
      ) : tasks.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {requestIdLocal
            ? t("No tasks in this request. Note the agreed next step, with a due date and owner.")
            : t("No tasks for this contact. Note the agreed next step, with a due date and owner.")}
        </p>
      ) : (
        <ListaDeTarefas
          tarefas={tasks}
          podeEditar={canEditLocal}
          aoAlternarConcluida={toggleCompleted}
          aoEditar={openEditing}
          aoApagar={(taskLocal) => deleteTask(taskLocal.id)}
          mostrarNegocio={false}
        />
      )}

      <FormularioDeTarefa
        key={openings}
        aberto={formOpen}
        aoMudarAbertura={setFormOpen}
        tarefa={inEditing}
        aoSalvar={save}
        demandaId={requestIdLocal}
        leadId={leadId ?? null}
        contactId={contactId}
        responsavelPadrao={user.id}
      />
    </section>
  );
}
