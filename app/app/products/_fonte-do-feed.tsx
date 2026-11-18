"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import type { FonteDoFeedNaTela } from "@/lib/catalogo/fonte-do-feed";

interface PlanoConferido {
  criar: number;
  atualizar: number;
  desativar: number;
  inalterados: number;
  erros: number;
  /** A trava da desativação recusou a rodada: "Sincronizar" fica desligado. */
  recusa: string | null;
}

/**
 * CATÁLOGO POR FEED — a seção que o módulo `catalogo_por_feed` acende na tela de
 * Produtos (#3587, PR #4179 de @webtecnica; doc 322, A). Só existe com o módulo
 * ligado: `page.tsx` nem lê a fonte quando ele está desligado.
 *
 * Duas coisas, nesta ordem: o ESTADO da sincronização (a última leitura, o que
 * ela fez e, quando falha seguido, o motivo) e, para quem pode mudar preço, o
 * endereço do feed com "Conferir" antes de "Sincronizar" — a rodada mexe no
 * preço que o atendente de IA responde, então olhar antes é o caminho do botão.
 */
export function FonteDoFeed({ fonte, podeEditar }: { fonte: FonteDoFeedNaTela | null; podeEditar: boolean }) {
  const t = useT();
  const router = useRouter();
  const [url, setUrl] = React.useState(fonte?.url ?? "");
  const [formato, setFormato] = React.useState<"json" | "csv">(fonte?.formato ?? "json");
  const [conferido, setConferido] = React.useState<PlanoConferido | null>(null);
  const [ocupado, setOcupado] = React.useState(false);

  async function enviar(dryRun: boolean) {
    setOcupado(true);
    try {
      const corpo = await apiClient.post<{ data: { resumo: Omit<PlanoConferido, "recusa">; recusa?: string | null } }>(
        "/api/v1/products/feed",
        { url: url.trim(), formato, dry_run: dryRun },
      );
      if (dryRun) {
        setConferido({ ...corpo.data.resumo, recusa: corpo.data.recusa ?? null });
      } else {
        setConferido(null);
        toast.success(t("Catalog synced with the feed."));
        router.refresh();
      }
    } catch (e) {
      showApiError(e);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="mb-6 rounded-lg border p-4 text-sm" data-testid="fonte-do-feed">
      <h2 className="font-medium">{t("Catalog by feed")}</h2>
      <p className="mt-1 text-muted-foreground">
        {t(
          "The reseller's inventory system publishes the product list at an address, and the catalog follows it on its own every 2 hours. A product that leaves the feed is deactivated, never deleted.",
        )}
      </p>

      {fonte ? (
        <div className="mt-3 space-y-1" data-testid="estado-do-feed">
          <p className="break-all">
            <span className="text-muted-foreground">{t("Address:")}</span> {fonte.url}
          </p>
          <p>
            <span className="text-muted-foreground">{t("Last read:")}</span>{" "}
            {fonte.ultimaLeitura ?? t("not read yet")}
          </p>
          {fonte.resumo ? (
            <p data-testid="resumo-do-feed">
              {fonte.resumo.criados} {t("new")} · {fonte.resumo.atualizados} {t("updated")} ·{" "}
              {fonte.resumo.desativados} {t("deactivated")} · {fonte.resumo.erros} {t("with error")}
            </p>
          ) : null}
          {fonte.falhasSeguidas > 0 ? (
            <p className="rounded-md bg-destructive/10 p-2 text-destructive" role="alert" data-testid="falha-do-feed">
              {t("Reading the feed failed {n} time(s) in a row. Nothing was deactivated because of it.").replace(
                "{n}",
                String(fonte.falhasSeguidas),
              )}{" "}
              {fonte.ultimoErro ? `${t("Last reason:")} ${fonte.ultimoErro}` : null}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-muted-foreground" data-testid="sem-feed">
          {t("No feed registered in this company.")}
        </p>
      )}

      {podeEditar ? (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setConferido(null);
            }}
            placeholder="https://"
            aria-label={t("Feed address")}
            className="h-9 w-full max-w-md rounded-md border px-3"
            data-testid="url-do-feed"
          />
          <select
            value={formato}
            onChange={(e) => {
              setFormato(e.target.value === "csv" ? "csv" : "json");
              setConferido(null);
            }}
            aria-label={t("Feed format")}
            className="h-9 rounded-md border px-2"
            data-testid="formato-do-feed"
          >
            <option value="json">JSON</option>
            <option value="csv">CSV</option>
          </select>
          <Button
            variant="outline"
            disabled={ocupado || url.trim() === ""}
            onClick={() => void enviar(true)}
            data-testid="conferir-feed"
          >
            {t("Check")}
          </Button>
          <Button disabled={ocupado || conferido === null || conferido.recusa !== null} onClick={() => void enviar(false)} data-testid="sincronizar-feed">
            {t("Sync")}
          </Button>
        </div>
      ) : null}

      {conferido ? (
        <p className="mt-2 text-muted-foreground" data-testid="plano-do-feed">
          {t("If synced now:")} {conferido.criar} {t("new")} · {conferido.atualizar} {t("updated")} ·{" "}
          {conferido.desativar} {t("deactivated")} · {conferido.inalterados} {t("no change")} · {conferido.erros}{" "}
          {t("with error")}
        </p>
      ) : null}
      {conferido?.recusa ? (
        <p className="mt-2 rounded-md bg-destructive/10 p-2 text-destructive" role="alert" data-testid="recusa-do-feed">
          {t("This read won't be applied:")} {conferido.recusa}
        </p>
      ) : null}
    </section>
  );
}
