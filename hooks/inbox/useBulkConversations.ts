"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";

export type AcaoEmLote =
  | "close"
  | "archive"
  | "mark-read"
  | "pause-ai"
  | "reactivate-bot"
  | "transfer";

export interface ResultadoDoItem {
  id: string;
  feito: boolean;
  codigo?: string;
  motivo?: string;
  request_id?: string;
}

export interface RelatorioDoLote {
  acao: AcaoEmLote;
  teto: number;
  total: number;
  feitos: number;
  recusados: number;
  resultados: ResultadoDoItem[];
}

interface BulkArgs {
  ids: string[];
  action: AcaoEmLote;
  to_user_id?: string;
  reason?: string;
}

export function useBulkConversations() {
  const qc = useQueryClient();
  const t = useT();

  return useMutation({
    mutationFn: (args: BulkArgs) =>
      apiClient.post<{ data: RelatorioDoLote }>("/api/v1/conversations/bulk", {
        action: args.action,
        ids: args.ids,
        ...(args.to_user_id ? { to_user_id: args.to_user_id } : {}),
        ...(args.reason ? { reason: args.reason } : {}),
      }),
    onError: (err) => {
      showApiError(err);
    },
    onSuccess: (res, args) => {
      const r = res.data;
      qc.invalidateQueries({ queryKey: ["conversations"] });
      qc.invalidateQueries({ queryKey: ["conversation-counts"] });

      const refused = r.resultados.filter((x) => !x.feito);
      const closure = args.action === "close";
      const participle = (n: number): string =>
        closure
          ? n === 1
            ? t("closed")
            : t("closed")
          : n === 1
            ? t("updated")
            : t("updated");
      if (refused.length === 0) {
        toast.success(
          r.feitos === 1
            ? closure
              ? t("1 conversation closed.")
              : t("1 conversation updated.")
            : `${r.feitos} ${t("conversations")} ${participle(r.feitos)}.`,
        );
        return;
      }
      const completed = `${r.feitos} ${participle(r.feitos)}`;
      const refusals = `${refused.length} ${refused.length === 1 ? t("rejected") : t("rejected")}`;
      toast.warning(`${completed}, ${refusals}.`, {
        description: refused.map((x) => x.motivo ?? x.codigo ?? t("Rejected.")).join(" · "),
      });
    },
  });
}
