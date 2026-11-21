"use client";

/**
 * O que cada etapa do funil informa ao Google Ads (migration 0436).
 *
 * Uma linha por etapa ABERTA de cada funil: ligada, ela manda a ação de
 * conversão escolhida quando um negócio entra ali. Ganho é a compra (cartão da
 * conexão, logo acima) e perda não é conversão — por isso nenhuma das duas
 * aparece aqui.
 */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { salvarRegrasDeConversaoGoogle } from "@/app/actions/settings/salvarRegrasDeConversaoGoogle";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  CANAIS_DE_ENTRADA,
  CATEGORIAS_DE_CONVERSAO,
  type CanalDeEntrada,
  type CategoriaDeConversao,
  type RegraDeConversaoGoogle,
} from "@/lib/conversoes/regras-google";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import { CriarAcaoNoGoogle } from "./_criarAcaoGoogle";

export interface EtapaAberta {
  id: string;
  nome: string;
  funil: string;
  /** Primeira etapa aberta do funil — onde o lead nasce. */
  primeira: boolean;
}

interface Rascunho {
  enabled: boolean;
  label: string;
  googleActionId: string;
  category: CategoriaDeConversao;
  includedInConversions: boolean;
  channel: CanalDeEntrada;
}

const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Every stage turned on needs a name and the conversion action ID.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization admin can change these rules.",
  mfa_required: "Confirm your second factor to save this change.",
  etapa_invalida: "One of the stages no longer exists or was closed. Refresh the page.",
  erro_ao_gravar: "Couldn't save right now. Try again in a moment.",
};

/** A sugestão para uma etapa, pelo lugar e pelo nome. Só preenche; não liga ação nenhuma. */
function recomendado(etapa: EtapaAberta): Pick<Rascunho, "label" | "category"> | null {
  const nome = etapa.nome.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  if (etapa.primeira) return { label: "New lead", category: "CONTACT" };
  if (/qualific|qualified|problema|interess|interest|diagnost|diagnos/.test(nome))
    return { label: "Qualified lead", category: "QUALIFIED_LEAD" };
  if (/orcament|propost|proposal|quote|cotac/.test(nome))
    return { label: "Quote sent", category: "REQUEST_QUOTE" };
  if (/agend|consulta|visita|reuniao/.test(nome))
    return { label: "Appointment", category: "BOOK_APPOINTMENT" };
  return null;
}

export function RegrasDeConversaoGoogle({
  etapas,
  regras,
  idioma,
  podeCriarAcao,
}: {
  etapas: EtapaAberta[];
  regras: RegraDeConversaoGoogle[];
  idioma: Idioma;
  /** A instalação tem developer token e a conta autorizou o escopo do Google Ads. */
  podeCriarAcao: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const inicial = useMemo(() => {
    const porEtapa = new Map(regras.map((r) => [r.stageId, r]));
    return Object.fromEntries(
      etapas.map((e) => {
        const r = porEtapa.get(e.id);
        const rascunho: Rascunho = r
          ? {
              enabled: r.enabled,
              label: r.label,
              googleActionId: r.googleActionId,
              category: r.category,
              includedInConversions: r.includedInConversions,
              channel: r.channel,
            }
          : {
              enabled: false,
              label: "",
              googleActionId: "",
              category: "DEFAULT",
              includedInConversions: true,
              channel: "todos",
            };
        return [e.id, rascunho];
      }),
    ) as Record<string, Rascunho>;
  }, [etapas, regras]);

  const [rascunhos, setRascunhos] = useState(inicial);
  const ligadas = etapas.filter((e) => rascunhos[e.id]?.enabled).length;

  function mudar(id: string, parcial: Partial<Rascunho>) {
    setRascunhos((atual) => ({ ...atual, [id]: { ...atual[id]!, ...parcial } }));
  }

  function usarRecomendado() {
    setRascunhos((atual) => {
      const novo = { ...atual };
      for (const e of etapas) {
        const sugestao = recomendado(e);
        if (!sugestao) continue;
        const r = novo[e.id]!;
        novo[e.id] = {
          ...r,
          enabled: true,
          label: r.label || sugestao.label,
          category: r.label ? r.category : sugestao.category,
        };
      }
      return novo;
    });
    toast.message(
      t("Recommended stages turned on. Enter or create the conversion action for each one and save."),
    );
  }

  function salvar() {
    startTransition(async () => {
      const resultado = await salvarRegrasDeConversaoGoogle(
        etapas.map((e) => {
          const r = rascunhos[e.id]!;
          return {
            stage_id: e.id,
            enabled: r.enabled,
            label: r.label,
            google_action_id: r.googleActionId,
            category: r.category,
            included_in_conversions: r.includedInConversions,
            channel: r.channel,
          };
        }),
      );
      if (resultado.ok) {
        toast.success(t("Rules saved."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "I couldn't save right now."));
    });
  }

  if (etapas.length === 0) {
    return (
      <Card className="p-6 text-sm text-muted-foreground">
        {t("Create a pipeline with stages to choose what each stage reports to Google Ads.")}
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-4 p-6" data-testid="regras-google-por-etapa">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h3 className="font-medium">{t("What each pipeline stage reports to Google Ads")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "The earlier you signal, the more data the campaign has to learn from — but only the sale teaches Google to find who buys. Each stage turned on sends its conversion action once per deal, when the deal enters that stage.",
            )}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground" data-testid="etapas-enviando">
            {ligadas} {t("of")} {etapas.length} {t("stages sending")}
          </span>
          <Button type="button" variant="outline" onClick={usarRecomendado}>
            {t("Use the recommended setup")}
          </Button>
        </div>
      </div>

      <ul className="flex flex-col gap-3">
        {etapas.map((e) => {
          const r = rascunhos[e.id]!;
          return (
            <li key={e.id} className="rounded-md border p-4" data-testid={`regra-${e.id}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{e.nome}</p>
                  <p className="text-xs text-muted-foreground">
                    {e.funil}
                    {" · "}
                    {r.enabled
                      ? `${r.label || t("no name")} · ${
                          CATEGORIAS_DE_CONVERSAO.find((c) => c.valor === r.category)?.rotulo ??
                          r.category
                        }`
                      : t("doesn't send a conversion")}
                  </p>
                </div>
                <Switch
                  aria-label={t("Send conversion at this stage")}
                  checked={r.enabled}
                  onCheckedChange={(v) => mudar(e.id, { enabled: v })}
                />
              </div>

              {r.enabled && (
                <div className="mt-4 grid gap-4 md:grid-cols-2">
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`nome-${e.id}`}>{t("Conversion name")}</Label>
                    <Input
                      id={`nome-${e.id}`}
                      value={r.label}
                      maxLength={100}
                      onChange={(ev) => mudar(e.id, { label: ev.target.value })}
                      placeholder={t("e.g., Qualified lead")}
                    />
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`acao-${e.id}`}>{t("Conversion action (ID)")}</Label>
                    <div className="flex gap-2">
                      <Input
                        id={`acao-${e.id}`}
                        inputMode="numeric"
                        value={r.googleActionId}
                        onChange={(ev) =>
                          mudar(e.id, { googleActionId: ev.target.value.replace(/\D/g, "") })
                        }
                        placeholder="123456789"
                      />
                      <CriarAcaoNoGoogle
                        idioma={idioma}
                        habilitado={podeCriarAcao}
                        nome={r.label}
                        categoria={r.category}
                        incluirEmConversoes={r.includedInConversions}
                        onCriada={(id, nomeFinal) =>
                          mudar(e.id, { googleActionId: id, label: r.label || nomeFinal })
                        }
                      />
                    </div>
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`categoria-${e.id}`}>{t("Conversion category")}</Label>
                    <select
                      id={`categoria-${e.id}`}
                      className="rounded-md border bg-background p-2 text-sm"
                      value={r.category}
                      onChange={(ev) =>
                        mudar(e.id, { category: ev.target.value as CategoriaDeConversao })
                      }
                    >
                      {CATEGORIAS_DE_CONVERSAO.map((c) => (
                        <option key={c.valor} value={c.valor}>
                          {t(c.rotulo)}
                        </option>
                      ))}
                    </select>
                    <p className="text-xs text-muted-foreground">
                      {t("This is how Google groups the conversion in reports and bidding.")}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2">
                    <Label htmlFor={`canal-${e.id}`}>{t("Inbound channel")}</Label>
                    <select
                      id={`canal-${e.id}`}
                      className="rounded-md border bg-background p-2 text-sm"
                      value={r.channel}
                      onChange={(ev) => mudar(e.id, { channel: ev.target.value as CanalDeEntrada })}
                    >
                      {CANAIS_DE_ENTRADA.map((c) => (
                        <option key={c.valor} value={c.valor}>
                          {t(c.rotulo)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-3 md:col-span-2">
                    <Switch
                      id={`incluida-${e.id}`}
                      checked={r.includedInConversions}
                      onCheckedChange={(v) => mudar(e.id, { includedInConversions: v })}
                    />
                    <Label htmlFor={`incluida-${e.id}`}>
                      {t('Include in the "Conversions" column (bidding optimizes for it)')}
                    </Label>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <p className="text-xs text-muted-foreground">
        {t(
          "Conversions only go out when the deal changes stage — by the team, by AI, or by automation — and only for deals that came from a Google ad. Moves made before the rule was turned on aren't sent.",
        )}
      </p>
      <div>
        <Button type="button" onClick={salvar} disabled={isPending}>
          {isPending ? t("Saving...") : t("Save rules")}
        </Button>
      </div>
    </Card>
  );
}
