"use client";

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useCatalogoCompleto } from "@/hooks/external-db/useCatalogoCompleto";
import { catalogoExternoQueryKey } from "@/hooks/external-db/useCatalogoExterno";
import { conexoesExternasQueryKey } from "@/hooks/external-db/useConexoesExternas";
import { fontesQueryKey, salvarFontes, useFontesDaConexao } from "@/hooks/external-db/useFontesDaConexao";
import { useT } from "@/hooks/i18n/useT";
import { MAX_DESCRICAO, type Fonte } from "@/lib/external-db/fontes";
import {
  alternarColuna,
  alternarTabela,
  contarLiberadas,
  definirDescricao,
  desmarcarVisiveis,
  filtrarCatalogo,
  fontesNaoEncontradas,
  indiceDaFonte,
  listaValida,
  marcarVisiveis,
  rascunhoMudou,
  tabelaSemColunaDoCliente,
  usarColunasMarcadas,
  usarTodasAsColunas,
  type TabelaDoCatalogo,
} from "@/lib/external-db/painel-de-fontes";
import type { ModoDeFontes } from "@/lib/external-db/types";
import { CaretDown, CaretRight, CircleNotch } from "@/lib/ui/icons";

interface Props {
  connectionId: string;
  /** Só o administrador edita; os demais só leem. */
  canWrite: boolean;
  /** Coluna que identifica o cliente nas conversas (#2280), ou null. */
  colunaDoCliente: string | null;
  /** Abre já expandido (conexão nova ou lista vazia). */
  abertoInicial: boolean;
}

type Rascunho = { modo: ModoDeFontes; fontes: Fonte[] };

function textoDeContagem(t: (s: string) => string, n: number): string {
  return n === 1 ? t("1 table allowed") : `${n} ${t("tables allowed")}`;
}

function ResumoDoCabecalho({ guardado, carregando, erro }: { guardado: Rascunho | null; carregando: boolean; erro: boolean }) {
  const t = useT();
  if (carregando) return null;
  if (erro || !guardado) return <Badge variant="error">{t("We couldn't read the list")}</Badge>;
  if (guardado.modo === "all") return <Badge variant="warning">{t("Everything allowed")}</Badge>;
  if (guardado.fontes.length === 0) return <Badge variant="warning">{t("Nothing allowed")}</Badge>;
  return <Badge variant="success">{textoDeContagem(t, guardado.fontes.length)}</Badge>;
}

function ListaSomenteLeitura({ guardado }: { guardado: Rascunho | null }) {
  const t = useT();
  if (!guardado) return null;
  if (guardado.modo === "all") {
    return <p className="text-sm">{t("Everything allowed: the assistant sees everything the database user sees.")}</p>;
  }
  if (guardado.fontes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("No table allowed yet. Only whoever manages the organization can choose.")}
      </p>
    );
  }
  return (
    <ul className="space-y-1 text-sm">
      {guardado.fontes.map((f) => (
        <li key={`${f.schema}.${f.tabela}`}>
          <span className="font-medium">
            {f.schema}.{f.tabela}
          </span>
          {f.descricao ? <span className="text-muted-foreground"> — {f.descricao}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function DetalheDaFonte({
  fonte,
  tabela,
  colunaDoCliente,
  aplicar,
}: {
  fonte: Fonte;
  tabela: TabelaDoCatalogo;
  colunaDoCliente: string | null;
  aplicar: (f: (lista: Fonte[]) => Fonte[]) => void;
}) {
  const t = useT();
  const todas = tabela.colunas.map((c) => c.nome);
  const todasEFuturas = fonte.colunas === null;
  const marcadas = new Set(fonte.colunas ?? todas);
  const nomeDoGrupo = `colunas-${tabela.schema}.${tabela.nome}`;
  return (
    <div className="space-y-3 border-t bg-muted/30 px-3 py-3 text-sm">
      <label className="block space-y-1">
        <span className="text-xs font-medium">{t("Description for the assistant (optional)")}</span>
        <Input
          value={fonte.descricao}
          maxLength={MAX_DESCRICAO}
          placeholder={t("E.g.: customer orders, with status and amount")}
          onChange={(e) => aplicar((l) => definirDescricao(l, tabela.schema, tabela.nome, e.target.value))}
        />
        <span className="text-xs text-muted-foreground">
          {fonte.descricao.length}/{MAX_DESCRICAO}
        </span>
      </label>

      {colunaDoCliente !== null && tabelaSemColunaDoCliente(tabela, colunaDoCliente) && (
        <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
          {t("This table doesn't have the column that identifies the customer:")} <code>{colunaDoCliente}</code>.{" "}
          {t("In conversations, the assistant can't query it.")}
        </p>
      )}

      <fieldset className="space-y-2">
        <legend className="text-xs font-medium">{t("Columns the assistant can read")}</legend>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name={nomeDoGrupo}
            className="mt-1 h-4 w-4 shrink-0 accent-primary"
            checked={!todasEFuturas}
            onChange={() => aplicar((l) => usarColunasMarcadas(l, tabela, colunaDoCliente))}
          />
          <span>{t("Only the checked columns (recommended)")}</span>
        </label>
        <label className="flex items-start gap-2">
          <input
            type="radio"
            name={nomeDoGrupo}
            className="mt-1 h-4 w-4 shrink-0 accent-primary"
            checked={todasEFuturas}
            onChange={() => aplicar((l) => usarTodasAsColunas(l, tabela.schema, tabela.nome))}
          />
          <span>{t("All, including those created later")}</span>
        </label>
        {todasEFuturas ? (
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
            {t("A new column (for example, a password) would start being read without anyone checking it.")}
          </p>
        ) : (
          <ul className="grid gap-1 sm:grid-cols-2">
            {todas.map((coluna) => {
              const ehDoCliente = coluna === colunaDoCliente;
              const marcada = marcadas.has(coluna);
              return (
                <li key={coluna}>
                  <label className="flex items-center gap-2" title={ehDoCliente ? t("Column that identifies the customer: must stay allowed") : undefined}>
                    <input
                      type="checkbox"
                      className="h-4 w-4 shrink-0 rounded-md border-border accent-primary"
                      checked={marcada}
                      disabled={ehDoCliente || (marcada && marcadas.size <= 1)}
                      onChange={() => aplicar((l) => alternarColuna(l, tabela, coluna, colunaDoCliente))}
                      aria-label={coluna}
                    />
                    <span className="truncate font-mono text-xs">{coluna}</span>
                  </label>
                </li>
              );
            })}
          </ul>
        )}
      </fieldset>
    </div>
  );
}

export function PainelDeFontes({ connectionId, canWrite, colunaDoCliente, abertoInicial }: Props) {
  const t = useT();
  const qc = useQueryClient();
  const salvas = useFontesDaConexao(connectionId);
  const [aberto, setAberto] = useState(abertoInicial);
  const catalogo = useCatalogoCompleto(connectionId, { enabled: canWrite && aberto });
  const [alteracoes, setAlteracoes] = useState<Rascunho | null>(null);
  const [busca, setBusca] = useState("");
  const [soViews, setSoViews] = useState(false);
  const [expandida, setExpandida] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  const guardado: Rascunho | null = salvas.data
    ? { modo: salvas.data.source_mode, fontes: salvas.data.sources }
    : null;
  const atual = alteracoes ?? guardado;
  const tabelas = useMemo<TabelaDoCatalogo[]>(() => catalogo.data ?? [], [catalogo.data]);
  const visiveis = useMemo(() => filtrarCatalogo(tabelas, { busca, soViews }), [tabelas, busca, soViews]);
  const porSchema = useMemo(() => {
    const mapa = new Map<string, typeof visiveis>();
    for (const tabela of visiveis) {
      const lista = mapa.get(tabela.schema);
      if (lista) lista.push(tabela);
      else mapa.set(tabela.schema, [tabela]);
    }
    return [...mapa.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [visiveis]);

  const mudou = guardado !== null && atual !== null && rascunhoMudou(guardado, atual);
  const podeSalvar = canWrite && mudou && atual !== null && listaValida(atual.fontes) && !salvando;

  function editar(proximo: Partial<Rascunho>) {
    if (!atual) return;
    setAlteracoes({ ...atual, ...proximo });
  }

  function aplicar(f: (lista: Fonte[]) => Fonte[]) {
    if (!atual) return;
    editar({ fontes: f(atual.fontes) });
  }

  async function salvar() {
    if (!atual) return;
    setSalvando(true);
    try {
      const resposta = await salvarFontes(connectionId, { source_mode: atual.modo, sources: atual.fontes });
      qc.setQueryData(fontesQueryKey(connectionId), resposta);
      setAlteracoes(null);
      toast.success(t("List saved. The assistant is already using the new list."));
      await Promise.all([
        qc.invalidateQueries({ queryKey: conexoesExternasQueryKey }),
        qc.invalidateQueries({ queryKey: catalogoExternoQueryKey(connectionId) }),
      ]);
    } catch (err) {
      showApiError(err);
    } finally {
      setSalvando(false);
    }
  }

  const sumidas = atual && catalogo.isSuccess ? fontesNaoEncontradas(atual.fontes, tabelas) : [];
  const contagem = atual && catalogo.isSuccess ? contarLiberadas(atual.fontes, tabelas) : null;

  return (
    <Card id="fontes" className="overflow-hidden p-0">
      <button
        type="button"
        aria-expanded={aberto}
        onClick={() => setAberto((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <span className="flex items-center gap-2">
          {aberto ? <CaretDown size={14} aria-hidden /> : <CaretRight size={14} aria-hidden />}
          <span className="font-medium">{t("What the assistant can see")}</span>
        </span>
        <ResumoDoCabecalho guardado={guardado} carregando={salvas.isLoading} erro={salvas.isError} />
      </button>

      {aberto && (
        <div className="space-y-4 border-t p-4">
          {!canWrite && (
            <>
              <p className="text-sm text-muted-foreground">{t("Only whoever manages the organization changes this list.")}</p>
              <ListaSomenteLeitura guardado={guardado} />
            </>
          )}

          {canWrite && salvas.isLoading && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <CircleNotch size={16} className="animate-spin" aria-hidden /> {t("Reading the list…")}
            </div>
          )}

          {canWrite && atual && (
            <>
              <p className="text-sm text-muted-foreground">
                {t("Check the tables the assistant can query in this database. Whatever isn't checked, it doesn't see.")}
              </p>

              <fieldset className="space-y-2">
                <legend className="sr-only">{t("Mode")}</legend>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name={`modo-${connectionId}`}
                    className="mt-1 h-4 w-4 shrink-0 accent-primary"
                    checked={atual.modo === "list"}
                    onChange={() => editar({ modo: "list" })}
                  />
                  <span>{t("Only what I check (recommended)")}</span>
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="radio"
                    name={`modo-${connectionId}`}
                    className="mt-1 h-4 w-4 shrink-0 accent-primary"
                    checked={atual.modo === "all"}
                    onChange={() => editar({ modo: "all" })}
                  />
                  <span>{t("Everything the database user sees")}</span>
                </label>
              </fieldset>

              {atual.modo === "all" && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                  <p className="font-medium">
                    {t("The assistant sees all the tables the database user sees.")}
                  </p>
                  <p className="mt-1 text-xs">
                    {t("If there's sensitive data (passwords, keys), create a read user in the database with only what it needs, or go back to \"Only what I check\".")}
                  </p>
                </div>
              )}

              {atual.modo === "list" && guardado !== null && guardado.modo === "list" && guardado.fontes.length === 0 && (
                <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                  {t("You still need to choose what the assistant can read. Until then, it doesn't see anything in this database.")}
                </div>
              )}

              {atual.modo === "list" && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Input
                      className="h-8 w-64"
                      value={busca}
                      placeholder={t("Search table or view")}
                      aria-label={t("Search table or view")}
                      onChange={(e) => setBusca(e.target.value)}
                    />
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        className="h-4 w-4 rounded-md border-border accent-primary"
                        checked={soViews}
                        onChange={(e) => setSoViews(e.target.checked)}
                      />
                      {t("Views only")}
                    </label>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={visiveis.length === 0}
                      onClick={() => {
                        const r = marcarVisiveis(atual.fontes, visiveis, colunaDoCliente);
                        editar({ fontes: r.lista });
                        if (r.cortadas > 0) {
                          toast.info(t("Some tables weren't checked (limit of 200 sources, or table without columns)."));
                        }
                      }}
                    >
                      {t("Check all visible")}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={visiveis.length === 0}
                      onClick={() => editar({ fontes: desmarcarVisiveis(atual.fontes, visiveis) })}
                    >
                      {t("Uncheck visible")}
                    </Button>
                    {contagem && (
                      <span className="ml-auto text-sm text-muted-foreground">
                        {contagem.liberadas} / {contagem.total} {t("allowed")}
                      </span>
                    )}
                  </div>

                  {catalogo.isLoading && (
                    <div className="flex items-center gap-2 text-sm text-muted-foreground">
                      <CircleNotch size={16} className="animate-spin" aria-hidden /> {t("Reading the catalog…")}
                    </div>
                  )}

                  {catalogo.isError && (
                    <div className="flex flex-wrap items-center gap-2 text-sm text-destructive">
                      <span>{t("We couldn't read the database catalog right now. Check the connection and try again.")}</span>
                      <Button type="button" variant="outline" size="sm" onClick={() => catalogo.refetch()}>
                        {t("Try again")}
                      </Button>
                    </div>
                  )}

                  {catalogo.isSuccess && tabelas.length === 0 && (
                    <p className="text-sm text-muted-foreground">{t("This database has no visible tables.")}</p>
                  )}

                  <div className="max-h-[420px] space-y-3 overflow-y-auto">
                    {porSchema.map(([schema, lista]) => (
                      <div key={schema}>
                        <p className="px-1 py-1 text-xs font-semibold uppercase text-muted-foreground">{schema}</p>
                        <ul className="space-y-1">
                          {lista.map((tabela) => {
                            const nomeCompleto = `${tabela.schema}.${tabela.nome}`;
                            const idx = indiceDaFonte(atual.fontes, tabela.schema, tabela.nome);
                            const fonte = idx >= 0 ? atual.fontes[idx] : undefined;
                            return (
                              <li key={nomeCompleto} className="rounded-md border">
                                <div className="flex items-center gap-2 px-2 py-1.5">
                                  <input
                                    type="checkbox"
                                    className="h-4 w-4 shrink-0 rounded-md border-border accent-primary"
                                    checked={fonte !== undefined}
                                    onChange={() => aplicar((l) => alternarTabela(l, tabela, colunaDoCliente))}
                                    aria-label={`${t("Release")} ${nomeCompleto}`}
                                  />
                                  <span className="min-w-0 flex-1 truncate text-sm">{tabela.nome}</span>
                                  {tabela.tipo === "view" && <Badge variant="neutral">{t("view")}</Badge>}
                                  {fonte !== undefined && (
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      aria-expanded={expandida === nomeCompleto}
                                      onClick={() => setExpandida(expandida === nomeCompleto ? null : nomeCompleto)}
                                    >
                                      {t("Details")}
                                    </Button>
                                  )}
                                </div>
                                {fonte !== undefined && expandida === nomeCompleto && (
                                  <DetalheDaFonte
                                    fonte={fonte}
                                    tabela={tabela}
                                    colunaDoCliente={colunaDoCliente}
                                    aplicar={aplicar}
                                  />
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}
                  </div>

                  {sumidas.length > 0 && (
                    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                      <p className="text-sm font-medium">{t("Checked, but not found in the database")}</p>
                      <ul className="space-y-1">
                        {sumidas.map((f) => (
                          <li key={`${f.schema}.${f.tabela}`} className="flex items-center justify-between gap-2 text-sm">
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="truncate">
                                {f.schema}.{f.tabela}
                              </span>
                              <Badge variant="warning">{t("not found in the database")}</Badge>
                            </span>
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                editar({
                                  fontes: atual.fontes.filter((x) => !(x.schema === f.schema && x.tabela === f.tabela)),
                                })
                              }
                            >
                              {t("Remove from the list")}
                            </Button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <span className="text-xs text-muted-foreground">{mudou ? t("Unsaved changes") : ""}</span>
                <div className="flex gap-2">
                  <Button type="button" variant="ghost" size="sm" disabled={!mudou || salvando} onClick={() => setAlteracoes(null)}>
                    {t("Discard changes")}
                  </Button>
                  <Button type="button" size="sm" disabled={!podeSalvar} onClick={salvar}>
                    {salvando ? t("Saving…") : t("Save")}
                  </Button>
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}
