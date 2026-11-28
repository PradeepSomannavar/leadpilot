"use client";
import * as React from "react";
import Link from "next/link";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import {
  type CredentialRow,
  type Provider,
  credentialStatus,
} from "@/hooks/ai/useCredentials";

interface Props {
  provider: Provider;
  credentials: CredentialRow[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
  id?: string;
/** Does the installation have a key for this provider in `.env`? */
  instalacaoTemChave?: boolean;
}

export const STATUS_LABEL: Record<ReturnType<typeof credentialStatus>, string> = {
  validated: "validated",
  validating: "validating",
  unvalidated: "not validated",
  invalid: "invalid",
  inactive: "inactive",
};

/** The value representing "the key provided with the installation". */
export const CHAVE_DA_INSTALACAO = "__instalacao__";

export function CredentialPicker({
  provider,
  credentials,
  value,
  onChange,
  disabled,
  id,
  instalacaoTemChave: installationHasKey = false,
}: Props) {
  const t = useT();
  const filtered = credentials.filter((c) => c.provider === provider);
// With neither source available there is nothing to choose — that is when the shortcut
  // to add a credential needs to appear.
  const noOption = filtered.length === 0 && !installationHasKey;

  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{t("Access key")}</Label>
      <Select value={value || undefined} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id}>
          <SelectValue placeholder={t("Choose a key")} />
        </SelectTrigger>
        <SelectContent>
          {/*
            The `.env` key is the product's MOST COMMON case — kit users paste
            the key into the terminal and never open Credentials. The
            runtime has always supported it; only this screen prevented selection,
            leaving the owner unable to save anything in the editor.
          */}
          {installationHasKey ? (
            <SelectItem value={CHAVE_DA_INSTALACAO}>
              {t("This installation's key")} ({provider})
            </SelectItem>
          ) : null}
          {filtered.map((c) => {
            const st = credentialStatus(c);
            return (
              <SelectItem key={c.id} value={c.id}>
                {c.label} · …{c.api_key_last4 ?? "????"} · {t(STATUS_LABEL[st])}
              </SelectItem>
            );
          })}
          {noOption ? (
            <SelectItem value="__none__" disabled>
              {t("No credential")} {provider} {t("added")}
            </SelectItem>
          ) : null}
        </SelectContent>
      </Select>
      {noOption ? (
        <p className="text-xs text-muted-foreground">
          <Link
            href="/app/ai/credentials"
            className="font-medium text-foreground underline underline-offset-4"
          >
            {t("Register credential")} {provider}
          </Link>{" "}
          {t("in the Credentials tab.")}
        </p>
      ) : null}
    </div>
  );
}

export function findCredential(credentials: CredentialRow[], id: string): CredentialRow | null {
  return credentials.find((c) => c.id === id) ?? null;
}
