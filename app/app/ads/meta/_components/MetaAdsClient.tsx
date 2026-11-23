"use client";

import { useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/hooks/i18n/useT";
import { useMetaAdAccounts, useMetaCampaigns } from "@/hooks/ads/useMetaAds";
import { ApiError } from "@/lib/api/types";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import type { Idioma } from "@/lib/i18n/idiomas";

import { TabelaDeCampanhas } from "./TabelaDeCampanhas";

/** Main screen: choose an account, choose a period, refresh, and read. */

const MESSAGE_BY_CODE: Record<string, string> = {
  ads_token_invalido:
    "The platform rejected the access token — it expired or was revoked. Generate a new one in Settings › Meta Ads.",
  ads_permissao_insuficiente:
    "The token doesn't have ad read permission (ads_read), or it can't reach this account. Regenerate the token on Meta for Developers with that permission checked.",
  ads_limite_de_chamadas:
    "The platform rate-limited the calls due to too many requests. Wait a few minutes before refreshing again.",
  ads_campo_invalido:
    "The platform rejected a field in this query. This is a system issue, not your account's — let whoever maintains the installation know.",
  ads_sem_conexao: "No ad account connected.",
  ads_cifra_indisponivel:
    "The installation's encryption key isn't available, so the saved token can't be read. This is a server configuration issue.",
  upstream_unavailable: "I couldn't reach the platform right now. Try refreshing again shortly.",
  forbidden_role: "Your role doesn't allow you to view ad data.",
};

/** Platform `account_status` → Portuguese. */
const ACCOUNT_STATUS: Record<number, string> = {
  1: "",
  2: "desativada",
  3: "billing issue",
  7: "under risk review",
  8: "awaiting payment",
  9: "in grace period",
  100: "closure pending",
  101: "encerrada",
};

function asDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Yesterday, never today. The current day is incomplete and the platform is still reprocessing it. */
function yesterday(): Date {
  return new Date(Date.now() - 24 * 60 * 60 * 1000);
}

function daysAgo(days: number): { de: string; ate: string } {
  const end = yesterday();
  const start = new Date(end.getTime() - (days - 1) * 24 * 60 * 60 * 1000);
  return { de: asDate(start), ate: asDate(end) };
}

const CUSTOM = "personalizado";

interface Props {
  contaPadrao: string | null;
  idioma: Idioma;
}

export function MetaAdsClient({ contaPadrao: defaultAccount }: Props) {
  const t = useT();
  // The "read at" timestamp is a DATE and follows the reader's locale. Hardcoding
  // "pt-BR" would leave a Spanish screen with a Portuguese timestamp.
  const languageTag = useTagDeIdioma();

  const [account, setAccount] = useState<string | null>(defaultAccount);
  const [preset, setPreset] = useState<string>("7");
  const [interval, setInterval] = useState(() => daysAgo(7));

  const accounts = useMetaAdAccounts(true);

  // `?? []` needs its own `useMemo`: each render would otherwise create a
  // NEW array, changing the dependency below and defeating memoization …
  const accountList = useMemo(() => accounts.data?.data.contas ?? [], [accounts.data]);

  // The effective account: the selected account, the saved default, or the first ACTIVE
  // account in the list.
  const effectiveAccount = useMemo(() => {
    if (account) return account;
    if (defaultAccount) return defaultAccount;
    const isActive = accountList.find((c) => c.status === 1);
    return isActive?.id ?? accountList[0]?.id ?? null;
  }, [account, defaultAccount, accountList]);

  const currency = accountList.find((c) => c.id === effectiveAccount)?.moeda ?? "BRL";

  const campaigns = useMetaCampaigns({
    contaId: effectiveAccount,
    de: interval.de,
    ate: interval.ate,
  });

  function changePreset(inputValue: string) {
    setPreset(inputValue);
    if (inputValue !== CUSTOM) setInterval(daysAgo(Number(inputValue)));
  }

  function errorMessage(viewError: unknown): string {
    if (viewError instanceof ApiError) {
      return t(MESSAGE_BY_CODE[viewError.code] ?? "I couldn't load the data right now.");
    }
    return t("I couldn't load the data right now.");
  }

  const viewError = accounts.error ?? campaigns.error;
  const loading = accounts.isLoading || campaigns.isFetching;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="conta">{t("Ad account")}</Label>
          <Select
            value={effectiveAccount ?? ""}
            onValueChange={setAccount}
            disabled={accountList.length === 0}
          >
            <SelectTrigger id="conta" className="w-72">
              <SelectValue placeholder={t("Loading…")} />
            </SelectTrigger>
            <SelectContent>
              {accountList.map((c) => {
                const notice = ACCOUNT_STATUS[c.status];
                return (
                  <SelectItem key={c.id} value={c.id}>
                    {c.nome}
                    {notice ? ` — ${t(notice)}` : ""}
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-col gap-1.5">
          <Label htmlFor="periodo">{t("Period")}</Label>
          <Select value={preset} onValueChange={changePreset}>
            <SelectTrigger id="periodo" className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="7">{t("Last 7 days")}</SelectItem>
              <SelectItem value="14">{t("Last 14 days")}</SelectItem>
              <SelectItem value="30">{t("Last 30 days")}</SelectItem>
              <SelectItem value="90">{t("Last 90 days")}</SelectItem>
              <SelectItem value={CUSTOM}>{t("Custom")}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {preset === CUSTOM && (
          <>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="de">{t("Of")}</Label>
              <Input
                id="de"
                type="date"
                className="w-40"
                value={interval.de}
                max={interval.ate}
                onChange={(e) => setInterval((i) => ({ ...i, de: e.target.value }))}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ate">{t("Until")}</Label>
              <Input
                id="ate"
                type="date"
                className="w-40"
                value={interval.ate}
                min={interval.de}
                max={asDate(yesterday())}
                onChange={(e) => setInterval((i) => ({ ...i, ate: e.target.value }))}
              />
            </div>
          </>
        )}

        {/*
          `disabled` while fetching is not cosmetic: each click costs 2 calls
          to the platform (campaigns + insights), and the account being checked has
          `development_access`, with a tight quota. Leaving the button enabled while
          fetching invites repeated clicks that trigger rate limiting.
        */}
        <Button onClick={() => campaigns.refetch()} disabled={loading || !effectiveAccount}>
          {loading ? t("Refreshing…") : t("Refresh")}
        </Button>
      </div>

      {viewError && (
        <div
          role="alert"
          className="rounded-md border border-red-500/40 bg-red-500/10 p-4 text-sm"
        >
          <p className="font-medium">{errorMessage(viewError)}</p>
          {viewError instanceof ApiError && (
            // Include the request ID: it ties this screen to the server log
            // when someone needs to investigate.
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Code")}: {viewError.code} · {t("Request")}: {viewError.requestId}
            </p>
          )}
        </div>
      )}

      {campaigns.data && !viewError && (
        <>
          <TabelaDeCampanhas
            linhas={campaigns.data.data.campanhas}
            moeda={currency}
            avisos={campaigns.data.data.avisos}
          />
          {/*
            Without a timestamp, a table that failed to refresh looks
            identical to one that just refreshed, even though the screen
            promises current numbers.
          */}
          <p className="text-xs text-muted-foreground">
            {t("Period")}: {interval.de} {t("at")} {interval.ate} · {t("checked on")}{" "}
            {new Date(campaigns.data.data.lido_em).toLocaleString(languageTag)}
          </p>
        </>
      )}

      {campaigns.isLoading && !viewError && (
        <p className="text-sm text-muted-foreground">{t("Loading campaigns…")}</p>
      )}
    </div>
  );
}
