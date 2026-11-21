"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { chaveDosContatosRelacionados } from "@/hooks/leads/useContatosRelacionados";

/**
 * O ESCRITOR do vínculo `crm_lead_links` com `target_kind='contact'` (#3083,
 * fatia 1) — o que faltava para a lista "Pessoas relacionadas" deixar de ser só …
 */
export function useAdicionarParticipante(leadId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entrada: { contact_id: string; papel?: string | null }) =>
      apiClient.post<unknown>(`/api/v1/leads/${leadId}/contatos-relacionados`, entrada),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaveDosContatosRelacionados(leadId) });
    },
    onError: (err) => showApiError(err),
  });
}

/** O que a tela manda para ligar uma pessoa pelo número. */
export interface EntradaPeloTelefone {
  telefone: string;
  nome?: string | null;
  papel?: string | null;
}

/** Quem foi ligado, e se o contato já existia (a mensagem da tela muda). */
export interface ResultadoPeloTelefone {
  contact_id: string;
  jaExistia: boolean;
}

/**
 * LIGAR AO NEGÓCIO PELO TELEFONE (#3669, fatia 1) — duas rotas que já existem,
 * em ordem, e nenhuma regra nova.
 */
export async function ligarPeloTelefone(
  leadId: string,
  entrada: EntradaPeloTelefone,
  api: Pick<typeof apiClient, "post"> = apiClient,
): Promise<ResultadoPeloTelefone> {
  let contactId: string;
  let jaExistia = false;
  try {
    const criado = await api.post<{ data: { contact: { id: string } } }>("/api/v1/contacts", {
      phone_number: entrada.telefone,
      ...(entrada.nome ? { name: entrada.nome } : {}),
    });
    contactId = criado.data.contact.id;
  } catch (err) {
    const existente =
      err instanceof ApiError && err.status === 409 && err.code === "contact_exists"
        ? err.details?.contact_id
        : undefined;
    if (typeof existente !== "string") throw err;
    contactId = existente;
    jaExistia = true;
  }
  await api.post<unknown>(`/api/v1/leads/${leadId}/contatos-relacionados`, {
    contact_id: contactId,
    papel: entrada.papel ?? null,
  });
  return { contact_id: contactId, jaExistia };
}

export function useAdicionarPeloTelefone(leadId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entrada: EntradaPeloTelefone) => ligarPeloTelefone(leadId, entrada),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaveDosContatosRelacionados(leadId) });
    },
    onError: (err) => showApiError(err),
  });
}

/** O alvo do DELETE viaja na query: DELETE com corpo não é portátil. */
export function useRemoverParticipante(leadId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (contactId: string) =>
      apiClient.delete<unknown>(
        `/api/v1/leads/${leadId}/contatos-relacionados?contact_id=${encodeURIComponent(contactId)}`,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: chaveDosContatosRelacionados(leadId) });
    },
    onError: (err) => showApiError(err),
  });
}
