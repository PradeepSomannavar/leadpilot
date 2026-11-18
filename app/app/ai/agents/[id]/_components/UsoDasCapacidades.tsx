"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
/**
 * O painel que responde "o que eu liguei está funcionando?".
 *
 * Configurar sem observar é meia entrega: o humano liga seis capacidades e
 * nunca descobre que uma delas falha em toda tentativa, ou que outra ocupa uma
 * das vagas há um mês sem nunca ter sido usada.
 *
 * Cada linha aqui carrega uma recomendação, não só um número — invariante 5 da
 * doutrina do sistema vivo ("um número na tela que não muda uma decisão é
 * ruído"). A classificação vive em `lib/ai/agents/uso-de-capacidades.ts`.
 */
import * as React from "react";
import { useQuery } from "@tanstack/react-query";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { apiClient } from "@/lib/api/client";
import { useT } from "@/hooks/i18n/useT";
import type { CapacidadeComUso, SinalDeUso } from "@/lib/ai/agents/uso-de-capacidades";

interface Props {
  agentId: string;
  active: boolean;
}

interface Resposta {
  data: {
    janela_em_dias: number;
    versao_lida: { id: string; status: string } | null;
    resumo: { usos: number; falhas: number; precisam_de_atencao: number };
    capacidades: CapacidadeComUso[];
  };
}

const SINAL: Record<SinalDeUso, { rotulo: string; classe: string }> = {
  so_falha: {
    rotulo: "always failing",
    classe: "border-destructive/50 bg-destructive/10 text-destructive",
  },
  falhando: {
    rotulo: "falhas",
    classe: "border-destructive/40 text-destructive",
  },
  fora_da_configuracao: {
    rotulo: "used without being on",
    classe: "border-amber-500/40 text-amber-700 dark:text-amber-400",
  },
  nunca_usada: {
    rotulo: "never used",
    classe: "border-amber-500/40 text-amber-700 dark:text-amber-400",
  },
  recem_ligada: {
    rotulo: "on now",
    classe: "border-border/60 text-muted-foreground",
  },
  so_em_teste: {
    rotulo: "test only",
    classe: "border-border/60 text-muted-foreground",
  },
  saudavel: {
    rotulo: "funcionando",
    classe: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
  },
};

/** `draft`/`published` são palavras do banco, não do dono da clínica. */
const NOME_DA_VERSAO: Record<string, string> = {
  draft: "that you're editing",
  published: "that's live",
  superseded: "antiga",
};

function formatarData(iso: string | null, idioma: string): string {
  if (!iso) return "nunca";
  return new Date(iso).toLocaleString(idioma, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function UsoDasCapacidades({ agentId, active }: Props) {
  const tagDoIdioma = useTagDeIdioma();
  const t = useT();
  const query = useQuery({
    queryKey: ["ai", "agents", agentId, "tool-usage"],
    queryFn: async () => {
      const res = await apiClient.get<Resposta>(
        `/api/v1/ai/agents/${agentId}/tool-usage`,
      );
      return res.data;
    },
    enabled: active,
    staleTime: 30_000,
  });

  if (query.isLoading) {
    return <p className="text-sm text-muted-foreground">{t("Loading capability usage…")}</p>;
  }
  if (query.isError || !query.data) {
    return (
      <p className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
        {t("Couldn't load capability usage.")}
      </p>
    );
  }

  const { janela_em_dias, resumo, capacidades, versao_lida } = query.data;

  return (
    <div className="flex flex-col gap-4" data-testid="uso-das-capacidades">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <p className="text-sm">
            <strong data-testid="uso-total">{resumo.usos}</strong>{" "}
            {t(resumo.usos === 1 ? "uso" : "usos")} {t("in the last")} {janela_em_dias} {t("days")}
            {resumo.falhas > 0 ? (
              <>
                {" · "}
                <strong className="text-destructive" data-testid="uso-falhas">
                  {resumo.falhas}
                </strong>{" "}
                {t(resumo.falhas === 1 ? "falha" : "falhas")}
              </>
            ) : null}
          </p>
          <p className="text-xs text-muted-foreground">
            {resumo.precisam_de_atencao > 0
              ? `${resumo.precisam_de_atencao} ${t(
                  resumo.precisam_de_atencao === 1
                    ? "capability needs a decision from you"
                    : "capabilities need a decision from you",
                )}.`
              : t("Nothing needs a decision right now.")}
            {versao_lida
              ? `${t(" What's on comes from version")} ${t(
                  NOME_DA_VERSAO[versao_lida.status] ?? versao_lida.status,
                )}.`
              : null}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
        >
          {query.isFetching ? t("Refreshing…") : t("Refresh")}
        </Button>
      </div>

      {capacidades.length === 0 ? (
        <p
          data-testid="uso-vazio"
          className="rounded-md border border-border/60 p-4 text-sm text-muted-foreground"
        >
          {t(
            "This agent doesn't have any capability turned on yet, and none have been used. Turn on what it can do in the Configuration tab.",
          )}
        </p>
      ) : (
        <ul className="grid gap-2">
          {capacidades.map((c) => (
            <li
              key={c.name}
              data-testid={`uso-${c.name}`}
              data-sinal={c.sinal}
              className="rounded-md border border-border/60 p-3"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{t(c.rotulo)}</span>
                <Badge variant="outline" className={`text-[11px] ${SINAL[c.sinal].classe}`}>
                  {t(SINAL[c.sinal].rotulo)}
                </Badge>
                {!c.ligada ? (
                  <Badge variant="outline" className="text-[11px] text-muted-foreground">
                    {t("off")}
                  </Badge>
                ) : null}
                <span className="text-xs text-muted-foreground">· {t(c.o_que_toca)}</span>
              </div>

              <p className="pt-1 text-xs text-muted-foreground">{t(c.recomendacao)}</p>

              <div className="flex flex-wrap gap-x-4 pt-2 font-mono text-[11px] text-muted-foreground">
                <span>
                  {t("uses")} <strong className="text-foreground">{c.total}</strong>
                </span>
                <span>
                  {t("failures")}{" "}
                  <strong className={c.falhas > 0 ? "text-destructive" : "text-foreground"}>
                    {c.falhas}
                  </strong>
                </span>
                <span>
                  {t("in test")} <strong className="text-foreground">{c.em_teste}</strong>
                </span>
                <span>{t("last time")} {t(formatarData(c.ultima_vez, tagDoIdioma))}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
