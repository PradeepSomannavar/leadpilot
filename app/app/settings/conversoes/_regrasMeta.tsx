"use client";

/**
 * O que cada etapa do funil informa à Meta (migration 0524).
 *
 * Uma linha por etapa ABERTA de cada funil: ligada, ela manda o evento padrão
 * escolhido quando um negócio entra ali. Ganho é a compra (cartão da conexão,
 * logo acima) e perda não é conversão — por isso nenhuma das duas aparece aqui.
 */
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { salvarRegrasDeConversaoMeta } from "@/app/actions/settings/salvarRegrasDeConversaoMeta";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  EVENTOS_DA_META,
  EVENTOS_DE_ETAPA_NO_CANAL,
  eventoDaEtapaTemSaida,
  eventoRecomendadoParaMeta,
  rotuloDoEventoDaMeta,
  type EventoDaMeta,
  type RegraDeConversaoMeta,
} from "@/lib/conversoes/regras-meta";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

import type { EtapaAberta } from "./_regrasGoogle";

interface Rascunho {
  enabled: boolean;
  metaEvent: EventoDaMeta;
}

const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Choose an event from the list for each stage that is on.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization admin can change these rules.",
  mfa_required: "Confirm your second factor to save this change.",
  etapa_invalida: "One of the stages no longer exists or was closed. Refresh the page.",
  erro_ao_gravar: "Couldn't save right now. Try again in a moment.",
};

export function RegrasDeConversaoMeta({
  etapas,
  regras,
  idioma,
  conexaoDireta,
}: {
  etapas: EtapaAberta[];
  regras: RegraDeConversaoMeta[];
  idioma: Idioma;
  /**
   * A organização tem linha de conexão direta com a Meta. Sem ela, o único
   * caminho do evento é o canal da conversa — e é isso que decide o aviso de
   * `eventoDaEtapaTemSaida`.
   */
  conexaoDireta: boolean;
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
          ? { enabled: r.enabled, metaEvent: r.metaEvent }
          : {
              enabled: false,
              metaEvent: eventoRecomendadoParaMeta(e.nome, conexaoDireta) ?? "LeadSubmitted",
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
        const sugestao = eventoRecomendadoParaMeta(e.nome, conexaoDireta);
        if (!sugestao) continue;
        novo[e.id] = { enabled: true, metaEvent: sugestao };
      }
      return novo;
    });
    toast.message(t("Recommended stages turned on. Review and save."));
  }

  function salvar() {
    startTransition(async () => {
      const resultado = await salvarRegrasDeConversaoMeta(
        etapas.map((e) => {
          const r = rascunhos[e.id]!;
          return { stage_id: e.id, enabled: r.enabled, meta_event: r.metaEvent };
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
        {t("Create a pipeline with stages to choose what each stage reports to Meta.")}
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-4 p-6" data-testid="regras-meta-por-etapa">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h3 className="font-medium">{t("What each pipeline stage reports to Meta")}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {t(
              "Beyond the sale, Meta can learn who received a quote or booked. Each stage that is on sends its event once per deal, when the deal enters it, and the ad learns before the sale closes.",
            )}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-sm text-muted-foreground" data-testid="etapas-meta-enviando">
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
            <li key={e.id} className="rounded-md border p-4" data-testid={`regra-meta-${e.id}`}>
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium">{e.nome}</p>
                  <p className="text-xs text-muted-foreground">
                    {e.funil}
                    {" · "}
                    {r.enabled ? t(rotuloDoEventoDaMeta(r.metaEvent)) : t("sends no event")}
                  </p>
                </div>
                <Switch
                  aria-label={t("Send an event to Meta at this stage")}
                  checked={r.enabled}
                  onCheckedChange={(v) => mudar(e.id, { enabled: v })}
                />
              </div>

              {r.enabled && (
                <div className="mt-4 flex flex-col gap-2 md:max-w-sm">
                  <Label htmlFor={`evento-meta-${e.id}`}>{t("Event sent to Meta")}</Label>
                  <select
                    id={`evento-meta-${e.id}`}
                    className="rounded-md border bg-background p-2 text-sm"
                    value={r.metaEvent}
                    onChange={(ev) => mudar(e.id, { metaEvent: ev.target.value as EventoDaMeta })}
                  >
                    {EVENTOS_DA_META.map((ev) => (
                      <option key={ev.valor} value={ev.valor}>
                        {t(ev.rotulo)} ({ev.valor})
                      </option>
                    ))}
                  </select>
                  {r.metaEvent === "LeadSubmitted" && (
                    <p className="text-xs text-amber-700 dark:text-amber-300">
                      {t(
                        "Eligible Click-to-WhatsApp ad leads already report their birth. This rule separately reports entry into this stage.",
                      )}
                    </p>
                  )}
                </div>
              )}

              {/*
                #2457: o aviso sai NO ATO da escolha, e não dias depois, no
                Histórico. A lista é `EVENTOS_DE_ETAPA_NO_CANAL` — a mesma que o
                envio e o texto da pendência usam —, então a tela nunca oferece
                um evento que o envio recusa nem se cala sobre um que ele aceita.
                A compra não entra: não é opção de etapa.
              */}
              {r.enabled && !eventoDaEtapaTemSaida(r.metaEvent, conexaoDireta) && (
                <p
                  role="alert"
                  data-testid={`aviso-evento-fora-do-canal-${e.id}`}
                  className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
                >
                  {t(
                    "This event is not relayed by the conversation channel. For this stage, pick one of these",
                  )}
                  {" — "}
                  {EVENTOS_DE_ETAPA_NO_CANAL.map((evento) => t(rotuloDoEventoDaMeta(evento))).join(
                    ", ",
                  )}
                  {" — "}
                  {t("or set up the Meta direct connection in the form above.")}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <p className="text-xs text-muted-foreground">
        {t(
          "Events only go out when the deal changes stage — by the team, the AI or an automation — and only for people who came from a Meta ad. They go out with no value: the value goes with the purchase. Moves made before the rule was turned on are not sent.",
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
