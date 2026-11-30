"use client";

/** NUVEMSHOP CATALOG STATUS ON THE INTEGRATION SCREEN (#4357). */

import Link from "next/link";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SourceStatusBadge } from "@/components/ai/SourceStatusBadge";
import { useKnowledgeSources, useReindexSource } from "@/hooks/ai/useKnowledgeSources";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  /** Preparing again requires `manager` in the API; lower roles are not offered the button. */
  podePreparar: boolean;
}

export function EstadoDoCatalogo({ podePreparar: canPrepare }: Props) {
  const t = useT();
  const tag = useTagDeIdioma();
  const sources = useKnowledgeSources();
  const reindex = useReindexSource();

  // The source is created automatically on the first product sync; `is_active`
  // false means it was archived, so there is no status to show.
  const source = (sources.data ?? []).find(
    (s) => s.source_type === "catalogo" && s.is_active && s.status !== "archived",
  );

  return (
    <Card data-testid="catalogo-nuvemshop">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {t("Product catalog")}
            {source ? <SourceStatusBadge source={source} /> : null}
          </CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "This is where the store's products go: the agent queries this source when replying.",
            )}
          </p>
        </div>
        {source && canPrepare ? (
          <Button
            variant="outline"
            data-testid="catalogo-preparar-de-novo"
            disabled={reindex.isPending}
            onClick={() => reindex.mutate(source.id)}
          >
            <RefreshCw
              className={`mr-2 h-4 w-4 ${reindex.isPending ? "animate-spin" : ""}`}
              aria-hidden
            />
            {reindex.isPending ? t("Preparing…") : t("Prepare again")}
          </Button>
        ) : null}
      </CardHeader>

      <CardContent className="space-y-3 text-sm">
        {sources.isLoading ? (
          <p className="text-muted-foreground">{t("Reading the catalog status…")}</p>
        ) : sources.isError ? (
          // A READ failure is not an integration failure. The store remains
          // connected; only the library's current status could not be read.
          <p className="text-muted-foreground" data-testid="catalogo-erro-leitura">
            {t("I couldn't read the catalog status right now. The integration stays connected.")}
          </p>
        ) : !source ? (
          <div className="space-y-2" data-testid="catalogo-vazio">
            <p className="text-muted-foreground">
              {t(
                "The catalog hasn't been prepared yet. As soon as the store sends products, it shows up here.",
              )}
            </p>
            <Link className="text-sm underline" href="/app/ai/knowledge/sources">
              {t("View the agent's library")}
            </Link>
          </div>
        ) : (
          <>
            <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <dt className="font-medium">{t("Prepared excerpts")}</dt>
                <dd className="text-muted-foreground">{source.chunks_count}</dd>
              </div>
              <div>
                <dt className="font-medium">{t("Prepared on")}</dt>
                <dd className="text-muted-foreground">
                  {source.last_indexed_at
                    ? new Date(source.last_indexed_at).toLocaleString(tag)
                    : "—"}
                </dd>
              </div>
            </dl>

            {source.last_index_error ? (
              <div>
                <p className="font-medium">{t("Error in the last preparation")}</p>
                <p className="text-muted-foreground" data-testid="catalogo-erro">
                  {source.last_index_error}
                </p>
              </div>
            ) : null}

            <Link className="underline" href={`/app/ai/knowledge/sources/${source.id}`}>
              {t("Open in Knowledge")}
            </Link>
            {!canPrepare ? (
              <p className="text-xs text-muted-foreground">
                {t("Only administrators can prepare the catalog again.")}
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
