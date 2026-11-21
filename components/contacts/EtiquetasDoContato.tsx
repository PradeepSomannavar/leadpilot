"use client";
/**
 * AS ETIQUETAS DA FICHA DO CONTATO — seletor com autocompletar (issue #2732) e
 * com a cor do vocabulário da organização (issue #3235).
 */
import { Fragment, useMemo, useState } from "react";

import { ChipDeEtiqueta } from "@/components/tags/ChipDeEtiqueta";
import { DialogoDeNovaEtiqueta } from "@/components/tags/DialogoDeNovaEtiqueta";
import { SeletorDeCorDaEtiqueta } from "@/components/tags/SeletorDeCorDaEtiqueta";
import { useCoresDasEtiquetas } from "@/components/tags/CoresDasEtiquetas";
import { Input } from "@/components/ui/input";
import { useT } from "@/hooks/i18n/useT";
import { TAMANHO_MAXIMO_DA_TAG } from "@/lib/contacts/tag-normalizada";
import {
  chaveDeComparacaoDeEtiqueta,
  etiquetaExistentePara,
  etiquetaParaGravar,
  etiquetasConhecidas,
  sugestoesDeEtiqueta,
} from "@/lib/contacts/etiquetas";
import { chaveDaEtiqueta } from "@/lib/tags/cor-da-etiqueta";
import { cn } from "@/lib/utils";
import { Plus, X } from "@/lib/ui/icons";

interface Props {
  /** As etiquetas do contato, na grafia gravada. */
  value: string[];
  onChange: (next: string[]) => void;
  /** Etiquetas já usadas na organização (`useContactTagVocabulary`). */
  vocabulario?: readonly string[] | null;
  /** `pipelines.settings.canonical_tags` do funil padrão. */
  canonicalTags?: readonly string[] | null;
  disabled?: boolean;
  /** `id` do `<input>`, para o `<Label htmlFor>` de quem monta a ficha. */
  inputId?: string;
  /**
   * A etiqueta que o texto AINDA digitado viraria se o Enter fosse apertado
   * agora, ou `null` quando não há o que gravar.
   */
  onPendente?: (tag: string | null) => void;
  /**
   * Grava a cor da etiqueta no vocabulário da organização. AUSENTE = quem monta
   * não pode escrever no vocabulário (a rota exige `manager` + MFA), e aí o …
   */
  onDefinirCor?: (tag: string, cor: string | null) => void;
  /**
   * Etiquetas que o SERVIDOR achou para o texto digitado — a leitura COM busca
   * (`GET /api/v1/contact-tags?busca=`), a mesma que o editor do Inbox faz desde …
   */
  encontradas?: readonly string[] | null;
  /**
   * O texto digitado, avisado a quem monta — é ele quem pergunta ao servidor
   * (este campo não faz rede, pelo motivo no cabeçalho).
   */
  onDigitar?: (texto: string) => void;
  /** A leitura do vocabulário FALHOU. Sem isto a ficha ficava em silêncio: */
  erroNoVocabulario?: boolean;
}

/** O teto de etiquetas por contato — o MESMO dos editores do produto. */
const MAXIMO_DE_ETIQUETAS = 20;

/** A etiqueta na paleta aberta, e o tom que ela MOSTROU quando a paleta abriu. */
interface EscolhaDeCor {
  tag: string;
  corInicial: string | null;
}

export function EtiquetasDoContato({
  value,
  onChange,
  vocabulario,
  canonicalTags,
  disabled = false,
  inputId = "etiquetas-do-contato",
  onPendente,
  onDefinirCor,
  encontradas,
  onDigitar,
  erroNoVocabulario = false,
}: Props) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const cores = useCoresDasEtiquetas();
  // `null` = paleta fechada. O tom mostrado fica CONGELADO em `corInicial`:
  const [escolhaDeCor, setEscolhaDeCor] = useState<EscolhaDeCor | null>(null);

  // O vocabulário que a tela já tinha MAIS o que o servidor achou para o texto
  // digitado — a mesma união (e a mesma ordem) do editor do Inbox (#2855):
  const conhecidas = useMemo(
    () =>
      etiquetasConhecidas({
        vocabulario: [...(vocabulario ?? []), ...(encontradas ?? [])],
        canonicalTags,
      }),
    [vocabulario, encontradas, canonicalTags],
  );
  const sugestoes = useMemo(
    () => sugestoesDeEtiqueta({ conhecidas, selecionadas: value, digitado: draft }),
    [conhecidas, value, draft],
  );

  const digitou = draft.trim() !== "";
  const existente = etiquetaExistentePara(conhecidas, draft);
  const jaSelecionada = value.some(
    (v) => chaveDeComparacaoDeEtiqueta(v) === chaveDeComparacaoDeEtiqueta(draft),
  );
  // O texto é NOVO quando não casa com nada conhecido nem com o que já está no
  // contato: é o único caso em que "criar" aparece (sem trava de papel neste PR).
  const textoNovo = digitou && !existente && !jaSelecionada;
  const noTeto = value.length >= MAXIMO_DE_ETIQUETAS;

  /** A cor da etiqueta na chave canônica do mapa (`lower(btrim(tag))` no banco). */
  const corDe = (tag: string): string | null => cores[chaveDaEtiqueta(tag)] ?? null;

  /**
   * A régua ÚNICA de quem digita: a etiqueta EXISTENTE vence (reusa a grafia,
   * nunca cria variante), o texto novo vira etiqueta, e nada acontece quando não …
   */
  function alvoDoDigitado(texto: string): string | null {
    if (disabled || noTeto) return null;
    return etiquetaParaGravar({ conhecidas, selecionadas: value, digitado: texto });
  }

  /**
   * Troca o texto digitado — e avisa o que ele viraria — no MESMO gesto. O texto
   * cru também sobe (`onDigitar`):
   */
  function definirDraft(texto: string) {
    setDraft(texto);
    onDigitar?.(texto);
    onPendente?.(alvoDoDigitado(texto));
  }

  /** Devolve a etiqueta que ENTROU na lista, ou `null` quando o gesto é recusado. */
  function adicionar(tag: string): string | null {
    if (disabled || noTeto) return null;
    const k = chaveDeComparacaoDeEtiqueta(tag);
    if (k === "" || value.some((v) => chaveDeComparacaoDeEtiqueta(v) === k)) return null;
    onChange([...value, tag]);
    definirDraft("");
    return tag;
  }

  function remover(tag: string) {
    if (disabled) return;
    onChange(value.filter((v) => v !== tag));
  }

  /**
   * O clique numa sugestão. Com a paleta disponível ela abre com o tom que a
   * etiqueta JÁ tem marcado (#2789) — abrir como se ela não tivesse cor faria …
   */
  function escolherSugestao(tag: string) {
    if (disabled || noTeto) return;
    if (!onDefinirCor) {
      adicionar(tag);
      return;
    }
    setEscolhaDeCor({ tag, corInicial: corDe(tag) });
  }

  /**
   * O texto digitado VIRA etiqueta — é o que o Enter e o "Criar" fazem. Passa
   * pela paleta quando ela existe:
   */
  function confirmarDigitado() {
    const alvo = alvoDoDigitado(draft);
    if (alvo === null) return;
    // `alvo` também é uma etiqueta EXISTENTE quando o texto casou com a grafia
    // gravada: aí o tom inicial é o dela, e confirmar sem trocar nada não regrava.
    if (onDefinirCor) setEscolhaDeCor({ tag: alvo, corInicial: corDe(alvo) });
    else adicionar(alvo);
  }

  /** O "Confirmar" da paleta: a etiqueta entra na lista e o tom vai ao vocabulário. */
  function confirmarCor(tom: string | null) {
    if (!escolhaDeCor) return;
    const gravada = adicionar(escolhaDeCor.tag);
    // `null` aqui é "Sem cor" escolhido de propósito — só não regrava o que já
    // estava lá.
    if (gravada !== null && tom !== escolhaDeCor.corInicial) onDefinirCor?.(gravada, tom);
    setEscolhaDeCor(null);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1">
        {value.length === 0 ? (
          <span className="text-xs text-muted-foreground">
            {t("No tags on this contact.")}
          </span>
        ) : (
          value.map((tag) => (
            <Fragment key={tag}>
              <ChipDeEtiqueta tag={tag}>
                <button
                  type="button"
                  onClick={() => remover(tag)}
                  disabled={disabled}
                  aria-label={`${t("Remove tag")} ${tag}`}
                  className="ml-1 rounded-sm hover:text-destructive"
                >
                  <X size={10} weight="bold" aria-hidden />
                </button>
              </ChipDeEtiqueta>
              {/* O repintar de quem JÁ está no contato, com a MESMA peça que o
                  Inbox usa desde a #2771: nenhuma rota nova, nenhum seletor novo. */}
              {onDefinirCor ? (
                <SeletorDeCorDaEtiqueta
                  cor={corDe(tag)}
                  onChange={(tom) => onDefinirCor(tag, tom)}
                  tag={tag}
                  rotulo={`${t("Tag color")} ${tag}`}
                  disabled={disabled}
                />
              ) : null}
            </Fragment>
          ))
        )}
      </div>

      <Input
        id={inputId}
        value={draft}
        onChange={(e) => definirDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            confirmarDigitado();
          }
          if (e.key === "Escape") definirDraft("");
        }}
        placeholder={t("Type to search tags…")}
        maxLength={TAMANHO_MAXIMO_DA_TAG}
        disabled={disabled || noTeto}
        autoComplete="off"
        aria-label={t("Add tag")}
      />

      {/* A MESMA frase do editor do Inbox: falha de leitura não pode passar por
          "não há etiquetas", senão quem atende digita a variante que o seletor
          existe para evitar. */}
      {erroNoVocabulario ? (
        <p role="alert" className="text-xs text-destructive">
          {t("We couldn't load the tags.")}
        </p>
      ) : null}

      {(sugestoes.length > 0 || textoNovo) && (
        <div
          role="group"
          aria-label={t("Tag suggestions")}
          className="flex flex-wrap gap-1"
        >
          {sugestoes.map((tag) => (
            /*
             * A sugestão É o chip (issue #3235). O produto tem UM caminho de
             * pintura — a régua de cor só é importada pelo `ChipDeEtiqueta` …
             */
            <ChipDeEtiqueta
              key={tag}
              tag={tag}
              role="button"
              tabIndex={0}
              aria-label={`${t("Add tag")}: ${tag}`}
              aria-disabled={disabled || noTeto}
              data-testid={`sugestao-${chaveDeComparacaoDeEtiqueta(tag)}`}
              onClick={() => escolherSugestao(tag)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  escolherSugestao(tag);
                }
              }}
              className={cn(
                "border-dashed px-2 py-0.5 text-[10px]",
                disabled || noTeto ? "opacity-50" : "cursor-pointer hover:border-solid",
              )}
            >
              <Plus size={10} weight="bold" aria-hidden />
            </ChipDeEtiqueta>
          ))}
          {textoNovo && (
            <button
              type="button"
              onClick={confirmarDigitado}
              disabled={disabled || noTeto}
              data-testid="criar-etiqueta"
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:border-solid hover:text-foreground disabled:opacity-50"
            >
              <Plus size={10} weight="bold" aria-hidden />
              {t("Create tag")} “{draft.trim()}”
            </button>
          )}
        </div>
      )}

      {/* Montada só com a escolha em curso: cada abertura nasce com o tom do
          vocabulário pré-marcado, sem estado herdado da abertura anterior. */}
      {escolhaDeCor ? (
        <DialogoDeNovaEtiqueta
          tag={escolhaDeCor.tag}
          corInicial={escolhaDeCor.corInicial}
          onFechar={() => setEscolhaDeCor(null)}
          onConfirmar={confirmarCor}
          disabled={disabled}
        />
      ) : null}
    </div>
  );
}
