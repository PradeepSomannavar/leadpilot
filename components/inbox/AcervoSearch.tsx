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

/** "Perguntar ao acervo" — o operador faz na tela a MESMA pergunta que a IA faria. */

type Trecho = {
  chunk_id: string;
  /** Nulo quando a fonte foi apagada depois da indexação (FK `set null`). */
  knowledge_source_id?: string | null;
  source_name?: string | null;
  content: string;
  similarity: number;
};

type Resultado = {
  trechos: Trecho[];
  melhorSimilaridade: number | null;
  motivo: string | null;
  acervo: { fontes: number; limiar: number };
};

/** Similaridade de cosseno em [0,1] → percentual legível de verdade. */
function percentual(n: number): string {
  return `${Math.round(Math.max(0, Math.min(1, n)) * 100)}%`;
}

export function AcervoSearch({ podeAbrirFonte = false }: { podeAbrirFonte?: boolean }) {
  const t = useT();
  const [pergunta, setPergunta] = useState("");
  const [carregando, setCarregando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);

  const pronta = pergunta.trim().length >= 2;

  async function perguntar() {
    if (!pronta || carregando) return;
    setCarregando(true);
    setErro(null);
    try {
      const res = await apiClient.post<{ data: Resultado }>("/api/v1/ai/knowledge/busca", {
        pergunta: pergunta.trim(),
      });
      setResultado(res.data);
    } catch (e) {
      // A rota JÁ traduz o estado em frase para o operador: 409 (sem chave de
      // embedding), 429 (limite por minuto), 403 (papel), 500 (leitura do …
      setErro(
        e instanceof ApiError && !e.semEnvelope && e.message && e.message !== e.code
          ? e.message
          : t("I couldn't query the library."),
      );
      setResultado(null);
    } finally {
      setCarregando(false);
    }
  }

  return (
    <div className="space-y-3" data-testid="inbox-acervo">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void perguntar();
        }}
      >
        <Input
          value={pergunta}
          onChange={(e) => setPergunta(e.target.value)}
          placeholder={t("Ask the library…")}
          aria-label={t("Ask the library")}
          data-testid="acervo-pergunta"
          className="h-8 text-xs"
        />
        <Button
          type="submit"
          size="sm"
          variant="secondary"
          disabled={!pronta || carregando}
          data-testid="acervo-buscar"
        >
          {carregando ? t("Searching…") : t("Search")}
        </Button>
      </form>

      {erro && (
        <p className="text-xs text-destructive" data-testid="acervo-erro">
          {erro}
        </p>
      )}

      {carregando && (
        <div className="space-y-2" data-testid="acervo-carregando">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-4/5" />
        </div>
      )}

      {!carregando && resultado && (
        <div className="space-y-3">
          {resultado.trechos.length > 0 ? (
            <ul className="space-y-2" data-testid="acervo-trechos">
              {resultado.trechos.map((tr) => (
                <li
                  key={tr.chunk_id}
                  className="rounded-md border border-border bg-surface p-2 text-xs"
                  data-testid="acervo-trecho"
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    {/* A origem: link para o material quando o leitor pode abrir a
                        biblioteca (`manager`+); o NOME para os demais. Ver o
                        docblock do topo — link que dá 403 é promessa-e-desmentido. */}
                    {tr.source_name &&
                      (podeAbrirFonte && tr.knowledge_source_id ? (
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
                      {percentual(tr.similarity)}
                    </span>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-foreground">{tr.content}</p>
                </li>
              ))}
            </ul>
          ) : (
            // O motivo é obrigatório: ver o item do docblock no topo.
            <p className="text-xs text-muted-foreground" data-testid="acervo-motivo">
              {resultado.motivo ?? t("The knowledge base doesn't have that information.")}
            </p>
          )}

          <p className="text-[10px] text-muted-foreground" data-testid="acervo-resumo">
            {t("Materials consulted")}: {resultado.acervo.fontes} ·{" "}
            {t("threshold")}: {percentual(resultado.acervo.limiar)}
          </p>
        </div>
      )}

      {!carregando && !resultado && !erro && (
        <p className="text-xs text-muted-foreground" data-testid="acervo-dica">
          {t("The same search the AI runs — with the same source for each excerpt.")}
        </p>
      )}
    </div>
  );
}
