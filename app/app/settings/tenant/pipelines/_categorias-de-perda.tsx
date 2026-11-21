"use client";

/**
 * AS CATEGORIAS DE PERDA DO FUNIL (#4437) — o cadastro que a tela de Funis
 * edita: acrescentar, renomear e esconder.
 */
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import {
  MAX_CARACTERES_DA_CATEGORIA_DE_PERDA,
  MAX_CATEGORIAS_DE_PERDA,
} from "@/lib/schemas/leads";

export interface CategoriasDePerdaProps {
  /** As categorias declaradas, na ordem da tela. */
  categorias: string[];
  /** Quantos motivos usam cada categoria — a consequência de esconder. */
  emUso: Record<string, number>;
  aoMudar: (proximas: string[]) => void;
  /** Renomear categoria carrega os motivos que a usavam. */
  aoRenomear: (de: string, para: string) => void;
}

export function CategoriasDePerda({
  categorias,
  emUso,
  aoMudar,
  aoRenomear,
}: CategoriasDePerdaProps) {
  const t = useT();
  const [nova, setNova] = useState("");
  const [rascunhos, setRascunhos] = useState<Record<string, string>>({});
  const [erro, setErro] = useState<string | null>(null);

  const nomeLimpo = (valor: string) => valor.trim();

  const acrescentar = () => {
    const nome = nomeLimpo(nova);
    if (!nome) return;
    if (nome.length > MAX_CARACTERES_DA_CATEGORIA_DE_PERDA) {
      setErro(t("Category too long."));
      return;
    }
    if (categorias.includes(nome)) {
      setErro(t("This category already exists in this pipeline."));
      return;
    }
    if (categorias.length >= MAX_CATEGORIAS_DE_PERDA) {
      setErro(t("This pipeline's category limit has been reached."));
      return;
    }
    setErro(null);
    setNova("");
    aoMudar([...categorias, nome]);
  };

  /**
   * Renomear confirma no blur/Enter, não a cada tecla: a cada tecla o nome
   * antigo deixaria de existir no meio da edição e os motivos perderiam o …
   */
  const confirmarRenome = (de: string) => {
    const para = nomeLimpo(rascunhos[de] ?? de);
    const limpar = () => setRascunhos((atual) => {
      const proximo = { ...atual };
      delete proximo[de];
      return proximo;
    });
    if (para === de) {
      limpar();
      return;
    }
    if (!para || para.length > MAX_CARACTERES_DA_CATEGORIA_DE_PERDA) {
      setErro(t("Category empty or too long."));
      limpar();
      return;
    }
    if (categorias.includes(para)) {
      setErro(t("This category already exists in this pipeline."));
      limpar();
      return;
    }
    setErro(null);
    limpar();
    aoMudar(categorias.map((c) => (c === de ? para : c)));
    aoRenomear(de, para);
  };

  const esconder = (alvo: string) => {
    setErro(null);
    aoMudar(categorias.filter((c) => c !== alvo));
  };

  return (
    <div className="space-y-1" data-testid="categorias-de-perda">
      <Label className="text-xs">{t("Loss categories for this pipeline")}</Label>
      <p className="text-xs text-muted-foreground">
        {t(
          "Groups the loss report and the board filter. Hiding a category doesn't remove from the group a reason that already uses it.",
        )}
      </p>
      <div className="flex flex-wrap gap-2">
        {categorias.map((categoria) => (
          <div
            key={categoria}
            data-testid={`categoria-${categoria}`}
            className="flex items-center gap-1 rounded-md border border-border px-2 py-1"
          >
            <Input
              aria-label={`${t("Rename category")} ${categoria}`}
              className="h-7 w-36 text-xs"
              value={rascunhos[categoria] ?? categoria}
              onChange={(e) =>
                setRascunhos((atual) => ({ ...atual, [categoria]: e.target.value }))
              }
              onBlur={() => confirmarRenome(categoria)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  confirmarRenome(categoria);
                }
              }}
            />
            <span className="text-xs text-muted-foreground">
              {emUso[categoria] ? `${t("in use")}: ${emUso[categoria]}` : t("unused")}
            </span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-2 text-xs"
              aria-label={`${t("Hide category")} ${categoria}`}
              onClick={() => esconder(categoria)}
            >
              {t("Hide")}
            </Button>
          </div>
        ))}
      </div>
      <div className="flex items-center gap-2 pt-1">
        <Input
          aria-label={t("New category")}
          placeholder={t("New category")}
          className="h-8 w-56 text-xs"
          value={nova}
          onChange={(e) => setNova(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              acrescentar();
            }
          }}
        />
        <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={acrescentar}>
          {t("Add")}
        </Button>
      </div>
      {erro ? <p className="text-xs text-destructive">{erro}</p> : null}
    </div>
  );
}
