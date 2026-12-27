"use client";

import Link from "next/link";
import { useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";


type Excerpt = {
  chunk_id: string;
  knowledge_source_id?: string | null;
  source_name?: string | null;
  content: string;
  similarity: number;
};

type Result = {
  trechos: Excerpt[];
  melhorSimilaridade: number | null;
  motivo: string | null;
  acervo: { fontes: number; limiar: number };
};

function percentage(n: number): string {
  return `${Math.round(Math.max(0, Math.min(1, n)) * 100)}%`;
}

export function KnowledgeCollectionSearch({ podeAbrirFonte: canOpenSource = false }: { podeAbrirFonte?: boolean }) {
  const t = useT();
  const [question, setQuestion] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const ready = question.trim().length >= 2;

  async function ask() {
    if (!ready || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.post<{ data: Result }>("/api/v1/ai/knowledge/search", {
        pergunta: question.trim(),
      });
      setResult(res.data);
    } catch (e) {
      setError(
        e instanceof ApiError && !e.semEnvelope && e.message && e.message !== e.code
          ? e.message
          : t("I couldn't query the library."),
      );
      setResult(null);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="space-y-3" data-testid="inbox-acervo">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={t("Ask the library…")}
          aria-label={t("Ask the library")}
          data-testid="acervo-pergunta"
          className="h-8 text-xs"
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={!ready || loading}
          data-testid="acervo-buscar"
        >
          {loading ? t("Searching…") : t("Search")}
        </Button>
      </form>

      {error && (
        <p className="text-xs text-destructive" data-testid="acervo-erro">
          {error}
        </p>
      )}

      {loading && (
        <div className="space-y-2" data-testid="acervo-carregando">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-4/5" />
        </div>
      )}

      {!loading && result && (
        <div className="space-y-3">
          {result.trechos.length > 0 ? (
            <ul className="space-y-2" data-testid="acervo-trechos">
              {result.trechos.map((tr) => (
                <li
                  key={tr.chunk_id}
                  className="rounded-md border border-border bg-surface p-2 text-xs"
                  data-testid="acervo-trecho"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    {tr.source_name &&
                      (canOpenSource && tr.knowledge_source_id ? (
                        <Link
                          href={`/app/ai/knowledge/sources/${tr.knowledge_source_id}`}
                          className="truncate text-[10px] underline underline-offset-2 hover:text-accent"
                          aria-label={`${t("Open the source material")}: ${tr.source_name}`}
                          data-testid="acervo-fonte-link"
                        >
                          {tr.source_name}
                        </Link>
                      ) : (
                        <Badge
                          variant="outline"
                          className="truncate text-[10px]"
                          data-testid="acervo-fonte"
                        >
                          {tr.source_name}
                        </Badge>
                      ))}
                    <span
                      className="shrink-0 text-muted-foreground"
                      title={t("Similarity to the question")}
                    >
                      {percentage(tr.similarity)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-foreground">{tr.content}</p>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-muted-foreground" data-testid="acervo-motivo">
              {result.motivo ?? t("The knowledge base doesn't have that information.")}
            </p>
          )}

          <p className="text-[10px] text-muted-foreground" data-testid="acervo-resumo">
            {t("Materials consulted")}: {result.acervo.fontes} ·{" "}
            {t("threshold")}: {percentage(result.acervo.limiar)}
          </p>
        </div>
      )}

      {!loading && !result && !error && (
        <p className="text-xs text-muted-foreground" data-testid="acervo-dica">
          {t("The same search the AI runs — with the same source for each excerpt.")}
        </p>
      )}
    </div>
  );
}
