"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";

import {
  salvarConfiguracaoDaInstalacao,
  voltarConfiguracaoAoPadrao,
} from "@/app/actions/admin/salvarConfiguracaoDaInstalacao";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { ChaveDaInstalacao } from "@/lib/instalacao/catalogo";
import type { EstadoParaTela } from "@/lib/instalacao/config";

/** UM CAMPO DE CONFIGURAÇÃO DA INSTALAÇÃO — e o mesmo em toda tela que o mostre. */
export interface LinhaDaInstalacao {
  readonly definicao: ChaveDaInstalacao;
  readonly estado: EstadoParaTela;
}

/**
 * De onde o valor em vigor veio. É a pergunta que o operador faz primeiro quando
 * algo não bate — "então de onde está saindo isso?" — e a tela responde sem que …
 */
export function Origem({
  fonte,
  idioma,
}: {
  fonte: "banco" | "ambiente" | "ausente";
  idioma: Idioma;
}) {
  const t = (s: string) => traduzir(s, idioma);
  if (fonte === "ausente") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
        <span aria-hidden className="size-1.5 rounded-full bg-amber-500" />
        {t("Not configured")}
      </span>
    );
  }
  if (fonte === "banco") {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
        <span aria-hidden className="size-1.5 rounded-full bg-emerald-500" />
        {t("Set here on this screen")}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-text-muted">
      <span aria-hidden className="size-1.5 rounded-full bg-neutral-400" />
      {t("Comes from the server's installation file")}
    </span>
  );
}

export function CampoEditavel({ linha, idioma }: { linha: LinhaDaInstalacao; idioma: Idioma }) {
  const t = (s: string) => traduzir(s, idioma);
  const [valor, setValor] = useState("");
  const [salvando, comecar] = useTransition();
  const { definicao } = linha;
  // O estado mostrado é LOCAL, inicializado pelo servidor e atualizado pelo
  // corpo da resposta de cada ação.
  const [estado, setEstado] = useState(linha.estado);

  function salvar() {
    comecar(async () => {
      const r = await salvarConfiguracaoDaInstalacao(definicao.chave, valor);
      if (r.ok) {
        setValor("");
        setEstado(r.estado);
        toast.success(t("Done, it's already in effect."));
      } else {
        toast.error(t(r.erro));
      }
    });
  }

  function limpar() {
    comecar(async () => {
      const r = await voltarConfiguracaoAoPadrao(definicao.chave);
      if (r.ok) {
        setEstado(r.estado);
        toast.success(t("Reverted to the value from the installation file."));
      } else {
        toast.error(t(r.erro));
      }
    });
  }

  const idCampo = `config-${definicao.chave}`;
  const idAjuda = `${idCampo}-ajuda`;

  return (
    <div className="space-y-2 border-t border-border/60 py-4 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <Label htmlFor={idCampo} className="text-sm font-medium">
          {t(definicao.rotulo)}
        </Label>
        <Origem fonte={estado.fonte} idioma={idioma} />
      </div>

      <p id={idAjuda} className="text-sm text-text-muted">
        {t(definicao.explicacao)}
      </p>

      {estado.configurado && (
        <p className="text-xs text-text-muted">
          {definicao.natureza === "segredo"
            ? `${t("Saved, ending in")} ••••${estado.last4 ?? ""}`
            : `${t("Now:")} ${estado.valorVisivel}`}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Input
          id={idCampo}
          aria-describedby={idAjuda}
          type={definicao.natureza === "segredo" ? "password" : "text"}
          autoComplete="off"
          value={valor}
          onChange={(e) => setValor(e.target.value)}
          placeholder={
            estado.configurado ? t("Type to replace") : t("Type to configure")
          }
          className="min-w-0 flex-1"
          disabled={salvando}
        />
        {/*
          ⚠️ IDENTIDADE POR CHAVE, e não "o primeiro Salvar da tela". Este campo
          passou a ser desenhado também em `/admin/email`, que JÁ tem um botão
          "Salvar" — o do servidor SMTP, e ele vem antes no DOM. Um teste (ou um
          leitor de tela) que procure por rótulo pega o vizinho: foi o que
          aconteceu, e o caso reprovou salvando a configuração errada.
        */}
        <Button
          data-testid={`salvar-${definicao.chave}`}
          onClick={salvar}
          disabled={salvando || valor.trim().length === 0}
        >
          {t("Save")}
        </Button>
        {estado.fonte === "banco" && (
          <Button
            data-testid={`voltar-${definicao.chave}`}
            variant="outline"
            onClick={limpar}
            disabled={salvando}
          >
            {t("Reset to default")}
          </Button>
        )}
      </div>
    </div>
  );
}
