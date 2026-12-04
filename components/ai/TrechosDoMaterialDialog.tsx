"use client";

import { useT } from "@/hooks/i18n/useT";
import { useQuery } from "@tanstack/react-query";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiClient } from "@/lib/api/client";

interface Excerpt {
  id: string;
  position: number;
  content: string;
  token_count: number;
  metadata: Record<string, unknown> | null;
}

interface Response {
  nome: string;
  trechos: Excerpt[];
  total: number;
  truncado?: boolean;
}

interface Props {
  sourceId: string;
  nome: string;
  aberto: boolean;
  onFechar: () => void;
}

export function TrechosDoMaterialDialog({ sourceId, nome: name, aberto: openLocal, onFechar: onClose }: Props) {
  const t = useT();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["ai", "knowledge", "trechos", sourceId],
    queryFn: async () => {
      const res = await apiClient.get<{ data: Response }>(
        `/api/v1/ai/knowledge/sources/${sourceId}/trechos`,
      );
      return res.data;
    },
    enabled: openLocal,
  });

  return (
    <Dialog open={openLocal} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {t("What the agent learned from")} “{name}”
          </DialogTitle>
          <DialogDescription>
            {t(
              "These are the passages it looks up before answering. When it gets something wrong about this topic, this is where you can see why.",
            )}
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[60vh] space-y-3 overflow-y-auto" data-testid="material-trechos-lista">
          {isLoading ? <p className="text-sm text-text-muted">{t("Loading…")}</p> : null}
          {isError ? (
            <p className="text-sm text-error-fg">{t("Couldn't read the passages right now.")}</p>
          ) : null}
          {data && data.trechos.length === 0 ? (
            <p className="text-sm text-text-muted">
              {t(
                "This material hasn't been prepared yet — there's no passage for the agent to find.",
              )}
            </p>
          ) : null}
          {data?.trechos.map((excerpt) => (
            <div key={excerpt.id} className="rounded-md border border-border bg-surface p-3">
              <div className="mb-1 flex items-center justify-between text-xs text-text-muted">
                <span>
                  {t("Snippet")} {excerpt.position + 1}
                </span>
                <span>
                  {excerpt.token_count} {t("tokens")}
                </span>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm">{excerpt.content}</p>
            </div>
          ))}
          {data?.truncado ? (
            <p className="text-xs text-text-muted">
              {t("Showing the first passages of")} {data.total}.{" "}
              {t(
                "A screen can't page through a thousand snippets — the rest is in the library, and the agent can reach all of them.",
              )}
            </p>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
