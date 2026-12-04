"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BuscarEEscolher, mensagemDeErro, type Opcao } from "@/components/crm-b2b/BuscarEEscolher";
import { useT } from "@/hooks/i18n/useT";

interface State {
  person: { id: string; full_name: string; email: string | null } | null;
  companies: Array<{
    id: string;
    job_title: string | null;
    is_decision_maker: boolean;
    companies: { id: string; trade_name: string | null; legal_name: string | null } | null;
  }>;
}

function optionOfPerson(row: Record<string, unknown>): Opcao {
  return {
    id: row.id as string,
    titulo: row.full_name as string,
    detalhe:
      (Array.isArray(row.emails) ? (row.emails as string[]).join(" · ") : null) ||
      (row.email as string) ||
      null,
  };
}

export function PessoaDoContato({
  contactId,
  podeEditar: canEdit,
  podeCriarPessoa: canCreatePerson = false,
  nomeSugerido: nameSuggested = "",
}: {
  contactId: string;
  podeEditar: boolean;
  podeCriarPessoa?: boolean;
  nomeSugerido?: string;
}) {
  const t = useT();
  const [state, setState] = useState<State | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/v1/contacts/${contactId}/person`);
    const json = await res.json().catch(() => null);
    if (res.ok) setState(json.data as State);
  }, [contactId]);

  useEffect(() => {
    void load();
  }, [load]);

  async function enable(personId: string | null) {
    const res = await fetch(`/api/v1/contacts/${contactId}/person`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ person_id: personId }),
    });
    const failure = await mensagemDeErro(res, t("Couldn't save."));
    if (!failure) void load();
    return failure;
  }

  async function createPerson(name: string) {
    const res = await fetch("/api/v1/people", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ full_name: name }),
    });
    const failureLocal = await mensagemDeErro(res, t("Couldn't save."));
    if (failureLocal) return failureLocal;
    const json = await res.json().catch(() => null);
    const newId = json?.data?.id as string | undefined;
    if (!newId) return t("Couldn't save.");
    return enable(newId);
  }

  async function disable() {
    setError(null);
    const failureLocal2 = await enable(null);
    if (failureLocal2) setError(failureLocal2);
  }

  if (!state) return null;

  return (
    <Card className="space-y-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">{t("Person")}</h2>
        {canEdit ? (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
              {state.person ? t("Switch") : t("Link to a person")}
            </Button>
            {state.person ? (
              <Button size="sm" variant="ghost" onClick={() => void disable()}>
                {t("Unlink")}
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {state.person ? (
        <div className="space-y-1 text-sm">
          <Link href={`/app/people/${state.person.id}`} className="font-medium hover:underline">
            {state.person.full_name}
          </Link>
          {state.companies.length > 0 ? (
            <ul className="space-y-1 text-muted-foreground">
              {state.companies.map((l) => (
                <li key={l.id} className="flex flex-wrap items-center gap-2">
                  {l.companies ? (
                    <Link href={`/app/companies/${l.companies.id}`} className="hover:underline">
                      {l.companies.trade_name || l.companies.legal_name || l.companies.id}
                    </Link>
                  ) : null}
                  {l.job_title ? <span>· {l.job_title}</span> : null}
                  {l.is_decision_maker ? <Badge variant="secondary">{t("Decision maker")}</Badge> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">{t("No company link.")}</p>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t("This phone isn't linked to a person yet.")}
        </p>
      )}
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}

      <BuscarEEscolher
        aberto={open}
        onAbertoChange={setOpen}
        titulo={t("Link to a person")}
        endpoint="/api/v1/people"
        mapear={optionOfPerson}
        ocultar={state.person ? [state.person.id] : []}
        placeholder={t("Search person by name or email")}
        buscaInicial={state.person ? "" : nameSuggested}
        rotuloConfirmar={t("Link")}
        onConfirmar={(p) => enable(p.id)}
        criarNovo={
          canCreatePerson ? { rotulo: t("Create new person"), acao: createPerson } : undefined
        }
      />
    </Card>
  );
}
