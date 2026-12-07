"use client";
import { useMutation } from "@tanstack/react-query";
import { useRouter } from "next/navigation";

import { apiClient } from "@/lib/api/client";


const ROUTE = "/api/v1/pipelines";
const fromPipeline = (id: string) => `${ROUTE}/${encodeURIComponent(id)}`;

export interface PipelinePatch {
  name?: string;
  description?: string | null;
  is_default?: boolean;
  is_client_pipeline?: boolean;
  is_archived?: false;
  depois_de?: string | null;
}

export interface PipelineResponseItem {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  position: number;
  is_default: boolean;
  is_client_pipeline: boolean;
}

type Response = { data: { pipelines: PipelineResponseItem[]; arquivados: PipelineResponseItem[] } };

function useReread() {
  const router = useRouter();
  return () => router.refresh();
}

export function useCreatePipeline() {
  const reread = useReread();
  return useMutation({
    mutationFn: (name: string) => apiClient.post<Response>(ROUTE, { name }),
    onSettled: reread,
  });
}

export function useEditPipeline() {
  const reread = useReread();
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: PipelinePatch }) =>
      apiClient.patch<Response>(fromPipeline(id), patch),
    onSettled: reread,
  });
}

export function useArchivePipeline() {
  const reread = useReread();
  return useMutation({
    mutationFn: ({ id, definitivo: final }: { id: string; definitivo?: boolean }) =>
      apiClient.delete<Response>(final ? `${fromPipeline(id)}?definitivo=1` : fromPipeline(id)),
    onSettled: reread,
  });
}
