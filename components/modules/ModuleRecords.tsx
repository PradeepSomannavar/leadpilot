"use client";

import { useEffect, useState } from "react";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { useIdioma } from "@/lib/i18n/LanguageProvider";


type Type = "texto" | "texto_longo" | "inteiro" | "booleano" | "data" | "data_hora" | "dinheiro";
interface Field {
  slug: string;
  tipo: Type;
}
interface Response {
  rotulo: Record<string, string>;
  campos: Field[];
  fichas: Record<string, unknown>[];
}

function valueOfField(record: Record<string, unknown>, field: Field, language: string): string {
  if (field.tipo === "dinheiro") {
    const cents = record[`${field.slug}_cents`];
    if (typeof cents !== "number") return "—";
    const currencyLocal = String(record[`${field.slug}_moeda`] ?? "BRL");
    return new Intl.NumberFormat(language, { style: "currency", currency: currencyLocal }).format(cents / 100);
  }
  const raw = record[field.slug];
  if (raw === null || raw === undefined || raw === "") return "—";
  if (field.tipo === "booleano") return raw ? "Yes" : "No";
  if (field.tipo === "data" || field.tipo === "data_hora") {
    const d = new Date(String(raw));
    return Number.isNaN(d.getTime()) ? String(raw) : d.toLocaleDateString(language);
  }
  return String(raw);
}

function labelOfField(slug: string): string {
  const s = slug.replaceAll("_", " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function ModuleRecords({
  modulo: module,
  objeto: object,
  contatoId: contactId,
}: {
  modulo: string;
  objeto: string;
  contatoId: string;
}) {
  const t = useT();
  const languageLocal = useIdioma();
  const [dataLocal, setData] = useState<Response | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const url = `/api/v1/modules/${encodeURIComponent(module)}/${encodeURIComponent(object)}?contato=${encodeURIComponent(contactId)}`;
    void (async () => {
      try {
        const r = await fetch(url);
        if (r.status === 404) return;
        const body = (await r.json()) as { data?: Response };
        if (!live) return;
        if (!r.ok || !body.data) {
          setFailed(true);
          return;
        }
        setData(body.data);
      } catch {
        if (live) setFailed(true);
      }
    })();
    return () => {
      live = false;
    };
  }, [module, object, contactId]);

  if (failed) {
    return (
      <Card>
        <CardContent className="py-4 text-sm text-muted-foreground">
          {t("We couldn't load what this module stores. The rest of the record works normally.")}
        </CardContent>
      </Card>
    );
  }

  if (!dataLocal) return null;

  if (dataLocal.fichas.length === 0) return null;

  const title = dataLocal.rotulo[languageLocal] ?? dataLocal.rotulo["pt-BR"] ?? module;

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        {dataLocal.fichas.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("Nothing stored here yet.")}</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                {dataLocal.campos.map((c) => (
                  <th key={c.slug} className="pb-1 pr-4 font-medium">
                    {labelOfField(c.slug)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dataLocal.fichas.map((f) => (
                <tr key={String(f.id)} className="border-t">
                  {dataLocal.campos.map((c) => (
                    <td key={c.slug} className="py-1 pr-4">
                      {valueOfField(f, c, languageLocal)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}
