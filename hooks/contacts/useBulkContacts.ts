"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

export type AcaoEmLoteDeContatos =
  | { action: "tag"; op: "add" | "remove"; tag: string }
  | { action: "carteira"; dono_user_id: string | null; origem?: "manual" }
  | { action: "custom-field"; chave: string; valor: string | number | boolean | null };

export interface ResultadoDoItem {
  id: string;
  feito: boolean;
  codigo?: string;
  motivo?: string;
  request_id?: string;
}

export interface RelatorioDoLote {
  acao: string;
  teto: number;
  total: number;
  feitos: number;
  recusados: number;
  resultados: ResultadoDoItem[];
}

interface BulkArgs {
  ids: string[];
}

export function useBulkContacts() {
  const qc = useQueryClient();
  const t = useT();

  return useMutation({
    mutationFn: (args: BulkArgs & AcaoEmLoteDeContatos) =>
      apiClient.post<{ data: RelatorioDoLote }>("/api/v1/contacts/bulk", {
        ...args,
      }),
    onError: (err) => {
      showApiError(err);
    },
    onSuccess: (res) => {
      const r = res.data;
      qc.invalidateQueries({ queryKey: ["contacts"] });
      qc.invalidateQueries({ queryKey: ["contact"] });

      const refused = r.resultados.filter((x) => !x.feito);
      if (refused.length === 0) {
        toast.success(
          r.feitos === 1 ? t("1 contact updated.") : `${r.feitos} ${t("contacts updated")}.`,
        );
        return;
      }
      const completed = `${r.feitos} ${r.feitos === 1 ? t("updated") : t("updated")}`;
      const refusals = `${refused.length} ${refused.length === 1 ? t("rejected") : t("rejected")}`;
      toast.warning(`${completed}, ${refusals}.`, {
        description: refused.map((x) => x.motivo ?? x.codigo ?? t("Rejected.")).join(" · "),
      });
    },
  });
}
