"use client";
import { format, type Locale } from "date-fns";
import { useT } from "@/hooks/i18n/useT";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { phoneForDisplay } from "@/lib/channels/phone-variants";
import { rotuloDoContato } from "@/lib/contacts/rotulo-do-contato";
import { normalizarLink, TIPOS_DE_LINK } from "@/lib/leads/links-de-contato";
import { ORIGEM_AGENDA_DO_CELULAR } from "@/lib/leads/origem-do-contato";
import { useCompararFichas, type FichaParaComparar } from "@/hooks/contacts/useCompararFichas";

interface Props {
  ids: [string, string];
  principalId?: string | null;
  onEscolherPrincipal?: (id: string) => void;
}

interface Item {
  texto: string;
  href?: string | null;
}

interface Row {
  rotulo: string;
  celulas: [Item[], Item[]];
}

function labelOfSource(source: string, t: (text: string) => string): string {
  switch (source) {
    case "manual":
      return t("Manual");
    case "whatsapp":
      return "WhatsApp";
    case "site":
      return t("Website (landing page)");
    case "nuvemshop":
      return "Nuvemshop";
    case "import_csv":
      return t("Imported (CSV)");
    case ORIGEM_AGENDA_DO_CELULAR:
      return t("Phone contacts");
    case "meta_ads":
      return t("Meta ad");
    case "google_ads":
      return t("Google ad");
    default:
      return source;
  }
}

function labelOfLink(typeLocal: string, t: (textLocal: string) => string): string {
  switch (typeLocal) {
    case "site":
      return t("Website");
    case "google_meu_negocio":
      return t("Google Business Profile");
    case "outro":
      return t("Other");
    default:
      return TIPOS_DE_LINK.find((x) => x.id === typeLocal)?.rotulo ?? typeLocal;
  }
}

function uniqueItems(values: (string | null | undefined)[]): string[] {
  const seenItems = new Set<string>();
  for (const v of values) {
    const clean = (v ?? "").trim();
    if (clean) seenItems.add(clean);
  }
  return [...seenItems];
}

function withLink(valuesLocal: string[]): Item[] {
  return valuesLocal.map((textLocal2) => ({ texto: textLocal2, href: normalizarLink(textLocal2) }));
}

function rowsOfComparison(
  [a, b]: [FichaParaComparar, FichaParaComparar],
  t: (textLocal3: string) => string,
  localeOfData: Locale,
): Row[] {
  const byRecord = (f: FichaParaComparar): Record<string, Item[]> => {
    const phone = uniqueItems([
      f.phone_number ? phoneForDisplay(f.phone_number) : null,
      ...f.prospeccao.telefones,
    ]);
    const email = uniqueItems([f.email, ...f.prospeccao.emails]);
    const maps = uniqueItems([f.maps_url, ...f.prospeccao.maps]);
    return {
      agenda: f.address_book_name ? [{ texto: f.address_book_name }] : [],
      telefone: phone.map((textLocal4) => ({ texto: textLocal4 })),
      email: email.map((textLocal5) => ({ texto: textLocal5 })),
      categoria: uniqueItems(f.prospeccao.categorias).map((textLocal6) => ({ texto: textLocal6 })),
      endereco: uniqueItems(f.prospeccao.enderecos).map((textLocal7) => ({ texto: textLocal7 })),
      site: withLink(uniqueItems(f.prospeccao.sites)),
      redes: withLink(uniqueItems(f.prospeccao.redes)),
      maps: maps.map((textLocal8) => ({ texto: textLocal8, href: normalizarLink(textLocal8) })),
      origem: f.source ? [{ texto: labelOfSource(f.source, t) }] : [],
      criada: [{ texto: format(new Date(f.created_at), "dd/MM/yyyy", { locale: localeOfData }) }],
      conversas: [{ texto: String(f.conversas) }],
      negocios: [{ texto: String(f.negocios) }],
      links: f.links.map((l) => {
        return { texto: `${labelOfLink(l.tipo, t)}: ${l.href}`, href: l.href };
      }),
    };
  };

  const of = byRecord(a);
  const db = byRecord(b);
  const definitions: { chave: string; rotulo: string; sempreMostra: boolean }[] = [
    { chave: "nome", rotulo: t("Name"), sempreMostra: true },
    { chave: "agenda", rotulo: t("Name in the phone's contacts"), sempreMostra: false },
    { chave: "telefone", rotulo: t("Phone"), sempreMostra: true },
    { chave: "email", rotulo: t("Email"), sempreMostra: true },
    { chave: "categoria", rotulo: t("Category"), sempreMostra: true },
    { chave: "endereco", rotulo: t("Address"), sempreMostra: true },
    { chave: "site", rotulo: t("Website"), sempreMostra: true },
    { chave: "redes", rotulo: t("Social media"), sempreMostra: true },
    { chave: "maps", rotulo: t("Maps link"), sempreMostra: true },
    { chave: "origem", rotulo: t("Record source"), sempreMostra: true },
    { chave: "criada", rotulo: t("Created on"), sempreMostra: true },
    { chave: "conversas", rotulo: t("Conversations"), sempreMostra: true },
    { chave: "negocios", rotulo: t("Deals"), sempreMostra: true },
    { chave: "links", rotulo: t("Record links"), sempreMostra: true },
  ];

  const rows: Row[] = [];
  for (const d of definitions) {
    const cellA = d.chave === "nome" ? [{ texto: rotuloDoContato(a, t) }] : of[d.chave]!;
    const cellB = d.chave === "nome" ? [{ texto: rotuloDoContato(b, t) }] : db[d.chave]!;
    if (!d.sempreMostra && cellA.length === 0 && cellB.length === 0) continue;
    rows.push({ rotulo: d.rotulo, celulas: [cellA, cellB] });
  }
  return rows;
}

function isEqual(cellALocal: Item[], cellBLocal: Item[]): boolean {
  if (cellALocal.length === 0 || cellBLocal.length === 0) return false;
  const textA = cellALocal.map((i) => i.texto).join("\n");
  const textB = cellBLocal.map((i) => i.texto).join("\n");
  return textA === textB;
}

function Values({ itens: items }: { itens: Item[] }) {
  if (items.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <>
      {items.map((item, i) => (
        <span key={`${item.texto}-${i}`} className="block break-words">
          {item.href ? (
            <a
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-2"
            >
              {item.texto}
            </a>
          ) : (
            item.texto
          )}
        </span>
      ))}
    </>
  );
}

export function ComparacaoDeFichas({ ids, principalId: primaryId, onEscolherPrincipal: onChoosePrimary }: Props) {
  const t = useT();
  const localeOfDataLocal = useLocaleDeData();
  const q = useCompararFichas(ids);

  if (q.isLoading) {
    return (
      <div className="space-y-2" aria-busy="true">
        <Skeleton className="h-6 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (q.isError || !q.data) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-error-fg">
        <span>{t("We couldn't load the records.")}</span>
        <Button size="sm" variant="outline" onClick={() => void q.refetch()}>
          {t("Try again")}
        </Button>
      </div>
    );
  }

  const records = q.data.data.contatos;
  if (records.length !== 2) return null;
  const [fa, fb] = records as [FichaParaComparar, FichaParaComparar];
  const names: [string, string] = [rotuloDoContato(fa, t), rotuloDoContato(fb, t)];
  const rowsLocal = rowsOfComparison([fa, fb], t, localeOfDataLocal);
  const selectable = Boolean(onChoosePrimary);
  const groupOfRadio = `principal-comparacao-${fa.id}-${fb.id}`;

  return (
    <div
      className="grid grid-cols-1 gap-x-3 gap-y-1 sm:grid-cols-[8.5rem_minmax(0,1fr)_minmax(0,1fr)]"
      data-testid="comparacao-de-fichas"
    >
      <div className="hidden sm:block" />
      {[fa, fb].map((f, i) => {
        const chosen = primaryId === f.id;
        return (
          <div key={f.id} className="min-w-0 border-b border-border pb-2">
            {selectable ? (
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name={groupOfRadio}
                  className="mt-1"
                  checked={chosen}
                  onChange={() => onChoosePrimary?.(f.id)}
                  aria-label={t("Keep this record")}
                />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{names[i]}</span>
                  <span className="block text-xs font-medium text-primary">
                    {chosen ? t("This one stays") : ""}
                  </span>
                </span>
              </label>
            ) : (
              <span className="block truncate font-medium">{names[i]}</span>
            )}
          </div>
        );
      })}

      {rowsLocal.map((row) => {
        const equal = isEqual(row.celulas[0], row.celulas[1]);
        return (
          <div key={row.rotulo} className="contents">
            <div className="pt-2 text-xs uppercase text-muted-foreground">
              {row.rotulo}
              {equal ? <span className="block normal-case">{t("same in both")}</span> : null}
            </div>
            {row.celulas.map((cell, i) => (
              <div
                key={i}
                className={`min-w-0 rounded-md px-2 py-1.5 text-sm ${equal ? "bg-muted/60" : ""}`}
              >
                <span className="mb-0.5 block truncate text-xs text-muted-foreground sm:hidden">
                  {names[i]}
                </span>
                <Values itens={cell} />
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}
