"use client";

import { TaskForm } from "@/app/app/tasks/_components/FormularioDeTarefa";
import { useTasks } from "@/hooks/tasks/useTasks";

export function NewConversationTask({
  contactId,
  leadId,
  demandaId: requestId,
  responsavelPadrao: ownerDefault,
  aoFechar: onClose,
}: {
  contactId: string;
  leadId?: string | null;
  demandaId?: string | null;
  responsavelPadrao?: string | null;
  aoFechar: () => void;
}) {
  const { criarTarefa: createTask } = useTasks({ contact_id: contactId, aberto: true });
  return (
    <TaskForm
      aberto
      aoMudarAbertura={(open) => {
        if (!open) onClose();
      }}
      aoSalvar={async (entry) => {
        await createTask(entry);
      }}
      contactId={contactId}
      leadId={leadId ?? null}
      demandaId={requestId ?? null}
      responsavelPadrao={ownerDefault ?? null}
    />
  );
}
