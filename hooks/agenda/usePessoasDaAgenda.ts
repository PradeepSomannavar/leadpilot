"use client";

import { useQuery } from "@tanstack/react-query";

import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { ROTA_DA_LISTA_DE_PESSOAS, motivoDaFalhaNaLista } from "@/lib/agenda/lista-de-pessoas";
import { trilhasDaEquipe } from "@/lib/agenda/tipos";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { idiomaAtual } from "@/lib/i18n/IdiomaProvider";

import { rotuloDoResponsavel } from "@/lib/agenda/identidade-do-responsavel";

import type { Pessoa } from "@/components/agenda/tipos";

interface MemberDto {
  user_id: string;
  role: string;
  full_name: string | null;
  display_label?: string;
  revoked_at?: string | null;
}

export function usePessoasDaAgenda() {
  return useQuery({
    queryKey: ["agenda", "pessoas"],
    queryFn: async (): Promise<Pessoa[]> => {
      try {
        const r = await apiClient.get<{ data: MemberDto[] }>(ROTA_DA_LISTA_DE_PESSOAS);
        const list =
          (r as unknown as { data?: MemberDto[] }).data ?? (r as unknown as MemberDto[]);
        const active = (list ?? []).filter((m) => !m.revoked_at);
        const trails = trilhasDaEquipe(active.map((m) => m.user_id));
        return active.map((m) => ({
          id: m.user_id,
          nome: rotuloDoResponsavel(m.user_id, m.display_label, m.full_name,
            (text) => traduzir(text, idiomaAtual())),
          trilha: trails.get(m.user_id) ?? 1,
        }));
      } catch (err) {
        if (err instanceof ApiError && (err.status === 403 || err.status === 401)) {
          toast.warning(traduzir(motivoDaFalhaNaLista(err.status), idiomaAtual()));
        } else {
          showApiError(err);
        }
        throw err;
      }
    },
  });
}
