"use client";

/**
 * O painel da tela de Tags: a lista do vocabulário com o PESO de cada etiqueta e
 * as operações — renomear, juntar, excluir (issue #852, fatia S4) e a cor …
 */
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { invalidarCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { cn } from "@/lib/utils";
import { PALETA_DE_ETIQUETAS, NOME_DO_TOM, normalizarCorDeEtiqueta } from "@/lib/tags/cor-da-etiqueta";
import { translate } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { AcaoDeVocabulario, LinhaDeVocabulario } from "@/lib/schemas/tags";

/** O TETO DA LISTA, e por que ele é declarado aqui. */
const TETO_DA_LISTA = 500;

/**
 * O NOME DE CADA TOM DA PALETA mora em `@/lib/tags/cor-da-etiqueta` desde a
 * #2718 — junto da paleta, que o seletor de criação também usa.
 */

/**
 * ONDE O NOME DE UMA ETIQUETA ESTÁ EM CACHE no cliente — e por isso precisa ser
 * relido depois de renomear, juntar ou excluir. Prefixos:
 */
export const CHAVES_COM_NOME_DE_ETIQUETA = [
  ["conversations"],
  ["conversation"],
  ["conversation-tag-vocabulary"],
  ["contacts"],
  ["contact"],
  ["contact-tag-vocabulary"],
  ["board"],
] as const;

const DESTINO_INEXISTENTE =
  "That tag doesn't exist. Merge only moves into a tag that already exists; to give it a new name, use Rename.";

/** Cada recusa do servidor vira uma frase que diz O QUE FAZER. */
const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Check the tag, the new name, and the color.",
  forbidden: "Only a manager or organization admin can change tags.",
  unauthenticated: "Your session expired. Sign in again.",
  mfa_required: "Confirm your second factor to change tags.",
  forbidden_tenant: "You're not in any active organization.",
  destino_inexistente: DESTINO_INEXISTENTE,
};

export function PainelDeTags({ tags, idioma, paginado = false }: { tags: LinhaDeVocabulario[]; idioma: Idioma; paginado?: boolean }) {
  const t = (texto: string) => translate(texto, idioma);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [alvo, setAlvo] = useState<LinhaDeVocabulario | null>(null);
  const [acao, setAcao] = useState<AcaoDeVocabulario>("renomear");
  const [destino, setDestino] = useState("");
  const [cor, setCor] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const destinos = useMemo(
    () => tags.filter((linha) => linha.tag.toLowerCase() !== alvo?.tag.toLowerCase()),
    [tags, alvo],
  );

  /** O nome digitado já É uma etiqueta desta organização (issue #2801). */
  const nomeDigitado = destino.trim().toLowerCase();
  // #2855 — com a lista paginada, o nome pode estar em OUTRA página: pergunta ao
  // servidor pela mesma busca da tela (curado + em uso + regras).
  const { data: achadasNoServidor } = useQuery({
    queryKey: ["tags-vocabulario-busca", nomeDigitado],
    enabled: paginado && nomeDigitado.length > 0 && (acao === "renomear" || acao === "juntar"),
    staleTime: 30_000,
    queryFn: async ({ signal }): Promise<LinhaDeVocabulario[]> => {
      const resposta = await fetch(
        "/api/v1/tags/vocabulario?busca=" + encodeURIComponent(destino.trim()),
        { signal },
      );
      if (!resposta.ok) throw new Error(`busca_do_destino_${resposta.status}`);
      return ((await resposta.json()) as { data?: LinhaDeVocabulario[] }).data ?? [];
    },
  });
  const outraEtiqueta = (linha: LinhaDeVocabulario) =>
    linha.tag.toLowerCase() === nomeDigitado && linha.tag.toLowerCase() !== alvo?.tag.toLowerCase();
  const nomeJaExiste =
    nomeDigitado.length > 0 &&
    (destinos.some(outraEtiqueta) || (achadasNoServidor ?? []).some(outraEtiqueta));
  const destinoJaExiste = acao === "renomear" && nomeJaExiste;
  // Só acusa depois que o servidor respondeu: enquanto a busca corre, não há
  // como saber, e o servidor recusa de novo no POST (`destino_inexistente`).
  const destinoDaJuncaoInexistente =
    paginado && acao === "juntar" && achadasNoServidor !== undefined && nomeDigitado.length > 0 && !nomeJaExiste;

  function abrir(linha: LinhaDeVocabulario, qual: AcaoDeVocabulario) {
    setAlvo(linha);
    setAcao(qual);
    setDestino("");
    // A cor já vem do servidor (`linha.cor`): a fileira abre com a escolha atual
    // marcada.
    setCor(qual === "definir_cor" ? normalizarCorDeEtiqueta(linha.cor) : null);
  }

  async function enviar() {
    if (!alvo) return;
    setOcupado(true);
    try {
      const resposta = await fetch("/api/v1/tags/vocabulario", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // `cor` só viaja na ação que fala dela: o servidor recusa o campo nas
        // outras (`cor_invalida_para_acao`), e mandar sempre faria a tela …
        body: JSON.stringify({
          acao,
          tag: alvo.tag,
          destino: destino || null,
          ...(acao === "definir_cor" ? { cor } : {}),
        }),
      });
      const corpo = (await resposta.json().catch(() => null)) as
        | { data?: Record<string, number | string | boolean | null>; error?: { code?: string } }
        | null;
      if (!resposta.ok) {
        const codigo = corpo?.error?.code ?? "internal_error";
        toast.error(t(ERRO_EM_PORTUGUES[codigo] ?? "Couldn't complete this right now. Try again."));
        return;
      }
      const dados = corpo?.data ?? {};
      // TODA ação mexe no verbete de cor, não só `definir_cor`. `renomear` move
      // o nome na MESMA escrita em que o verbete de cor vai junto (a 0336 faz o …
      invalidarCoresDasEtiquetas(queryClient);
      if (acao === "definir_cor") {
        toast.success(t("Tag color updated."));
        setAlvo(null);
        router.refresh();
        return;
      }
      for (const queryKey of CHAVES_COM_NOME_DE_ETIQUETA) {
        void queryClient.invalidateQueries({ queryKey: [...queryKey] });
      }
      const alterados =
        Number(dados.contatos ?? 0) + Number(dados.leads ?? 0) + Number(dados.conversas ?? 0);
      if (dados.juntou === true) {
        // ⚠️ O AVISO DE JUNÇÃO (issue #2801). Renomear para um nome que já
        // existia JUNTAVA as duas etiquetas e respondia como renome simples …
        toast.warning(
          `${t("Tag merged into")} ${destino} — ${t("the two tags became one.")}`,
        );
        setAlvo(null);
        router.refresh();
        return;
      }
      // ⚠️ O DADO ENTRA FORA DO `t()`. `traduzir()` casa a string EXATA, então
      // uma frase montada em runtime nunca casa chave nenhuma …
      toast.success(
        acao === "excluir"
          ? `${t("Tag removed from")} ${alterados} ${t("record(s).")}`
          : `${t("Tag updated in")} ${alterados} ${t("record(s) and in")} ${Number(dados.regras ?? 0)} ${t("agent rule(s).")}`,
      );
      setAlvo(null);
      router.refresh();
    } catch {
      // Sem este ramo, uma falha de REDE (app reiniciando, conexão caída) não
      // dizia nada:
      toast.error(
        t("Couldn't reach the server. Reload the page and check before trying again."),
      );
    } finally {
      setOcupado(false);
    }
  }

  if (tags.length === 0) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        {t(
          "No tags in this organization yet. They'll appear here as agents, the Inbox, and the pipeline use them.",
        )}
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <Card className="overflow-hidden">
        {/* O Card corta o que passa da borda, e no celular a tabela passava:
            Renomear, Juntar e Excluir sumiam sem barra de rolagem. Abaixo de
            `md` saem as três colunas de contagem; o invólucro rola se ainda
            assim não couber, em vez de cortar. */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <caption className="sr-only">{t("Organization tags and where they're used")}</caption>
            <thead className="bg-muted/50 text-left">
              <tr>
                <th className="p-3 font-medium">{t("Tag")}</th>
                <th className="p-3 font-medium">{t("Contacts")}</th>
                <th className="p-3 font-medium max-md:hidden">{t("Leads")}</th>
                <th className="p-3 font-medium max-md:hidden">{t("Conversations")}</th>
                <th className="p-3 font-medium max-md:hidden">{t("Agent rules")}</th>
                <th className="p-3 font-medium">{t("Actions")}</th>
              </tr>
            </thead>
            <tbody>
              {tags.map((linha) => (
                <tr key={linha.tag} className="border-t border-border/60">
                  <td className="p-3">
                    {/* A cor do SERVIDOR, não a do cache do chip: esta lista acabou
                        de ler o vocabulário, e mostrar o que a outra leitura
                        devolveu seria a tela discordando de si mesma por alguns
                        segundos. */}
                    <ChipDeEtiqueta tag={linha.tag} cor={linha.cor} />
                    {!linha.no_vocabulario && (
                      // Em uso e fora do vocabulário curado: existe em algum
                      // registro sem passar por nenhuma tela de cadastro.
                      <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                        {t("in use, outside the vocabulary")}
                      </span>
                    )}
                  </td>
                  <td className="p-3 tabular-nums">{linha.uso_em_contatos}</td>
                  <td className="p-3 tabular-nums max-md:hidden">{linha.uso_em_leads}</td>
                  <td className="p-3 tabular-nums max-md:hidden">{linha.uso_em_conversas}</td>
                  <td className="p-3 tabular-nums max-md:hidden">
                    {linha.em_regras > 0 ? (
                      <span className="font-medium">{linha.em_regras}</span>
                    ) : (
                      <span className="text-muted-foreground">0</span>
                    )}
                  </td>
                  <td className="flex flex-wrap gap-2 p-3">
                    <Button size="sm" variant="outline" onClick={() => abrir(linha, "definir_cor")}>
                      {t("Color")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => abrir(linha, "renomear")}>
                      {t("Rename")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => abrir(linha, "juntar")}>
                      {t("Merge")}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => abrir(linha, "excluir")}>
                      {t("Delete")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!paginado && tags.length >= TETO_DA_LISTA && (
          <p className="border-t border-border/60 p-3 text-sm text-muted-foreground">
            {t(
              "Showing the first 500 tags in alphabetical order. If the one you're looking for isn't here, clean up the ones shown first.",
            )}
          </p>
        )}
      </Card>

      {alvo && (
        <Card className="flex flex-col gap-4 p-4">
          <p className="text-sm">
            {/* Mesma regra do toast: o texto estático passa por `t()`, a
                etiqueta entra fora dele. */}
            {acao === "renomear" && (
              <>
                {t("Rename")} <strong>{alvo.tag}</strong> {t("to:")}
              </>
            )}
            {acao === "juntar" && (
              <>
                {t("Merge")} <strong>{alvo.tag}</strong> {t("into another existing tag:")}
              </>
            )}
            {acao === "excluir" && (
              <>
                {t("Delete")} <strong>{alvo.tag}</strong> {t("of")} {alvo.uso_em_contatos}{" "}
                {t("contact(s),")} {alvo.uso_em_leads} {t("lead(s) and")} {alvo.uso_em_conversas}{" "}
                {t("conversation(s).")}
              </>
            )}
            {acao === "definir_cor" && (
              <>
                {t("Color")} <strong>{alvo.tag}</strong>{" "}
                {t("in lists and filters:")}
              </>
            )}
          </p>

          {acao === "excluir" ? (
            alvo.em_regras > 0 && (
              <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                {t("Attention:")} {alvo.em_regras}{" "}
                {t(
                  "agent rule(s) still mention this tag. Deleting it here doesn't remove the rule — the one that adds the tag will recreate it on the next conversation.",
                )}
              </p>
            )
          ) : acao === "juntar" ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="destino-da-juncao">{t("Target tag")}</Label>
              {paginado ? <>
                <Input id="destino-da-juncao" list="destinos-da-juncao" value={destino}
                  onChange={e=>setDestino(e.target.value)} maxLength={60}
                  placeholder={t("Type the exact name of the destination tag")}/>
                <datalist id="destinos-da-juncao">{destinos.map(linha=><option key={linha.tag} value={linha.tag}/>)}</datalist>
                {destinoDaJuncaoInexistente && (
                  <p role="alert" className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                    {t(DESTINO_INEXISTENTE)}
                  </p>
                )}
              </> :
              <select
                id="destino-da-juncao"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={destino}
                onChange={(evento) => setDestino(evento.target.value)}
              >
                <option value="">{t("Choose the tag that stays")}</option>
                {destinos.map((linha) => (
                  <option key={linha.tag} value={linha.tag}>
                    {linha.tag}
                  </option>
                ))}
              </select>}
            </div>
          ) : acao === "definir_cor" ? (
            <div className="flex flex-col gap-3">
              <Label>{t("Tag color")}</Label>
              <div className="flex flex-wrap items-center gap-2">
                {PALETA_DE_ETIQUETAS.map((tom) => (
                  <button
                    key={tom}
                    type="button"
                    onClick={() => setCor(tom)}
                    aria-pressed={cor === tom}
                    // O nome do tom é o rótulo acessível; a cor é reforço.
                    aria-label={t(NOME_DO_TOM[tom] ?? tom)}
                    title={tom}
                    className={cn(
                      "size-7 rounded-full border-2 transition-transform",
                      cor === tom
                        ? "border-foreground ring-2 ring-ring ring-offset-1 ring-offset-background"
                        : "border-transparent hover:scale-110",
                    )}
                    style={{ backgroundColor: tom }}
                  />
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant={cor === null ? "default" : "outline"}
                  aria-pressed={cor === null}
                  onClick={() => setCor(null)}
                >
                  {t("No color")}
                </Button>
              </div>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span>{t("Preview:")}</span>
                {/* A prévia usa o TOM SELECIONADO antes de salvar: escolher cor
                    por paleta sem ver o resultado no próprio chip é adivinhação. */}
                <ChipDeEtiqueta tag={alvo.tag} cor={cor} />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Label htmlFor="novo-nome-da-tag">{t("New name")}</Label>
              <Input
                id="novo-nome-da-tag"
                value={destino}
                onChange={(evento) => setDestino(evento.target.value)}
                maxLength={60}
                placeholder={alvo.tag}
              />
              {destinoJaExiste && (
                // O AVISO ANTES DO CLIQUE (issue #2801). Renomear para um nome
                // que já existe não renomeia:
                <p className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
                  {t(
                    "This name already exists in the vocabulary — confirming will merge the two tags into one.",
                  )}
                </p>
              )}
            </div>
          )}

          <div className="flex gap-2">
            <Button
              onClick={enviar}
              disabled={
                ocupado ||
                destinoDaJuncaoInexistente ||
                (acao !== "excluir" && acao !== "definir_cor" && destino.trim().length === 0)
              }
              variant={acao === "excluir" ? "destructive" : "default"}
            >
              {ocupado ? t("Applying...") : t("Confirm")}
            </Button>
            <Button variant="ghost" onClick={() => setAlvo(null)} disabled={ocupado}>
              {t("Cancel")}
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
