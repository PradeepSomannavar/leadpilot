"use client";

/** O ESTADO DO CATÁLOGO DA NUVEMSHOP NA TELA DA INTEGRAÇÃO (#4357). */

import Link from "next/link";
import { RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SourceStatusBadge } from "@/components/ai/SourceStatusBadge";
import { useKnowledgeSources, useReindexSource } from "@/hooks/ai/useKnowledgeSources";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  /** Repreparar exige `manager` na API; abaixo disso o botão não é oferecido. */
  podePreparar: boolean;
}

export function EstadoDoCatalogo({ podePreparar }: Props) {
  const t = useT();
  const tag = useTagDeIdioma();
  const fontes = useKnowledgeSources();
  const reindex = useReindexSource();

  // A fonte é criada sozinha na primeira sincronização de produto; `is_active`
  // falso significa que ela foi arquivada, e aí não há estado para mostrar.
  const fonte = (fontes.data ?? []).find(
    (s) => s.source_type === "catalogo" && s.is_active && s.status !== "archived",
  );

  return (
    <Card data-testid="catalogo-nuvemshop">
      <CardHeader className="flex flex-row items-start justify-between gap-3">
        <div>
          <CardTitle className="flex flex-wrap items-center gap-2">
            {t("Product catalog")}
            {fonte ? <SourceStatusBadge source={fonte} /> : null}
          </CardTitle>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "This is where the store's products go: the agent queries this source when replying.",
            )}
          </p>
        </div>
        {fonte && podePreparar ? (
          <Button
            variant="outline"
            data-testid="catalogo-preparar-de-novo"
            disabled={reindex.isPending}
            onClick={() => reindex.mutate(fonte.id)}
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
        {fontes.isLoading ? (
          <p className="text-muted-foreground">{t("Reading the catalog status…")}</p>
        ) : fontes.isError ? (
          // Falha de LEITURA não é falha da integração. A loja continua
          // conectada; o que não deu para ler foi o estado do acervo agora.
          <p className="text-muted-foreground" data-testid="catalogo-erro-leitura">
            {t("I couldn't read the catalog status right now. The integration stays connected.")}
          </p>
        ) : !fonte ? (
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
                <dd className="text-muted-foreground">{fonte.chunks_count}</dd>
              </div>
              <div>
                <dt className="font-medium">{t("Prepared on")}</dt>
                <dd className="text-muted-foreground">
                  {fonte.last_indexed_at
                    ? new Date(fonte.last_indexed_at).toLocaleString(tag)
                    : "—"}
                </dd>
              </div>
            </dl>

            {fonte.last_index_error ? (
              <div>
                <p className="font-medium">{t("Error in the last preparation")}</p>
                <p className="text-muted-foreground" data-testid="catalogo-erro">
                  {fonte.last_index_error}
                </p>
              </div>
            ) : null}

            <Link className="underline" href={`/app/ai/knowledge/sources/${fonte.id}`}>
              {t("Open in Knowledge")}
            </Link>
            {!podePreparar ? (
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
