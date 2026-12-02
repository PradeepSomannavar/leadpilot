"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

import type { Agendamento } from "@/components/agenda/tipos";

interface ListedAppointment {
  revision?:number;
  id: string;
  titulo: string;
  iniciaEm: string;
  terminaEm: string;
  fuso: string;
  situacao: string;
  donoId: string | null;
  contatoId: string | null;
  contatoNome: string | null;
  convidadosDaEquipe?: string[];
  tipo?: { id: string } | null;
}

export interface RecorteDaGrade {
  de: string;
  ate: string;
  owner_user_id?: string;
}

export function useAgendamentos(slice: RecorteDaGrade | null) {
  return useQuery({
    queryKey: ["agenda", "agendamentos", slice],
    enabled: slice !== null,
    queryFn: async (): Promise<Agendamento[]> => {
      const qs = new URLSearchParams({ de: slice!.de, ate: slice!.ate });
      if (slice!.owner_user_id) qs.set("owner_user_id", slice!.owner_user_id);
      try {
        const r = await apiClient.get<{ data: ListedAppointment[] }>(
          `/api/v1/agenda/agendamentos?${qs.toString()}`,
        );
        const list =
          (r as unknown as { data?: ListedAppointment[] }).data ??
          (r as unknown as ListedAppointment[]);
        return (list ?? []).map((a) => ({
          id: a.id,
          revision:a.revision,
          titulo: a.titulo,
          responsavelId: a.donoId ?? "",
          convidadosDaEquipe: a.convidadosDaEquipe,
          tipoId: a.tipo?.id ?? null,
          comeca: a.iniciaEm,
          termina: a.terminaEm,
          origem: (a as { origem?: Agendamento["origem"] }).origem ?? "ui",
          situacao: a.situacao as Agendamento["situacao"],
          quemSeraAtendido: a.contatoNome ?? undefined,
        }));
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
