"use client";

import Link from "next/link";
import { useState } from "react";

import { EmptyState } from "@/components/empty";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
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
import { useT } from "@/hooks/i18n/useT";
import { useTagReport } from "@/hooks/reports/useTagReport";
import { esperaLegivel, type LinhaDeEtiqueta } from "@/lib/reports/etiquetas";
import { Tag } from "@/lib/ui/icons";

/** A PERGUNTA: qual assunto ocupou a operação neste período. */
const PERIODS = [7, 30, 90] as const;

/**
 * Célula de número que, no celular, vira "Rótulo valor" dentro do cartão da
 * etiqueta:
 */
const NUMBER_CELL = "text-right tabular-nums max-md:p-0 max-md:text-left max-md:before:mr-1 max-md:before:text-muted-foreground max-md:before:content-[attr(data-rotulo)]";

export function TagReportClient() {
  const t = useT();
  const [days, setDays] = useState<number>(7);
  const { data, isLoading, isError } = useTagReport(days);

  const report = data?.data;

  const selector = (
    <Select value={String(days)} onValueChange={(v) => setDays(Number(v))}>
      <SelectTrigger className="w-44" aria-label={t("Period")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PERIODS.map((p) => (
          <SelectItem key={p} value={String(p)}>
            {t("Latest")} {p} {t("days")}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );

  if (isLoading) {
    return (
      <div className="flex flex-col gap-6">
        {selector}
        <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
      </div>
    );
  }

  if (isError || !report) {
    return (
      <div className="flex flex-col gap-6">
        {selector}
        <p className="text-sm text-destructive">{t("Error loading the report.")}</p>
      </div>
    );
  }

  const { linhas: rows, total_etiquetagens: totalTagAssignments, sem_dados: noData, motivo: reason, truncado: truncated } = report;

  if (noData) {
    // The route distinguishes two empty results: no tags in use means no one
    // has applied any tags;
    return (
      <div className="flex flex-col gap-6">
        {selector}
        <EmptyState
          icon={Tag}
          headline={
            reason === "nenhuma_etiqueta_em_uso"
              ? t("No tags in use")
              : t("No tagged conversations in this period")
          }
          subcopy={t(
            "Apply tags to conversations or widen the period — tags are how you see which topic takes up operations.",
          )}
          primary={{ label: t("View conversations"), href: "/app/inbox" }}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center justify-between gap-3">
        {selector}
        <p className="text-sm text-muted-foreground" data-testid="total-de-etiquetagens">
          {totalTagAssignments}{" "}
          {totalTagAssignments === 1 ? t("tagging") : t("taggings")}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("What took up operations the most")}</CardTitle>
        </CardHeader>
        <CardContent>
          <Table data-testid="tabela-por-etiqueta" className="max-md:block">
            <TableHeader className="max-md:hidden">
              <TableRow>
                <TableHead>{t("Tag")}</TableHead>
                <TableHead className="text-right">{t("Conversations")}</TableHead>
                <TableHead className="text-right">{t("Open")}</TableHead>
                <TableHead className="text-right">{t("Resolved")}</TableHead>
                <TableHead className="text-right">{t("Average wait")}</TableHead>
                <TableHead className="w-44">{t("Share")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="max-md:block">
              {rows.map((row: LinhaDeEtiqueta) => (
                <TableRow
                  key={row.etiqueta}
                  data-testid="linha-de-etiqueta"
                  className="max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:py-2"
                >
                  <TableCell className="max-md:col-span-2 max-md:p-0">
                    {/* What to do with this row: a list that does not lead to work is
                        decoration. Use one tag at a time (#1886 covers
                        multi-tag filtering), so the link carries ONE tag.
                        Without `filter=all`, the Inbox opens on the queue, which
                        hides resolved and assigned conversations. The row
                        counts both. */}
                    <Link
                      href={`/app/inbox?filter=all&tag=${encodeURIComponent(row.etiqueta)}`}
                      data-testid="link-de-etiqueta"
                      className="text-accent underline underline-offset-2 max-md:inline-flex max-md:min-h-11 max-md:items-center"
                    >
                      {row.etiqueta}
                    </Link>
                  </TableCell>
                  <TableCell data-rotulo={t("Conversations")} className={NUMBER_CELL}>
                    {row.conversas}
                  </TableCell>
                  <TableCell data-rotulo={t("Open")} className={NUMBER_CELL}>
                    {row.abertas}
                  </TableCell>
                  <TableCell data-rotulo={t("Resolved")} className={NUMBER_CELL}>
                    {row.resolvidas}
                  </TableCell>
                  <TableCell data-rotulo={t("Average wait")} className={NUMBER_CELL}>
                    {esperaLegivel(row.espera_media_segundos)}
                  </TableCell>
                  <TableCell className="max-md:col-span-2 max-md:px-0">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-accent"
                          style={{ width: `${row.fatia}%` }}
                        />
                      </div>
                      <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">
                        {row.fatia}%
                      </span>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {truncated && (
            <p className="mt-3 text-xs text-muted-foreground" data-testid="aviso-de-corte">
              {/* The table is AGGREGATED: the cutoff does not shorten a list, it
                  leaves out the account's oldest conversations (the route
                  reads by service_started_at desc up to the page cap). */}
              {t("The period exceeded the read limit: the numbers count only the most recent conversations.")}
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
