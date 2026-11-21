"use client";

import { useQuery } from "@tanstack/react-query";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";

import type { Agendamento } from "@/components/agenda/tipos";

/** A forma que a rota devolve — lida do CÓDIGO dela, não da descrição. */
interface AgendamentoListado {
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
  /** INSTANTE ISO com offset — nunca o filtro `dia`. Ver o comentário abaixo. */
  de: string;
  ate: string;
  owner_user_id?: string;
}

/** Os agendamentos de um período. */
export function useAgendamentos(recorte: RecorteDaGrade | null) {
  return useQuery({
    queryKey: ["agenda", "agendamentos", recorte],
    enabled: recorte !== null,
    queryFn: async (): Promise<Agendamento[]> => {
      const qs = new URLSearchParams({ de: recorte!.de, ate: recorte!.ate });
      if (recorte!.owner_user_id) qs.set("owner_user_id", recorte!.owner_user_id);
      try {
        const r = await apiClient.get<{ data: AgendamentoListado[] }>(
          `/api/v1/agenda/agendamentos?${qs.toString()}`,
        );
        const lista =
          (r as unknown as { data?: AgendamentoListado[] }).data ??
          (r as unknown as AgendamentoListado[]);
        return (lista ?? []).map((a) => ({
          id: a.id,
          revision:a.revision,
          titulo: a.titulo,
          responsavelId: a.donoId ?? "",
          convidadosDaEquipe: a.convidadosDaEquipe,
          tipoId: a.tipo?.id ?? null,
          comeca: a.iniciaEm,
          termina: a.terminaEm,
          // A origem vem da ROTA, e não é mais carimbada aqui.
          origem: (a as { origem?: Agendamento["origem"] }).origem ?? "ui",
          situacao: a.situacao as Agendamento["situacao"],
          // Sem esta linha, montar o hook REGREDIRIA o conserto do "com quem":
          quemSeraAtendido: a.contatoNome ?? undefined,
        }));
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
