"use client";

import { useT } from "@/hooks/i18n/useT";
/**
 * O QUE O AGENTE APRENDEU DESTE MATERIAL.
 *
 * A tela mostrava uma contagem ("4 trechos") e nada mais. Contagem não responde
 * à pergunta que a pessoa faz quando o agente erra — *"o que exatamente ele
 * leu?"* — e sem resposta a única auditoria possível era consultar o banco, num
 * produto vendido para quem não programa.
 *
 * Mostrar o trecho, e não o vetor: os 1536 números não têm leitor humano.
 */
import { useQuery } from "@tanstack/react-query";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { apiClient } from "@/lib/api/client";

interface Trecho {
  id: string;
  position: number;
  content: string;
  token_count: number;
  metadata: Record<string, unknown> | null;
}

interface Resposta {
  nome: string;
  trechos: Trecho[];
  total: number;
  truncado?: boolean;
}

interface Props {
  sourceId: string;
  nome: string;
  aberto: boolean;
  onFechar: () => void;
}

export function TrechosDoMaterialDialog({ sourceId, nome, aberto, onFechar }: Props) {
  const t = useT();
  const { data, isLoading, isError } = useQuery({
    queryKey: ["ai", "knowledge", "trechos", sourceId],
    queryFn: async () => {
      const res = await apiClient.get<{ data: Resposta }>(
        `/api/v1/ai/knowledge/sources/${sourceId}/trechos`,
      );
      return res.data;
    },
    enabled: aberto,
  });

  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>
            {t("What the agent learned from")} “{nome}”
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
          {/* `trecho`, e não `t`: o `t` do `useT()` já ocupa o nome neste escopo. */}
          {data?.trechos.map((trecho) => (
            <div key={trecho.id} className="rounded-md border border-border bg-surface p-3">
              <div className="mb-1 flex items-center justify-between text-xs text-text-muted">
                <span>
                  {t("Snippet")} {trecho.position + 1}
                </span>
                <span>
                  {trecho.token_count} {t("tokens")}
                </span>
              </div>
              <p className="whitespace-pre-wrap break-words text-sm">{trecho.content}</p>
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
