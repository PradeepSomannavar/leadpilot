"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  proximoEstadoAoAlternar,
  type EdicaoDaTarefa,
  type NovaTarefa,
  type Tarefa,
} from "@/lib/tarefas/tipos";

const BASE = "/api/v1/tasks";
const KEY = ["crm_tasks"] as const;

export interface FiltrosDeTarefa {
  status?: string;
  priority?: string;
  lead_id?: string;
  contact_id?: string;
  demanda_id?: string;
  aberto?: boolean;
  assigned_to?: string;
  pipeline_id?: string;
  sector_id?: string;
  limite?: number;
}

export interface OpcoesDeTarefas {
  enabled?: boolean;
  refetchInterval?: number;
}

async function readJson<T>(res: Response, whatFailed: string): Promise<T> {
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message ?? whatFailed);
  }
  const json = (await res.json()) as { data: T };
  return json.data;
}

export function useTasks(filtros: FiltrosDeTarefa = {}, options: OpcoesDeTarefas = {}) {
  const queryClient = useQueryClient();

  const params = new URLSearchParams();
  if (filtros.status) params.set("status", filtros.status);
  if (filtros.priority) params.set("priority", filtros.priority);
  if (filtros.lead_id) params.set("lead_id", filtros.lead_id);
  if (filtros.contact_id) params.set("contact_id", filtros.contact_id);
  if (filtros.demanda_id) params.set("demanda_id", filtros.demanda_id);
  if (filtros.aberto) params.set("aberto", "true");
  if (filtros.assigned_to) params.set("assigned_to", filtros.assigned_to);
  if (filtros.pipeline_id) params.set("pipeline_id", filtros.pipeline_id);
  if (filtros.sector_id) params.set("sector_id", filtros.sector_id);
  if (filtros.limite) params.set("limite", String(filtros.limite));
  const qs = params.toString();

  const query = useQuery({
    queryKey: [...KEY, qs],
    queryFn: async () => {
      const res = await fetch(qs ? `${BASE}?${qs}` : BASE);
      return readJson<{ tasks: Tarefa[] }>(res, "Couldn't load the tasks.");
    },
    staleTime: 10_000,
    refetchOnWindowFocus: true,
    refetchInterval: options.refetchInterval,
    enabled: options.enabled ?? true,
  });

  const invalidate = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: KEY }),
      queryClient.invalidateQueries({ queryKey: ["board"] }),
    ]);

  const create = useMutation({
    mutationFn: async (entry: NovaTarefa) => {
      const res = await fetch(BASE, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry),
      });
      return readJson<{ task: Tarefa }>(res, "Couldn't create the task.");
    },
    onSuccess: invalidate,
  });

  const edit = useMutation({
    mutationFn: async ({ id, entrada: entry }: { id: string; entrada: EdicaoDaTarefa }) => {
      const res = await fetch(`${BASE}/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry),
      });
      return readJson<{ task: Tarefa }>(res, "Couldn't save the task.");
    },
    onSuccess: invalidate,
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`${BASE}/${id}`, { method: "DELETE" });
      return readJson<{ deleted: boolean }>(res, "Couldn't delete the task.");
    },
    onSuccess: invalidate,
  });

  return {
    tarefas: query.data?.tasks ?? [],
    carregando: query.isLoading,
    falhou: query.isError,
    recarregar: invalidate,
    criarTarefa: (entry: NovaTarefa) => create.mutateAsync(entry),
    editarTarefa: (id: string, entry: EdicaoDaTarefa) => edit.mutateAsync({ id, entrada: entry }),
    apagarTarefa: (id: string) => remove.mutateAsync(id),
    alternarConcluida: (task: Tarefa) =>
      edit.mutateAsync({
        id: task.id,
        entrada: { status: proximoEstadoAoAlternar(task.status) },
      }),
  };
}
