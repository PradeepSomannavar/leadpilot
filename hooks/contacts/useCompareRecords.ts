"use client";
import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api/client";
import type { LinkExibivel } from "@/lib/leads/links-de-contato";

export interface RecordForComparison {
  id: string;
  nome: string | null;
  name: string | null;
  display_name: string | null;
  address_book_name: string | null;
  phone_number: string | null;
  email: string | null;
  source: string;
  maps_url: string | null;
  created_at: string;
  last_activity_at: string | null;
  conversas: number;
  negocios: number;
  links: LinkExibivel[];
  prospeccao: {
    categorias: string[];
    enderecos: string[];
    sites: string[];
    redes: string[];
    emails: string[];
    telefones: string[];
    maps: string[];
  };
}

interface CompareResponse {
  data: { contatos: RecordForComparison[] };
}

export function useCompareRecords(ids: [string, string] | null) {
  return useQuery({
    queryKey: ["contacts", "compare", ids?.[0] ?? null, ids?.[1] ?? null],
    enabled: ids !== null,
    refetchOnWindowFocus: false,
    queryFn: () =>
      apiClient.get<CompareResponse>(
        `/api/v1/contacts/compare?ids=${encodeURIComponent(ids!.join(","))}`,
      ),
  });
}
