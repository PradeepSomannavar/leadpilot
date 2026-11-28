"use client";

import { format } from "date-fns";
import { useEffect, useMemo, useState } from "react";

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import {
  armazenamentoLocal,
  gravarOrdemLembrada,
  lerOrdemLembrada,
} from "@/lib/plataformas-de-anuncio/meta/ordem-lembrada";
import {
  ORDEM_PADRAO,
  type CriterioDeOrdenacao,
  ordenarCampanhas,
  rotuloDoIndicador,
} from "@/lib/plataformas-de-anuncio/meta/tabela-de-campanhas";
import type { LinhaDeCampanha } from "@/lib/plataformas-de-anuncio/types";

/** The 16 columns. */

/** `effective_status` → Portuguese. */
const READABLE_STATE: Record<string, string> = {
  ACTIVE: "Active",
  PAUSED: "Paused",
  DELETED: "Deleted",
  ARCHIVED: "Archived",
  IN_PROCESS: "Processing",
  WITH_ISSUES: "Has issues",
  CAMPAIGN_PAUSED: "Campaign paused",
  ADSET_PAUSED: "Ad set paused",
  DISAPPROVED: "Rejected",
  PENDING_REVIEW: "Under review",
  PREAPPROVED: "Pre-approved",
  PENDING_BILLING_INFO: "Awaiting billing details",
};

/** Green only for campaigns that are actually delivering; amber for those that need attention. */
const STATE_TONE: Record<string, string> = {
  ACTIVE: "text-emerald-600 dark:text-emerald-400",
  WITH_ISSUES: "text-amber-600 dark:text-amber-400",
  DISAPPROVED: "text-red-600 dark:text-red-400",
  PENDING_BILLING_INFO: "text-amber-600 dark:text-amber-400",
  PENDING_REVIEW: "text-amber-600 dark:text-amber-400",
};

const DASH = "—";

function NumberValue({ valor: inputValue, casas: decimalPlaces = 0 }: { valor: number | null; casas?: number }) {
  if (inputValue === null) return <span className="text-muted-foreground">{DASH}</span>;
  return (
    <>
      {inputValue.toLocaleString("pt-BR", {
        minimumFractionDigits: decimalPlaces,
        maximumFractionDigits: decimalPlaces,
      })}
    </>
  );
}

function Percentage({
  valor: inputValue,
  casas: decimalPlaces = 2,
  titulo: metricTitle,
}: {
  valor: number | null;
  casas?: number;
  /** Why the cell is blank when data is MISSING rather than zero. */
  titulo?: string;
}) {
  if (inputValue === null)
    return (
      <span className="text-muted-foreground" title={metricTitle}>
        {DASH}
      </span>
    );
  return (
    <>
      {inputValue.toLocaleString("pt-BR", {
        minimumFractionDigits: decimalPlaces,
        maximumFractionDigits: decimalPlaces,
      })}
      %
    </>
  );
}

interface Props {
  linhas: LinhaDeCampanha[];
  /** Use the ACCOUNT currency, not the installation currency. */
  moeda: string;
  /** Read caveats as returned by the route (`avisos`). */
  avisos?: string[];
}

export function TabelaDeCampanhas({ linhas: rows, moeda: accountCurrency, avisos: notices }: Props) {
  const t = useT();
  const dateLocale = useLocaleDeData();

  /**
   * Sorting is a DISPLAY preference, not data. It lives in the component and is not
   * sent with the request.
   */
  const [criterion, setCriterion] = useState<CriterioDeOrdenacao>(ORDEM_PADRAO);
  useEffect(() => {
    const reminded = lerOrdemLembrada(armazenamentoLocal());
    if (reminded !== ORDEM_PADRAO) setCriterion(reminded);
  }, []);
  const sortedRows = useMemo(
    () => ordenarCampanhas(rows, criterion),
    [rows, criterion],
  );

  /**
   * "Only active" (#4412) filters the ALREADY SORTED list without changing the
   * order, so checking the box keeps the selected sort order.
   */
  const [onlyActive, setOnlyActive] = useState(false);
  const visibleRows = useMemo(
    () =>
      onlyActive ? sortedRows.filter((row) => row.status === "ACTIVE") : sortedRows,
    [sortedRows, onlyActive],
  );
  /** Change and save in the same action: the choice applies immediately and survives the next F5. */
  function changeCriterion(newValue: CriterioDeOrdenacao) {
    setCriterion(newValue);
    gravarOrdemLembrada(armazenamentoLocal(), newValue);
  }

  /**
   * A read caveat, when present, becomes the `title` of "—" in the
   * Connect rate column.
   */
  const connectRateCaveat = notices?.length ? notices.join(" ") : undefined;

  const money = (inputValue: number | null, decimalPlaces = 2) => {
    if (inputValue === null) return <span className="text-muted-foreground">{DASH}</span>;
    return (
      <>
        {inputValue.toLocaleString("pt-BR", {
          style: "currency",
          currency: accountCurrency,
          minimumFractionDigits: decimalPlaces,
          maximumFractionDigits: decimalPlaces,
        })}
      </>
    );
  };

  const currentState = (inputValue: string | null) => {
    if (!inputValue) return <span className="text-muted-foreground">{DASH}</span>;
    return (
      <span className={STATE_TONE[inputValue] ?? ""}>{t(READABLE_STATE[inputValue] ?? inputValue)}</span>
    );
  };

  /**
   * Platform `start_time` (`2026-08-14T00:00:00-0300`) → "dd/MM/yyyy", in the
   * reader's locale.
   */
  const start = (inputValue: string | null) => {
    const dash = <span className="text-muted-foreground">{DASH}</span>;
    const pieces = inputValue ? /^(\d{4})-(\d{2})-(\d{2})/.exec(inputValue) : null;
    const [year, month, dayOfMonth] = (pieces ?? []).slice(1).map(Number);
    if (year === undefined || month === undefined || dayOfMonth === undefined) return dash;
    const day = new Date(year, month - 1, dayOfMonth);
    // `Date` turns 2026-02-31 into 03/03: dates that do not exist on the calendar are "—".
    if (day.getFullYear() !== year || day.getMonth() !== month - 1 || day.getDate() !== dayOfMonth) {
      return dash;
    }
    return <>{format(day, "dd/MM/yyyy", { locale: dateLocale })}</>;
  };

  if (rows.length === 0) {
    return (
      <p className="rounded-md border p-4 text-sm text-muted-foreground">
        {/*
          An empty table has two different causes; simply saying "no campaigns" hides
          the second. Either the account has no campaigns, or none of its campaigns
          existed in the selected period. Changing the period solves the second case;
          without that explanation, people will think the integration is broken.
        */}
        {t(
          "No campaigns in this period. Either the account doesn't have campaigns yet, or they were created after the chosen date.",
        )}
      </p>
    );
  }

  return (
    <div className="space-y-2">
      {/*
        The control sits ABOVE the table, outside the scroll container: there are 16
        columns, and inside `overflow-x-auto` it would scroll with them and disappear
        on narrow screens, where it matters most.
      */}
      <div className="flex items-center justify-end gap-2">
        <label className="mr-2 flex items-center gap-2 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={onlyActive}
            onChange={(event) => setOnlyActive(event.target.checked)}
            className="size-4 accent-[var(--color-accent)]"
          />
          {t("Active only")}
        </label>
        <label htmlFor="ordem-das-campanhas" className="text-sm text-muted-foreground">
          {t("Sort by")}
        </label>
        <select
          id="ordem-das-campanhas"
          value={criterion}
          onChange={(event) => changeCriterion(event.target.value as CriterioDeOrdenacao)}
          className="h-9 rounded-md border border-input bg-transparent px-3 py-2 text-sm shadow-sm"
        >
          {/*
            The label explains what the sort order MEANS to operators, not the underlying
            field: "most recent" means `created_time` desc, and no one opens the tab
            thinking in terms of `created_time`.
          */}
          <option value="mais_recentes">{t("Newest")}</option>
          <option value="mais_antigas">{t("Oldest")}</option>
          <option value="status">{t("Active first")}</option>
        </select>
      </div>
      {/*
        Horizontal scrolling belongs HERE, in its own container, never on `<body>`.
        There are 16 columns. On narrow screens, the table scrolls within its frame
        and the page stays put: that is how the product handles wide content.
      */}
      {visibleRows.length === 0 ? (
        /* The filter emptied the table, but the account DOES have campaigns in the period: */
        <p className="rounded-md border p-4 text-sm text-muted-foreground">
          {t("No active campaign in this period.")}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="sticky left-0 z-10 bg-bg">{t("Campaign")}</TableHead>
                <TableHead>{t("Status")}</TableHead>
                <TableHead>{t("Delivery")}</TableHead>
                <TableHead>{t("Start")}</TableHead>
                <TableHead className="text-right">{t("Result")}</TableHead>
                <TableHead className="text-right">{t("Cost per Result")}</TableHead>
                <TableHead className="text-right">{t("Amount Spent")}</TableHead>
                <TableHead className="text-right">{t("Impressions")}</TableHead>
                <TableHead className="text-right">{t("Reach")}</TableHead>
                <TableHead className="text-right">{t("CPM")}</TableHead>
                <TableHead className="text-right">{t("CTR")}</TableHead>
                {/*
                New column, just after CTR, and the ONLY derived column
                without its numerator in the label. That is deliberate: the
                Hook Rate must explain how its numerator differs from the industry
                standard (3s → total plays). Here both numerator and denominator
                match Ads Manager exactly, so the formula only needs to be
                a hover away, and the short label keeps the column as wide
                as its neighbors.

                Keep it visible even when every row is empty (an account with only
                messaging campaigns). Showing or hiding the column as the period
                changes makes the table jump, and "—" already conveys the absence.
              */}
                <TableHead
                  className="text-right"
                  title={t("Page views ÷ link clicks")}
                >
                  {t("Connect rate")}
                </TableHead>
                <TableHead className="text-right">{t("Frequency")}</TableHead>
                <TableHead className="text-right">{t("CPC")}</TableHead>
                {/*
                The label deliberately names the numerator. The industry Hook Rate uses
                3-second plays, but that field WAS REMOVED in v22.0, leaving
                total plays, which yields a higher number. A column labeled simply
                "Hook Rate" would not match Ads Manager and would not explain
                why. With the numerator stated, the numbers are easy to reconcile.
              */}
                <TableHead className="text-right" title={t("Video plays ÷ impressions")}>
                  {t("Hook Rate")}
                  <span className="ml-1 font-normal text-muted-foreground">
                    {t("(plays)")}
                  </span>
                </TableHead>
                <TableHead className="text-right">{t("ThruPlays")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visibleRows.map((row) => {
                const displayLabel = rotuloDoIndicador(row.resultado.indicador);
                return (
                  <TableRow key={row.campanhaId}>
                    <TableCell className="sticky left-0 z-10 max-w-[9rem] bg-bg font-medium md:max-w-[22rem]">
                      <span
                        className="block max-w-[9rem] truncate md:max-w-[22rem]"
                        title={row.nome}
                      >
                        {row.nome}
                      </span>
                    </TableCell>
                    <TableCell>{currentState(row.status)}</TableCell>
                    <TableCell>{currentState(row.veiculacao)}</TableCell>
                    <TableCell className="whitespace-nowrap">{start(row.iniciadaEm)}</TableCell>
                    <TableCell className="text-right">
                      <NumberValue valor={row.resultado.valor} />
                      {/*
                      The metric label accompanies the number. "15" alone does not
                      say whether it counts conversations, sign-ups, or purchases. The table
                      mixes objectives, so the same column can mean something
                      different in adjacent rows.
                    */}
                      {displayLabel && (
                        <span className="block text-xs font-normal text-muted-foreground">
                          {t(displayLabel)}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      {money(row.resultado.custoPorResultado)}
                    </TableCell>
                    <TableCell className="text-right">{money(row.gasto)}</TableCell>
                    <TableCell className="text-right">
                      <NumberValue valor={row.impressoes} />
                    </TableCell>
                    <TableCell className="text-right">
                      <NumberValue valor={row.alcance} />
                    </TableCell>
                    <TableCell className="text-right">{money(row.cpm)}</TableCell>
                    <TableCell className="text-right">
                      <Percentage valor={row.ctr} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Percentage valor={row.connectRate} titulo={connectRateCaveat} />
                    </TableCell>
                    <TableCell className="text-right">
                      <NumberValue valor={row.frequencia} casas={2} />
                    </TableCell>
                    <TableCell className="text-right">{money(row.cpc)}</TableCell>
                    <TableCell className="text-right">
                      <Percentage valor={row.hookRate} />
                    </TableCell>
                    <TableCell className="text-right">
                      <NumberValue valor={row.thruPlays} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
