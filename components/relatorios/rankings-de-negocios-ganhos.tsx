"use client";

import type { ReactNode } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useT } from "@/hooks/i18n/useT";
import { useCommercialReport } from "@/hooks/reports/useCommercialReport";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { formatCents } from "@/lib/money";

const CELL_OF_NUMBER = "text-right tabular-nums";

export function RankingsDeNegociosGanhos({ de: of, ate: until }: { de: string; ate: string }) {
  const t = useT();
  const { data, isLoading, isError } = useCommercialReport({ de: of, ate: until });
  const report = data?.data;

  const frame = (content: ReactNode) => (
    <section data-testid="rankings-de-negocios-ganhos" className="flex flex-col gap-3">
      <div>
        <h2 className="text-base font-semibold">{t("Deals won")}</h2>
        <p className="text-xs text-text-muted">
          {t(
            "These two rankings add up the deals marked as won in the period — not the tabs in the numbers above.",
          )}
        </p>
      </div>
      {content}
    </section>
  );

  if (isLoading) return frame(<p className="text-sm text-text-muted">{t("Loading…")}</p>);

  if (isError || !report) {
    return frame(<p className="text-sm text-danger">{t("Error loading the report.")}</p>);
  }

  if (report.sem_dados) {
    return frame(
      <p className="text-sm text-text-muted">{t("No deals won in the period.")}</p>,
    );
  }

  const notices: string[] = [];
  if (report.truncado) {
    notices.push(
      t("The numbers are a floor: reading was interrupted before the end of the period."),
    );
  }
  if (report.negocios_sem_valor > 0) {
    notices.push(
      `${report.negocios_sem_valor} ${t("deal(s) without a value filled in count as zero — a missing value, not a zero sale.")}`,
    );
  }
  if (report.excluidos.outra_moeda > 0) {
    notices.push(
      `${report.excluidos.outra_moeda} ${t("deal(s) in another currency were left out: the panel adds up in the company's currency and doesn't convert.")}`,
    );
  }
  if (report.excluidos.sem_data_de_ganho > 0) {
    notices.push(
      `${report.excluidos.sem_data_de_ganho} ${t("won deal(s) without a close date aren't included in any period slice.")}`,
    );
  }
  if (report.negocios_sem_contato > 0) {
    notices.push(
      `${report.negocios_sem_contato} ${t("won deal(s) without a contact aren't included in the customer ranking.")}`,
    );
  }

  const nameOfContact = (contactId: string) => {
    const contact = report.contatos[contactId] ?? null;
    if (!contact) return t("Contact");
    return rotuloDoContato(
      { display_name: contact.display_name, name: contact.name, phone_number: contact.phone_number },
      t,
    );
  };

  return frame(
    <>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("Top-selling tags")}</CardTitle>
          </CardHeader>
          <CardContent>
            {report.tags.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("No deal won in the period has a tag.")}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Tag")}</TableHead>
                    <TableHead className="text-right">{t("Deals")}</TableHead>
                    <TableHead className="text-right">{t("Value")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.tags.map((row) => (
                    <TableRow key={row.tag}>
                      <TableCell className="max-w-[16rem] truncate">{row.tag}</TableCell>
                      <TableCell className={CELL_OF_NUMBER}>{row.negocios}</TableCell>
                      <TableCell className={CELL_OF_NUMBER}>
                        {formatCents(row.centavos, report.moeda)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">{t("Top-buying customers")}</CardTitle>
          </CardHeader>
          <CardContent>
            {report.clientes.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("No deal won in the period has a contact.")}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{t("Client")}</TableHead>
                    <TableHead className="text-right">{t("Deals")}</TableHead>
                    <TableHead className="text-right">{t("Value")}</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.clientes.map((rowLocal) => (
                    <TableRow key={rowLocal.contact_id}>
                      <TableCell className="max-w-[16rem] truncate">
                        {nameOfContact(rowLocal.contact_id)}
                      </TableCell>
                      <TableCell className={CELL_OF_NUMBER}>{rowLocal.negocios}</TableCell>
                      <TableCell className={CELL_OF_NUMBER}>
                        {formatCents(rowLocal.centavos, report.moeda)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>

      {notices.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
          {notices.map((notice) => (
            <li key={notice}>{notice}</li>
          ))}
        </ul>
      )}
    </>,
  );
}
