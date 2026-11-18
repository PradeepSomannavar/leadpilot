"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import * as React from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { MagnifyingGlass, Tray } from "@/lib/ui/icons";
import {
  useLeadCaptures,
  type DesfechoDaCaptacao,
  type LeadCaptureFilters,
  type LeadCaptureRow,
} from "@/hooks/webhooks/useLeadCaptures";
import { useWebhookSources } from "@/hooks/webhooks/useWebhookSources";
import { CapturaDetail } from "./CapturaDetail";
import { useT } from "@/hooks/i18n/useT";

const TODAS = "__todas__";

export const DESFECHO_LABEL: Record<DesfechoDaCaptacao, string> = {
  criado: "Became a lead",
  duplicado: "Resend",
  // `atualizado` (#2316) só aparece em fonte com a opção ligada, e é o único
  // desfecho em que o envio MUDOU o card que já existia — "Reenvio" mentiria.
  atualizado: "Card updated",
  recusado: "Didn't enter",
};

const DESFECHO_VARIANTE: Record<DesfechoDaCaptacao, "success" | "neutral" | "error"> = {
  criado: "success",
  duplicado: "neutral",
  // O card recebeu o dado novo: é o meio-termo — deu certo, mas não é lead novo.
  atualizado: "neutral",
  recusado: "error",
};

/**
 * Data e hora ABSOLUTAS, não "há 3 horas".
 *
 * O resto da tela de Webhooks usa tempo relativo, e ali é o certo: "último
 * recebimento há 2 min" responde "está vivo?". Aqui a pergunta é outra — a
 * pessoa está conferindo se o lead que ela viu chegar às 14h07 é o mesmo que
 * está no funil, e relativo não casa com nada que ela tenha em mãos.
 */
function quando(iso: string, idioma: string): { data: string; hora: string } {
  const d = new Date(iso);
  return {
    data: d.toLocaleDateString(idioma, { day: "2-digit", month: "2-digit", year: "2-digit" }),
    hora: d.toLocaleTimeString(idioma, { hour: "2-digit", minute: "2-digit" }),
  };
}

function identidade(row: LeadCaptureRow, t: (texto: string) => string): string {
  return row.captured_name ?? row.captured_phone ?? row.captured_email ?? t("(no identification)");
}

/** `datetime-local` devolve hora local sem fuso; o filtro é ISO. */
function paraIso(valor: string): string | undefined {
  if (!valor) return undefined;
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function CapturasTab() {
  const tagDoIdioma = useTagDeIdioma();
  const t = useT();
  const [busca, setBusca] = React.useState("");
  const [buscaAplicada, setBuscaAplicada] = React.useState("");
  const [fonte, setFonte] = React.useState<string>(TODAS);
  const [desfecho, setDesfecho] = React.useState<string>(TODAS);
  const [de, setDe] = React.useState("");
  const [ate, setAte] = React.useState("");
  const [aberta, setAberta] = React.useState<LeadCaptureRow | null>(null);

  const { data: fontesRes } = useWebhookSources();
  const fontes = fontesRes?.data ?? [];

  const filtros: LeadCaptureFilters = React.useMemo(
    () => ({
      ...(fonte !== TODAS ? { source_id: fonte } : {}),
      ...(desfecho !== TODAS ? { outcome: desfecho as DesfechoDaCaptacao } : {}),
      ...(buscaAplicada ? { q: buscaAplicada } : {}),
      ...(paraIso(de) ? { from: paraIso(de) } : {}),
      ...(paraIso(ate) ? { to: paraIso(ate) } : {}),
    }),
    [fonte, desfecho, buscaAplicada, de, ate],
  );

  const { data, isLoading, isError, refetch, fetchNextPage, hasNextPage, isFetchingNextPage } =
    useLeadCaptures(filtros);
  const linhas = data?.pages.flatMap((p) => p.data) ?? [];
  const temFiltro = Object.keys(filtros).length > 0;

  return (
    <div className="space-y-4 pt-4">
      <Card className="p-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
          <div className="space-y-1">
            <label className="block text-xs text-muted-foreground" htmlFor="captura-busca">
              {t("Name, phone, or email")}
            </label>
            <div className="flex gap-2">
              <Input
                id="captura-busca"
                value={busca}
                onChange={(e) => setBusca(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setBuscaAplicada(busca.trim());
                }}
                placeholder={t("who you're looking for")}
              />
              <Button
                type="button"
                variant="secondary"
                size="icon"
                aria-label={t("Search")}
                onClick={() => setBuscaAplicada(busca.trim())}
              >
                <MagnifyingGlass />
              </Button>
            </div>
          </div>
          <div className="space-y-1">
            <label className="block text-xs text-muted-foreground">{t("Source")}</label>
            <Select value={fonte} onValueChange={setFonte}>
              <SelectTrigger aria-label={t("Filter by source")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODAS}>{t("All sources")}</SelectItem>
                {fontes.map((f) => (
                  <SelectItem key={f.id} value={f.id}>
                    {f.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="block text-xs text-muted-foreground">{t("Result")}</label>
            <Select value={desfecho} onValueChange={setDesfecho}>
              <SelectTrigger aria-label={t("Filter by result")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={TODAS}>{t("All")}</SelectItem>
                <SelectItem value="criado">{t(DESFECHO_LABEL.criado)}</SelectItem>
                <SelectItem value="duplicado">{t(DESFECHO_LABEL.duplicado)}</SelectItem>
                <SelectItem value="atualizado">{t(DESFECHO_LABEL.atualizado)}</SelectItem>
                <SelectItem value="recusado">{t(DESFECHO_LABEL.recusado)}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <label className="block text-xs text-muted-foreground" htmlFor="captura-de">
              {t("Of")}
            </label>
            <Input
              id="captura-de"
              type="datetime-local"
              value={de}
              onChange={(e) => setDe(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label className="block text-xs text-muted-foreground" htmlFor="captura-ate">
              {t("Until")}
            </label>
            <Input
              id="captura-ate"
              type="datetime-local"
              value={ate}
              onChange={(e) => setAte(e.target.value)}
            />
          </div>
        </div>
      </Card>

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : isError ? (
        // ERRO NÃO É LISTA VAZIA. A versão anterior mostrava "Ninguém preencheu
        // seus formulários ainda" quando a CONSULTA falhou — a frase mais
        // tranquilizadora possível para o estado em que a pessoa mais precisa
        // saber que algo quebrou. Ela iria conferir a landing page em vez de
        // recarregar a tela.
        <div className="flex justify-center pt-10">
          <Card className="max-w-md">
            <CardContent className="space-y-3 pt-6 text-center">
              <p className="text-sm text-text">{t("Couldn't load the history.")}</p>
              <p className="text-xs text-muted-foreground">
                {t("This is a query failure — it doesn't mean no one filled it out.")}
              </p>
              <Button type="button" variant="secondary" onClick={() => refetch()}>
                {t("Try again")}
              </Button>
            </CardContent>
          </Card>
        </div>
      ) : linhas.length === 0 ? (
        <div className="flex justify-center pt-10">
          <Card className="max-w-md">
            <CardContent className="space-y-3 pt-6 text-center">
              <Tray className="mx-auto h-10 w-10 text-accent" />
              <p className="text-sm text-muted-foreground">
                {temFiltro
                  ? t("No captures with these filters. Try widening the period.")
                  : t(
                      "No one has filled out your forms yet. As soon as the first submission arrives, it will appear here — with the data, the time, and the origin.",
                    )}
              </p>
            </CardContent>
          </Card>
        </div>
      ) : (
        <>
          {/* A tabela rola dentro do próprio container: o corpo da página nunca
              rola na horizontal (regra de responsividade do design system). */}
          <Card className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t("Who")}</TableHead>
                  <TableHead>{t("Contact")}</TableHead>
                  <TableHead>{t("Source")}</TableHead>
                  <TableHead>{t("When")}</TableHead>
                  <TableHead>{t("Source")}</TableHead>
                  <TableHead>{t("Result")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {linhas.map((row) => {
                  const w = quando(row.received_at, tagDoIdioma);
                  return (
                    // A linha continua sendo `row` para quem usa leitor de tela:
                    // um `role="button"` na <tr> a TIRA da tabela, e o leitor
                    // deixa de anunciar "linha 3 de 12" e o cabeçalho de cada
                    // célula — que é justamente o que torna uma tabela legível
                    // sem enxergar. Quem carrega o papel de botão é a primeira
                    // célula, que também é o alvo de teclado.
                    <TableRow key={row.id} className="cursor-pointer" onClick={() => setAberta(row)}>
                      <TableCell className="max-w-[220px] truncate font-medium">
                        <button
                          type="button"
                          className="text-left underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAberta(row);
                          }}
                        >
                          {identidade(row, t)}
                        </button>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {row.captured_phone ?? row.captured_email ?? "—"}
                      </TableCell>
                      <TableCell className="max-w-[160px] truncate text-sm text-muted-foreground">
                        {row.source_name}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                        {w.data} <span className="tabular-nums">{w.hora}</span>
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate text-sm text-muted-foreground">
                        {row.origin ?? row.remote_ip ?? "—"}
                      </TableCell>
                      <TableCell>
                        <Badge variant={DESFECHO_VARIANTE[row.outcome]}>
                          {t(DESFECHO_LABEL[row.outcome])}
                        </Badge>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </Card>

          {hasNextPage ? (
            <div className="flex justify-center">
              <Button
                type="button"
                variant="secondary"
                onClick={() => fetchNextPage()}
                disabled={isFetchingNextPage}
              >
                {isFetchingNextPage ? t("Loading…") : t("Load more")}
              </Button>
            </div>
          ) : null}
        </>
      )}

      <CapturaDetail captura={aberta} onOpenChange={(o) => !o && setAberta(null)} />
    </div>
  );
}
