"use client";

import Link from "next/link";
import { useState } from "react";

import { EditableField, SourceBadge } from "@/components/admin/CampoDaInstalacao";
import { Card } from "@/components/ui/card";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { DiagnosticReason } from "@/lib/installation/catalogo";

import type { DisplayRow } from "./page";

interface Group {
  grupo: string;
  titulo: string;
  resumo: string;
  linhas: DisplayRow[];
  /** Where to find what is NOT configured here. */
  ponteiro?: { href: string; texto: string };
}

const SHORT_REASON: Record<DiagnosticReason, string> = {
  de_partida: "Required for the system to start",
  chave_mestra: "It's the key that protects the others",
  gravada_na_montagem: "Recorded when the program was built",
  pareada_com_conteiner: "Has a match in another program on the server",
  lida_no_boot_de_outro_processo: "Read by another program at startup",
};

function DiagnosticField({ linha: row, idioma }: { linha: DisplayRow; idioma: Idioma }) {
  const t = (s: string) => translate(s, idioma);
  const [open, setOpen] = useState(false);
  const { definicao: definition, estado: state } = row;

  return (
    <div className="space-y-2 border-t border-border/60 py-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium">{t(definition.rotulo)}</span>
        <SourceBadge fonte={state.fonte} idioma={idioma} />
      </div>
      <p className="text-sm text-text-muted">{t(definition.explicacao)}</p>

      {state.configurado && definition.natureza === "segredo" && (
        <p className="text-xs text-text-muted">
          {t("Saved, ending in")} ••••{state.last4 ?? ""}
        </p>
      )}

      {/*
        The why stays behind a click, not hidden: whoever only checks the state
        does not need to read; whoever wants to change it does, and the answer is here instead
        of in a forum. A text field would be worse than absence — it would accept input and do
        nothing.
      */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        // `py-1.5` is not aesthetic: without it, the touch target is under 24px
        // tall and becomes difficult to tap on a phone.
        className="inline-flex items-center py-1.5 text-xs font-medium text-text-muted underline underline-offset-2 hover:text-foreground"
      >
        {definition.motivo ? t(SHORT_REASON[definition.motivo]) : t("Can't be changed here")}
        {" · "}
        {open ? t("hide") : t("why?")}
      </button>

      {open && definition.comoTrocar && (
        <p className="rounded-md bg-muted/50 p-3 text-sm text-text-muted">
          {t(definition.comoTrocar)}
        </p>
      )}
    </div>
  );
}

export function SettingsDashboard({ grupos: groups, idioma }: { grupos: Group[]; idioma: Idioma }) {
  const t = (s: string) => translate(s, idioma);
  return (
    <div className="space-y-6">
      {groups.map((g) => (
        <Card key={g.grupo} className="p-5">
          <div className="mb-1">
            <h2 className="text-base font-semibold">{t(g.titulo)}</h2>
            <p className="text-sm text-text-muted">{t(g.resumo)}</p>
          </div>
          {g.ponteiro ? (
            <p className="mt-2 text-sm text-text-muted">
              <Link
                href={g.ponteiro.href}
                data-testid={`ponteiro-${g.grupo}`}
                className="font-medium text-text underline underline-offset-4"
              >
                {t(g.ponteiro.texto)}
              </Link>
            </p>
          ) : null}
          <div className="mt-3">
            {g.linhas.map((row) =>
              row.definicao.controle === "edita" ? (
                <EditableField key={row.definicao.chave} linha={row} idioma={idioma} />
              ) : (
                <DiagnosticField key={row.definicao.chave} linha={row} idioma={idioma} />
              ),
            )}
          </div>
        </Card>
      ))}
    </div>
  );
}
