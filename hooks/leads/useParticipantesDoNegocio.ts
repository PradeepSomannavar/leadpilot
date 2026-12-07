"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { relatedContactsKey } from "@/hooks/leads/useContatosRelacionados";

export function useAddParticipant(leadId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (entry: { contact_id: string; papel?: string | null }) =>
      apiClient.post<unknown>(`/api/v1/leads/${leadId}/contatos-relacionados`, entry),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: relatedContactsKey(leadId) });
    },
    onError: (err) => showApiError(err),
  });
}

export interface PhoneEntry {
  telefone: string;
  nome?: string | null;
  papel?: string | null;
}

export interface PhoneLookupResult {
  contact_id: string;
  jaExistia: boolean;
}

export async function callByPhone(
  leadId: string,
  entry: PhoneEntry,
  api: Pick<typeof apiClient, "post"> = apiClient,
): Promise<PhoneLookupResult> {
  let contactId: string;
  let alreadyExisted = false;
  try {
    const created = await api.post<{ data: { contact: { id: string } } }>("/api/v1/contacts", {
      phone_number: entry.telefone,
      ...(entry.nome ? { name: entry.nome } : {}),
    });
    contactId = created.data.contact.id;
  } catch (err) {
    const existing =
      err instanceof ApiError && err.status === 409 && err.code === "contact_exists"
        ? err.details?.contact_id
        : undefined;
    if (typeof existing !== "string") throw err;
    contactId = existing;
    alreadyExisted = true;
  }
  await api.post<unknown>(`/api/v1/leads/${leadId}/contatos-relacionados`, {
    contact_id: contactId,
    papel: entry.papel ?? null,
  });
  return { contact_id: contactId, jaExistia: alreadyExisted };
}

export function useAddByPhone(leadId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (entry: PhoneEntry) => callByPhone(leadId, entry),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: relatedContactsKey(leadId) });
    },
    onError: (err) => showApiError(err),
  });
}

export function useRemoveParticipant(leadId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (contactId: string) =>
      apiClient.delete<unknown>(
        `/api/v1/leads/${leadId}/contatos-relacionados?contact_id=${encodeURIComponent(contactId)}`,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: relatedContactsKey(leadId) });
    },
    onError: (err) => showApiError(err),
  });
}
