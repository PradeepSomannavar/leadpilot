"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import type { MotivoDeDuplicidade } from "@/lib/contacts/duplicados";

export interface ContatoDuplicado {
  id: string;
  name: string | null;
  display_name: string | null;
  address_book_name: string | null;
  email: string | null;
  phone_number: string | null;
  created_at: string;
  last_activity_at: string | null;
}

export interface GrupoDuplicado {
  chave: string;
  motivos: MotivoDeDuplicidade[];
  principal_sugerido: string;
  contatos: ContatoDuplicado[];
}

interface DuplicatesResponse {
  data: GrupoDuplicado[];
  meta?: {
    varreu_tudo?: boolean;
    contatos_varridos?: number;
    sugestao_por_nome?: boolean;
  };
}

export function useContactDuplicates(enabled: boolean) {
  return useQuery({
    queryKey: ["contacts", "duplicates"],
    enabled,
    refetchOnWindowFocus: false,
    queryFn: async () => {
      try {
        return await apiClient.get<DuplicatesResponse>("/api/v1/contacts/duplicates");
      } catch (err) {
        showApiError(err);
        throw err;
      }
    },
  });
}
