"use client";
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
  value: string[];
  onChange: (next: string[]) => void;
  vocabulario?: readonly string[] | null;
  canonicalTags?: readonly string[] | null;
  disabled?: boolean;
  inputId?: string;
  onPendente?: (tag: string | null) => void;
  onDefinirCor?: (tag: string, color: string | null) => void;
  encontradas?: readonly string[] | null;
  onDigitar?: (text: string) => void;
  erroNoVocabulario?: boolean;
}

const MAXIMUM_OF_TAGS = 20;

interface ChoiceOfColor {
  tag: string;
  corInicial: string | null;
}

export function EtiquetasDoContato({
  value,
  onChange,
  vocabulario: vocabulary,
  canonicalTags,
  disabled = false,
  inputId = "etiquetas-do-contato",
  onPendente: onPending,
  onDefinirCor: onSetColor,
  encontradas: found,
  onDigitar: onType,
  erroNoVocabulario: errorInVocabulary = false,
}: Props) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const colors = useCoresDasEtiquetas();
  const [choiceOfColor, setChoiceOfColor] = useState<ChoiceOfColor | null>(null);

  const known = useMemo(
    () =>
      etiquetasConhecidas({
        vocabulario: [...(vocabulary ?? []), ...(found ?? [])],
        canonicalTags,
      }),
    [vocabulary, found, canonicalTags],
  );
  const suggestions = useMemo(
    () => sugestoesDeEtiqueta({ conhecidas: known, selecionadas: value, digitado: draft }),
    [known, value, draft],
  );

  const typed = draft.trim() !== "";
  const existing = etiquetaExistentePara(known, draft);
  const alreadySelected = value.some(
    (v) => chaveDeComparacaoDeEtiqueta(v) === chaveDeComparacaoDeEtiqueta(draft),
  );
  const textNew = typed && !existing && !alreadySelected;
  const inLimit = value.length >= MAXIMUM_OF_TAGS;

  const colorOf = (tag: string): string | null => colors[chaveDaEtiqueta(tag)] ?? null;

  function targetOfTyped(textLocal: string): string | null {
    if (disabled || inLimit) return null;
    return etiquetaParaGravar({ conhecidas: known, selecionadas: value, digitado: textLocal });
  }

  function setDraftLocal(textLocal2: string) {
    setDraft(textLocal2);
    onType?.(textLocal2);
    onPending?.(targetOfTyped(textLocal2));
  }

  function add(tag: string): string | null {
    if (disabled || inLimit) return null;
    const k = chaveDeComparacaoDeEtiqueta(tag);
    if (k === "" || value.some((v) => chaveDeComparacaoDeEtiqueta(v) === k)) return null;
    onChange([...value, tag]);
    setDraftLocal("");
    return tag;
  }

  function remove(tag: string) {
    if (disabled) return;
    onChange(value.filter((v) => v !== tag));
  }

  function chooseSuggestion(tag: string) {
    if (disabled || inLimit) return;
    if (!onSetColor) {
      add(tag);
      return;
    }
    setChoiceOfColor({ tag, corInicial: colorOf(tag) });
  }

  function confirmTyped() {
    const targetLocal = targetOfTyped(draft);
    if (targetLocal === null) return;
    if (onSetColor) setChoiceOfColor({ tag: targetLocal, corInicial: colorOf(targetLocal) });
    else add(targetLocal);
  }

  function confirmColor(tone: string | null) {
    if (!choiceOfColor) return;
    const stored = add(choiceOfColor.tag);
    if (stored !== null && tone !== choiceOfColor.corInicial) onSetColor?.(stored, tone);
    setChoiceOfColor(null);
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
                  onClick={() => remove(tag)}
                  disabled={disabled}
                  aria-label={`${t("Remove tag")} ${tag}`}
                  className="ml-1 rounded-sm hover:text-destructive"
                >
                  <X size={10} weight="bold" aria-hidden />
                </button>
              </ChipDeEtiqueta>
              {onSetColor ? (
                <SeletorDeCorDaEtiqueta
                  cor={colorOf(tag)}
                  onChange={(toneLocal) => onSetColor(tag, toneLocal)}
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
        onChange={(e) => setDraftLocal(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            confirmTyped();
          }
          if (e.key === "Escape") setDraftLocal("");
        }}
        placeholder={t("Type to search tags…")}
        maxLength={TAMANHO_MAXIMO_DA_TAG}
        disabled={disabled || inLimit}
        autoComplete="off"
        aria-label={t("Add tag")}
      />

      {errorInVocabulary ? (
        <p role="alert" className="text-xs text-destructive">
          {t("We couldn't load the tags.")}
        </p>
      ) : null}

      {(suggestions.length > 0 || textNew) && (
        <div
          role="group"
          aria-label={t("Tag suggestions")}
          className="flex flex-wrap gap-1"
        >
          {suggestions.map((tag) => (
            <ChipDeEtiqueta
              key={tag}
              tag={tag}
              role="button"
              tabIndex={0}
              aria-label={`${t("Add tag")}: ${tag}`}
              aria-disabled={disabled || inLimit}
              data-testid={`sugestao-${chaveDeComparacaoDeEtiqueta(tag)}`}
              onClick={() => chooseSuggestion(tag)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  chooseSuggestion(tag);
                }
              }}
              className={cn(
                "border-dashed px-2 py-0.5 text-[10px]",
                disabled || inLimit ? "opacity-50" : "cursor-pointer hover:border-solid",
              )}
            >
              <Plus size={10} weight="bold" aria-hidden />
            </ChipDeEtiqueta>
          ))}
          {textNew && (
            <button
              type="button"
              onClick={confirmTyped}
              disabled={disabled || inLimit}
              data-testid="criar-etiqueta"
              className="inline-flex items-center gap-1 rounded-full border border-dashed border-border px-2 py-0.5 text-[10px] text-muted-foreground hover:border-solid hover:text-foreground disabled:opacity-50"
            >
              <Plus size={10} weight="bold" aria-hidden />
              {t("Create tag")} “{draft.trim()}”
            </button>
          )}
        </div>
      )}

      {choiceOfColor ? (
        <DialogoDeNovaEtiqueta
          tag={choiceOfColor.tag}
          corInicial={choiceOfColor.corInicial}
          onFechar={() => setChoiceOfColor(null)}
          onConfirmar={confirmColor}
          disabled={disabled}
        />
      ) : null}
    </div>
  );
}
