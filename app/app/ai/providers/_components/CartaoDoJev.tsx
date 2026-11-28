"use client";

/** The "Jev — quick decisions" card in the providers panel. */
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { AddCredentialDialog } from "@/app/app/ai/credentials/_components/AddCredentialDialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { descreverErroDeValidacao } from "@/lib/ai/credenciais/erro-de-validacao";
import type { EstadoDaTarefa } from "@/lib/ai/decisao/config";
import { PROVEDOR_DO_JEV } from "@/lib/ai/decisao/credencial";
import type { OrigemDoJev } from "@/lib/ai/decisao/origem";
import { ROTEADOR_SOB_DEMANDA, ROTEADOR_SOB_DEMANDA_SEM_IA, TAREFA_DO_CLIMA, TAREFAS_DO_JEV, tarefaPodeDecidir } from "@/lib/ai/decisao/tarefas";
import { O_QUE_FAZER_DO_JEV } from "@/lib/ai/decisao/textos";
import type { ProvedorComChave } from "@/lib/ai/pontos/provedores";

/** Response shape for `GET /api/v1/ai/jev` (`app/api/v1/ai/jev/route.ts`). */
export interface DadosDoJev {
  provedor: { rotulo: string; quandoUsar: string; ondePegarAChave: string; prefixoDaChave: string };
  chave: {
    existe: boolean;
    validada: boolean;
    credencial_id: string | null;
    rotulo: string | null;
    erro_de_validacao: string | null;
  };
  config: {
    ligado: boolean;
    modo: "observacao" | "decide";
    modo_roteador?: "comparacao" | "sob_demanda";
    aceite: { em: string; por: string } | null;
  };
  tarefas: Array<{ id: string; rotulo: string; oQueOJevFaz: string }>;
  /**
   * State of each task, as resolved by the route. Missing from the previous
   * image response (a page left open during rollback):
   */
  por_tarefa?: TarefaNoCartao[];
  tem_ia_de_sempre: boolean;
  /**
   * The router's usual AI, checked by the turn before letting Jev route alone
   * (`temIaDeSempre`).
   */
  roteador_tem_ia_de_sempre?: boolean;
  numeros: {
    dias: number;
    decisoes: number;
    /** `null` when no measurement has a known price. */
    custo_cents: number | null;
    /** Some measurements came from versions without a table price, so the sum is partial. */
    custo_incompleto: boolean;
    latencia_media_ms: number | null;
    reservas: number;
    /** Conversations where Jev's score fell below the human handoff threshold. */
    irritados: number;
    observacao: {
      dias: number;
      comparadas: number;
      concordaram: number;
      /** Manipulation only: how many comparisons had a strong alert from Jev alone. */
      so_o_jev_alto?: number;
      /** Climate only: calculation used the N most recent messages, not the full period. */
      teto_da_amostra?: number;
    };
  };
  /** `tarefa`: label of the failed task. Missing from the previous image. */
  ultima_falha: { motivo: string | null; em: string; tarefa?: string | null } | null;
  /**
   * WHERE JEV currently responds from (`@/lib/ai/decisao/origem`): TypeSafe
   * directly or through OpenRouter.
   */
  origem?: OrigemDoJev;
  /**
   * What the organization already has in OpenRouter, so the card can offer
   * REUSE instead of requiring a separate TypeSafe key.
   */
  openrouter?: { disponivel: boolean; rotulo: string | null };
  pode_editar: boolean;
}

export interface TarefaNoCartao {
  id: string;
  ponto: string | null;
  rotulo: string;
  oQueFaz: string;
  estado: EstadoDaTarefa;
  /** State it will enter if Jev is enabled now. If absent, climate uses `modo`. */
  ao_ligar?: EstadoDaTarefa;
  /** Started automatically; no one has chosen a state yet. */
  novo: boolean;
  /**
   * Agreement with the usual AI over the last few days. Missing from the
   * previous image response, where only climate had it in `numeros.observacao`.
   */
  observacao?: Agreement | null;
  /** Only cascading tasks, which Jev answers where today's rule said no: */
  percebidos?: { dias: number; mensagens: number; conversas: Array<{ href: string; em: string }> } | null;
  /**
   * The safety layer it monitors is disabled for the organization: the turn
   * does not ask, and the task never runs. Missing from the previous image.
   */
  sem_camada?: boolean;
  /**
   * Router task when the organization has no active intent router: the turn
   * does not choose an agent, leaving nothing to compare. Missing previously.
   */
  sem_roteador?: boolean;
  /**
   * Request tasks when automated support does not run on any number:
   */
  sem_atendente?: "externo" | "ninguem_no_ar" | null;
  /**
   * Follow-up task when no published follow-up has the "Classify (AI)" step:
   */
  sem_fluxo?: boolean;
}

  /** Something outside Jev prevents it from running in any state: layer, router, responder, or flow. */
const stopped = (t: TarefaNoCartao) =>
  t.sem_camada === true ||
  t.sem_roteador === true ||
  t.sem_fluxo === true ||
  (t.sem_atendente !== undefined && t.sem_atendente !== null);

  /** The task can run now; it is neither disabled nor paused. */
const runs = (t: TarefaNoCartao) => t.estado !== "desligada" && !stopped(t);

type Agreement = DadosDoJev["numeros"]["observacao"];

  /** Task agreement; climate's still comes in `numeros` in the previous image. */
function taskAgreement(task: TarefaNoCartao, d: DadosDoJev): Agreement | null {
  return task.observacao ?? (task.id === TAREFA_DO_CLIMA.id ? d.numeros.observacao : null);
}

/**
 * How the task resumes when Jev is enabled (`ao_ligar`, from the route).
 * The previous image only had climate's `modo`, which was misleading on its own:
 */
function stateWhenEnabled(task: TarefaNoCartao, d: DadosDoJev): EstadoDaTarefa {
  if (task.ao_ligar) return task.ao_ligar;
  if (task.id === TAREFA_DO_CLIMA.id) return d.config.modo === "decide" ? "decidindo" : "observando";
  return "observando";
}

function cardTasks(d: DadosDoJev): TarefaNoCartao[] {
  if (d.por_tarefa) return d.por_tarefa;
  return [
    {
      id: TAREFA_DO_CLIMA.id,
      ponto: TAREFA_DO_CLIMA.ponto,
      rotulo: TAREFA_DO_CLIMA.rotulo,
      oQueFaz: TAREFA_DO_CLIMA.oQueFaz,
      estado: d.config.modo === "decide" ? "decidindo" : "observando",
      novo: false,
    },
  ];
}

/**
 * PATCH body that sets a task's state. Climate changes through `modo`, the
 * field introduced in wave 1:
 */
function changeBody(task: TarefaNoCartao, state: EstadoDaTarefa) {
  if (task.id === TAREFA_DO_CLIMA.id && state !== "desligada") {
    return { modo: state === "decidindo" ? "decide" : "observacao" };
  }
  return { tarefa: task.id, estado: state };
}

type State =
  | "sem_chave"
  | "chave_nao_validada"
  | "pronto"
  | "observando"
  | "decidindo"
  | "sozinho"
  | "em_pausa"
  | "parado";

function jevState(d: DadosDoJev): State {
  if (d.config.ligado) {
    // Without a key that passed validation, enabled Jev measures nothing
    // (the worker uses only validated keys). A "Deciding" badge would be false.
    if (!d.chave.validada) return "parado";
    // Use each TASK's state, not `modo`: disabled climate retains its previous
    // `modo`, and "Observing" here would falsely imply it is measuring.
    const tasks = cardTasks(d);
    const climateTask = tasks.find((t) => t.id === TAREFA_DO_CLIMA.id);
    // Without the usual AI there is no comparison or fallback: the worker
    // lets Jev decide climate in any state except disabled.
    if (!d.tem_ia_de_sempre && climateTask && climateTask.estado !== "desligada") return "sozinho";
    // A task paused by its layer does not measure and should not affect the card state.
    const running = tasks.filter(runs);
    if (running.some(decide)) return "decidindo";
    if (running.length > 0) return "observando";
    return "em_pausa";
  }
  if (!d.chave.existe) return "sem_chave";
  if (!d.chave.validada) return "chave_nao_validada";
  return "pronto";
}

/**
 * Jev may be "Deciding" while a task is still only observing. The badge and
 * card-wide message cannot speak for every task:
 */
function decidesPartly(d: DadosDoJev): boolean {
  return cardTasks(d).some((t) => runs(t) && !decide(t));
}

/**
 * Get the registered task: its "Decide" copy (`aoDecidir`, `aoDecidirNoPonto`)
 * varies because the meaning of deciding differs by task.
 */
const fromRegistry = (taskId: string) => TAREFAS_DO_JEV.find((x) => x.id === taskId);

/** A cascading task does not decide in place of today's rule. */
const notifiesTeam = (taskId: string) => fromRegistry(taskId)?.familia === "cascata";

/**
 * Does the task offer "Let Jev decide" (or "Notify the team")? A task that
 * only observes in this version does not; the route would reject the request.
 */
const canDecide = (taskId: string) => {
  const registry = fromRegistry(taskId);
  return registry === undefined || tarefaPodeDecidir(registry);
};

/**
 * The task DECIDES in place of today's mechanism. A cascading task that
 * notifies the team does not:
 */
const decide = (t: TarefaNoCartao) => t.estado === "decidindo" && !notifiesTeam(t.id);

/**
 * Running tasks by family: those Jev compares with the usual AI, and
 * cascading tasks that only count messages containing a request today's rule ...
 */
function runningTasks(d: DadosDoJev): { comparam: number; daParaDeixarDecidir: boolean; cascata: number; avisando: boolean } {
  const running = cardTasks(d).filter(runs);
  const cascata = running.filter((t) => notifiesTeam(t.id));
  const comparam = running.filter((t) => !notifiesTeam(t.id));
  return {
    comparam: comparam.length,
    // If all comparable tasks can only observe (such as follow-up),
    // "before letting Jev decide" would promise a button that does not exist.
    daParaDeixarDecidir: comparam.some((t) => canDecide(t.id)),
    cascata: cascata.length,
    avisando: cascata.some((t) => t.estado === "decidindo"),
  };
}

/** Card message for observe mode, accurate for the tasks that actually run. */
function observingCopy(d: DadosDoJev, t: (text: string) => string): string {
  const r = runningTasks(d);
  if (r.comparam === 0) {
    return r.avisando
      ? t("Observing — Jev counts the messages in which the client makes a request that today's rule didn't recognize, and notifies the team in the Notification center. It decides nothing in the conversation.")
      : t("Observing — Jev only counts the messages in which the client makes a request that today's rule didn't recognize. Nothing changes in the conversation.");
  }
  if (!r.daParaDeixarDecidir) {
    if (r.cascata === 0) return t("Observing — your usual AI decides, and Jev is only compared with it.");
    return r.avisando
      ? t("Observing — where Jev compares, your usual AI decides, and Jev is only compared with it. For client requests, it counts the messages in which today's rule didn't recognize the request, and notifies the team.")
      : t("Observing — where Jev compares, your usual AI decides, and Jev is only compared with it. For client requests, it only counts the messages in which today's rule didn't recognize the request.");
  }
  if (r.cascata === 0) return t("Observing — your usual AI still decides. Compare the two before letting Jev decide.");
  return r.avisando
    ? t("Observing — where Jev compares, your usual AI still decides: compare the two before letting Jev decide. For client requests, it counts the messages in which today's rule didn't recognize the request, and notifies the team.")
    : t("Observing — where Jev compares, your usual AI still decides: compare the two before letting Jev decide. For client requests, it only counts the messages in which today's rule didn't recognize the request.");
}

/** Card message for decide mode; "partly" also includes tasks that only notify the team. */
function decidingCopy(d: DadosDoJev, t: (text: string) => string): string {
  if (!decidesPartly(d)) return t("Deciding — each task below says what Jev decides in it.");
  return runningTasks(d).avisando
    ? t("Partly deciding — each task below says whether Jev decides, only observes, or notifies the team in it.")
    : t("Deciding in part — each task below says whether Jev decides or only observes in it.");
}

/**
 * Jev's state for `pontoId`, used by that point's card row.
 */
/**
 * The effective router mode: on-demand applies only when the organization has
 * the usual AI (decision B in doc 89). Without it, the turn compares and the
 * card must say the same.
 */
function routerOnDemand(d: DadosDoJev): boolean {
  return d.config.modo_roteador === "sob_demanda" && d.roteador_tem_ia_de_sempre === true;
}

/** Origin from the response; if missing (previous image), use the default path. */
const cardOrigin = (d: DadosDoJev): OrigemDoJev => d.origem ?? "typesafe";

/**
 * Credential provider used by THIS origin (`lib/ai/decisao/origem`): Jev's
 * TypeSafe key or the organization's OpenRouter credential.
 */
const cardCredentialProvider = (d: DadosDoJev): ProvedorComChave =>
  cardOrigin(d) === "openrouter" ? "openrouter" : PROVEDOR_DO_JEV;

export function jevNoPonto(
  d: DadosDoJev | null,
  pointId: string,
): "observacao" | "sozinho" | { decide: string } | null {
  if (!d?.config.ligado || !d.chave.validada) return null;
  const task = cardTasks(d).find((t) => t.ponto === pointId);
  if (!task || !runs(task)) return null;
  // The usual AI is climate's (`tem_ia_de_sempre`), and only climate decides
  // without it (DEC-012 #5).
  if (!d.tem_ia_de_sempre && task.id === TAREFA_DO_CLIMA.id) return "sozinho";
  if (task.estado !== "decidindo") return "observacao";
  const frase = task.id === "roteador" && routerOnDemand(d)
    ? ROTEADOR_SOB_DEMANDA : fromRegistry(task.id)?.aoDecidirNoPonto;
  return frase === undefined ? null : { decide: frase };
}

type Response = { data?: DadosDoJev; error?: { message?: string } };

/** One route read. Its error message is already written for operators. */
async function fetchJevData(
  t: (text: string) => string,
): Promise<{ dados: DadosDoJev } | { erro: string }> {
  try {
    const res = await fetch("/api/v1/ai/jev");
    const json = (await res.json().catch(() => null)) as Response | null;
    if (res.ok && json?.data) return { dados: json.data };
    return { erro: json?.error?.message ? t(json.error.message) : t("Couldn't load the card right now.") };
  } catch {
    return { erro: t("Couldn't reach the server. Check your internet connection and try again.") };
  }
}

/** Load the card. Kept here because the point card also reads it. */
export function useDadosDoJev() {
  const t = useT();
  const [data, setData] = useState<DadosDoJev | null>(null);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((r: { dados: DadosDoJev } | { erro: string }) => {
    if ("erro" in r) {
      setError(r.erro);
      return;
    }
    setError(null);
    setData(r.dados);
  }, []);

  const reload = useCallback(async () => apply(await fetchJevData(t)), [apply, t]);

  useEffect(() => {
    // The first read resolves AFTER the effect (no setState in its body);
    // discard responses for a card that has already unmounted.
    let vivo = true;
    void fetchJevData(t).then((r) => {
      if (vivo) apply(r);
    });
    return () => {
      vivo = false;
    };
  }, [apply, t]);

  return { dados: data, erro: error, recarregar: reload };
}

export function CartaoDoJev({
  dados: data,
  erro: error,
  recarregar: reload,
}: {
  dados: DadosDoJev | null;
  erro: string | null;
  recarregar: () => Promise<void>;
}) {
  const t = useT();

  if (error) {
    return (
      <Card className="mb-6 border-destructive/40 p-4" data-testid="cartao-do-jev">
        <h2 className="text-base font-semibold">{t("Couldn't load Jev's card")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{error}</p>
        <Button className="mt-3" size="sm" variant="outline" onClick={() => void reload()}>
          {t("Try again")}
        </Button>
      </Card>
    );
  }
  // No skeleton: the card renders when ready without blocking the rest of the panel.
  if (!data) return null;

  const state = jevState(data);
  const enabled = data.config.ligado;

  return (
    <Card className="mb-6 p-4" data-testid="cartao-do-jev" data-estado={state}>
      {/* On mobile the badge moves below the title and the description uses the
          full width: alongside it, the badge squeezed text into a narrow
          column (measured at 375 px). From `sm` upward, the badge sits on the right. */}
      <div className="grid gap-x-3 gap-y-1 sm:grid-cols-[minmax(0,1fr)_auto]">
        <h2 className="text-base font-semibold">{t("Jev — quick decisions")}</h2>
        <div className="sm:col-start-2 sm:row-start-1">
          <StateBadge estado={state} emParte={state === "decidindo" && decidesPartly(data)} />
        </div>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{t(data.provedor.quandoUsar)}</p>
      </div>

      {/* DEC-012 #2: healthcare users send sensitive data (LGPD), and the
          TypeSafe contract must cover it. The product does not store the industry
          as a category, so everyone sees a conditional warning.
          Transfer to the USA is already covered by the consent below. */}
      <p className="mt-3 rounded-md bg-warning-bg p-3 text-sm text-warning-fg" data-testid="jev-aviso-area-saude">
        {t(
          "If your company is in healthcare: the messages Jev reads may contain health data, which the LGPD treats as sensitive. Before turning it on, check with whoever handles the company's LGPD whether the TypeSafe contract covers that kind of data.",
        )}
      </p>

      {/* After pasting a key, nothing confirmed that it WORKS: this line states
          the test result in words (the ✓ is decorative). The provider
          name follows the origin: through OpenRouter, validation was performed by
          OpenRouter, using the same key as the conversation. */}
      {data.chave.validada && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-success-fg" data-testid="jev-chave-conferida">
          <span aria-hidden>✓</span>
          {cardOrigin(data) === "openrouter"
            ? t("Key verified at OpenRouter")
            : t("Key verified with TypeSafe")}
        </p>
      )}

      <ResponseOrigin dados={data} recarregar={reload} />

      {state === "sem_chave" && <NoKey dados={data} recarregar={reload} />}

      {/* Also while Jev is enabled: rotating to an invalid or
          deactivated key silences it, and this is where users learn why. */}
      {!data.chave.validada && (data.chave.existe || enabled) && (
        <KeyProblem dados={data} recarregar={reload} />
      )}

      {state === "pronto" && <ReadyToEnable dados={data} recarregar={reload} />}

      {/* Missing primary AI is NOT reported here: the page header already
          warns about it, and the status line ("Decidindo sozinho — …") explains its effect
          on Jev. Repeating it inside the card while Jev worked made it look like
          a Jev error. */}

      {enabled && <Enabled dados={data} estado={state} recarregar={reload} />}

      {!data.pode_editar && state !== "sem_chave" && (
        <p className="mt-3 text-xs text-muted-foreground">{t("Only those who administer the company can change Jev.")}</p>
      )}
    </Card>
  );
}

function StateBadge({ estado: state, emParte: partly }: { estado: State; emParte: boolean }) {
  const t = useT();
  if (state === "observando") return <Badge variant="info">{t("Observing")}</Badge>;
  if (state === "decidindo") return <Badge variant="success">{partly ? t("Decides partly") : t("Deciding")}</Badge>;
  if (state === "sozinho") return <Badge variant="warning">{t("Deciding on its own")}</Badge>;
  if (state === "parado") return <Badge variant="warning">{t("Stopped")}</Badge>;
  if (state === "em_pausa") return <Badge variant="neutral">{t("Paused")}</Badge>;
  return <Badge variant="neutral">{t("Off")}</Badge>;
}

/** WHERE JEV RESPONDS FROM (`lib/ai/decisao/origem`). */
function ResponseOrigin({ dados: data, recarregar: reload }: { dados: DadosDoJev; recarregar: () => Promise<void> }) {
  const t = useT();
  const { mudar: change, enviando: submitting } = useChangeJev(reload);
  const origem = cardOrigin(data);
  const canReuse = data.openrouter?.disponivel === true;
  // The saved consent covered only TypeSafe AI. Switching to OpenRouter
  // requires consent again before PATCH (the route rejects it without consent).
  const [confirmingOpenRouter, setConfirmingOpenRouter] = useState(false);
  const [consented, setConsented] = useState(false);
  const choose = (newKey: string) => {
    if (newKey === "openrouter" && data.config.aceite !== null) {
      setConsented(false);
      setConfirmingOpenRouter(true);
      return;
    }
    setConfirmingOpenRouter(false);
    void change({ origem: newKey }, t("Jev source saved."));
  };

  return (
    <div className="mt-4 space-y-1" data-testid="jev-origem">
      <label htmlFor="jev-origem-escolha" className="block text-xs font-medium">
        {t("Where Jev answers from")}
      </label>
      <select
        id="jev-origem-escolha"
        className="block w-full max-w-md rounded-md border bg-background p-2 text-sm"
        value={confirmingOpenRouter ? "openrouter" : origem}
        disabled={!data.pode_editar || submitting}
        onChange={(e) => choose(e.target.value)}
      >
        <option value="typesafe">{t("TypeSafe AI (own key)")}</option>
        <option value="openrouter">{t("OpenRouter (reuses the OpenRouter credential)")}</option>
      </select>
      {confirmingOpenRouter && (
        <div className="max-w-2xl rounded-md border border-border p-3 text-sm" data-testid="jev-origem-aceite">
          <div className="flex items-start gap-2">
            <input
              id="jev-origem-aceite"
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
              checked={consented}
              onChange={(e) => setConsented(e.target.checked)}
            />
            <label htmlFor="jev-origem-aceite" className="text-sm">
              {t(
                "I agree to sending each customer message, one at a time and without the rest of the conversation, to TypeSafe AI, through OpenRouter, in the United States.",
              )}
            </label>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={!consented || submitting}
              onClick={() => {
                setConfirmingOpenRouter(false);
                void change({ origem: "openrouter", aceite_lgpd: true }, t("Jev source saved."));
              }}
            >
              {t("Switch to OpenRouter")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => setConfirmingOpenRouter(false)}>
              {t("Cancel")}
            </Button>
          </div>
        </div>
      )}
      {origem === "openrouter" ? (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="jev-origem-openrouter">
          {canReuse
            ? t(
                "Jev answers through OpenRouter using this company's OpenRouter credential — the same key as the conversation, with no second account and no second key.",
              )
            : t(
                "For Jev to answer through OpenRouter, add the OpenRouter key in Credentials. It's the same key your conversation AI uses.",
              )}
        </p>
      ) : (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="jev-origem-typesafe">
          {t("Jev answers directly on TypeSafe AI, with its key added in Credentials.")}
        </p>
      )}
      {canReuse && origem === "typesafe" && (
        <p className="max-w-2xl text-xs text-muted-foreground" data-testid="jev-origem-pode-reaproveitar">
          {t("This company already has a verified OpenRouter credential: Jev can use it without adding a new key.")}
        </p>
      )}
    </div>
  );
}

function NoKey({ dados: data, recarregar: reload }: { dados: DadosDoJev; recarregar: () => Promise<void> }) {
  const t = useT();
  const [pasting, setPasting] = useState(false);
  const viaOpenRouter = cardOrigin(data) === "openrouter";

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button asChild size="sm" variant="outline">
        <a href={data.provedor.ondePegarAChave} target="_blank" rel="noreferrer">
          {viaOpenRouter ? t("Get the key at OpenRouter") : t("Get the key from TypeSafe")}
        </a>
      </Button>
      {data.pode_editar ? (
        <>
          <Button size="sm" onClick={() => setPasting(true)}>
            {t("Paste the key")}
          </Button>
          <AddCredentialDialog
            open={pasting}
            onOpenChange={setPasting}
            providerInicial={cardCredentialProvider(data)}
            aoSalvar={() => {
              void reload();
  // Key validation runs after the response (see the create route), with
              // a 5 s limit:
              setTimeout(() => void reload(), 3000);
              setTimeout(() => void reload(), 8000);
            }}
          />
        </>
      ) : (
        <p className="text-xs text-muted-foreground">
          {t("Only those who administer the company can paste the key and turn on Jev.")}
        </p>
      )}
      {/* Jev is paid separately through a TypeSafe account: without this sentence,
          users discovered the credit requirement only through failure. Through OpenRouter,
          billing uses the company's existing OpenRouter key — and the sentence changes. */}
      <p className="w-full text-xs text-muted-foreground" data-testid="jev-como-pegar-a-chave">
        {viaOpenRouter ? (
          t(
            "You don't need a second account: Jev via OpenRouter uses this company's OpenRouter credential, and OpenRouter itself bills the usage. The key starts with",
          )
        ) : (
          t(
            "To get the key, you create an account on TypeSafe AI and add credit: each message measured costs a fraction of a cent, charged there. The key starts with",
          )
        )}{" "}
        <span className="font-mono">{data.provedor.prefixoDaChave}</span>
      </p>
    </div>
  );
}

function KeyProblem({ dados: data, recarregar: reload }: { dados: DadosDoJev; recarregar: () => Promise<void> }) {
  const t = useT();
  const [testing, setTesting] = useState(false);
  // Name the rejecting provider according to the credential origin. For
  // OpenRouter, OpenRouter rejected it (issue #2947); blaming TypeSafe would
  // point to the wrong key.
  const viaOpenRouter = cardOrigin(data) === "openrouter";
  const error = descreverErroDeValidacao(data.chave.erro_de_validacao, cardCredentialProvider(data));
  const motivo = !data.chave.existe
    ? t("Jev is turned on, but without an active key: in the meantime, it doesn’t measure anything.")
    : !data.chave.erro_de_validacao
      ? data.pode_editar
        ? t("The key is being tested. If this message doesn’t disappear in a few seconds, click “Test again”.")
        : t("The key is being tested. If this message doesn't go away in a few seconds, reload the page.")
      : error.generico
        ? t("Couldn't test the key. Try again in a moment.")
        : t(error.frase);

  async function test() {
    setTesting(true);
    try {
      const res = await fetch(`/api/v1/ai/credentials/${data.chave.credencial_id}/revalidate`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      const json = (await res.json().catch(() => null)) as {
        data?: { validated_at: string | null };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        toast.error(
          json?.error?.message
            ? t(json.error.message)
            : t("Couldn't test the key right now. Try again in a moment."),
        );
      }
      else if (json?.data?.validated_at) toast.success(t("The key passed the test."));
      else toast.error(t("The key did not pass the test."));
      await reload();
    } catch {
      toast.error(t("couldn't reach the server"));
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="mt-4 rounded-md bg-warning-bg p-3 text-sm text-warning-fg" data-testid="jev-chave">
      {/* The raw code stays in `title` for investigation — never in the sentence. */}
      <p title={data.chave.erro_de_validacao ?? undefined}>{motivo}</p>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {data.pode_editar && data.chave.credencial_id && (
          <Button size="sm" variant="outline" disabled={testing} onClick={() => void test()}>
            {testing ? t("Testing…") : t("Test again")}
          </Button>
        )}
        {/* "Gere uma nova" needs a destination: a rejected key links to its
            ORIGIN provider — through OpenRouter, to OpenRouter. */}
        {error.chaveErrada && (
          <a
            className="text-xs underline underline-offset-4"
            href={data.provedor.ondePegarAChave}
            target="_blank"
            rel="noreferrer"
          >
            {viaOpenRouter ? t("Get a new key at OpenRouter") : t("Get a new key on TypeSafe")}
          </a>
        )}
        <Link className="text-xs underline underline-offset-4" href="/app/ai/credentials">
          {t("Change the key in Credentials")}
        </Link>
      </div>
    </div>
  );
}

/** PATCH Jev's route, show the resume notice, and reload the card. */
function useChangeJev(reload: () => Promise<void>) {
  const t = useT();
  const [submitting, setSubmitting] = useState(false);

  async function change(body: Record<string, unknown>, success: string) {
    setSubmitting(true);
    try {
      const res = await fetch("/api/v1/ai/jev", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      if (!res.ok) {
  // The route's refusal is already written for operators in their language.
        toast.error(json?.error?.message ? t(json.error.message) : t("couldn't save"));
        return;
      }
      toast.success(success);
      await reload();
    } catch {
      toast.error(t("couldn't reach the server"));
    } finally {
      setSubmitting(false);
    }
  }

  return { mudar: change, enviando: submitting };
}

function ReadyToEnable({ dados: data, recarregar: reload }: { dados: DadosDoJev; recarregar: () => Promise<void> }) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const { mudar: change, enviando: submitting } = useChangeJev(reload);
  const [consented, setConsented] = useState(false);
  // Consent belongs to the organization and is requested once (D6): re-enabling does not ask again.
  const consent = data.config.aceite;
  const needsConsent = consent === null;
  // Each task specifies how it resumes. The previous single message described
  // climate as if it were all of Jev, which was wrong when tasks differed.
  const tasks = cardTasks(data).map((task) => ({ tarefa: task, aoLigar: stateWhenEnabled(task, data) }));
  const climate = tasks.find(({ tarefa: task }) => task.id === TAREFA_DO_CLIMA.id);
  const climateAlone = !data.tem_ia_de_sempre && climate !== undefined && climate.aoLigar !== "desligada";
  const climatePausedWithoutAi = !data.tem_ia_de_sempre && climate?.aoLigar === "desligada";
  // What will run when enabled, by family. Keep this message accurate,
  // like the enabled card's message (`fraseObservando`):
  const willRun = tasks.filter(({ tarefa: task, aoLigar: onEnable }) => onEnable !== "desligada" && !stopped(task));
  const comparam = willRun.filter(({ tarefa: task }) => !notifiesTeam(task.id));
  const requests = willRun.filter(({ tarefa: task }) => notifiesTeam(task.id));
  const anyDecides = comparam.some(({ aoLigar: onEnable }) => onEnable === "decidindo");
  // Tasks that will only observe cannot decide in this version (such as
  // follow-up): "before letting Jev decide" would promise a nonexistent button.
  const observam = comparam.filter(({ aoLigar: onEnable }) => onEnable === "observando");
  const observeOnly = observam.length > 0 && observam.every(({ tarefa: task }) => !canDecide(task.id));
  const anyPaused = tasks.some(({ aoLigar: onEnable }) => onEnable === "desligada");

  return (
    <div className="mt-4 space-y-4">
      <div>
        <p className="text-sm font-medium">{t("What Jev will do")}</p>
        <ul className="mt-1 space-y-1 text-sm">
          {tasks.map(({ tarefa: task, aoLigar: onEnable }) => (
            <li key={task.id} data-testid={`jev-ao-ligar-${task.id}`}>
              <span className="font-medium">{t(task.rotulo)}</span>{" "}
              <span className="text-xs text-muted-foreground">
                (
                {onEnable === "desligada"
                  ? t("Paused")
                  : stopped(task)
                    ? t("Doesn't run")
                    : task.id === TAREFA_DO_CLIMA.id && climateAlone
                      ? t("Decides on its own")
                      : onEnable === "decidindo"
                        ? notifiesTeam(task.id)
                          ? t("Notifies the team")
                          : t("Decides")
                        : t("Only observes")}
                )
              </span>
              <span className="text-muted-foreground"> — {t(task.oQueFaz)}</span>
              {/* Before enabling, too: "Não roda" without an explanation left beginners
                  unsure what to do — this is the first impression for users who
                  have not yet published an agent. */}
              {onEnable !== "desligada" && task.sem_atendente === "ninguem_no_ar" && (
                <span className="text-muted-foreground" data-testid={`jev-ao-ligar-sem-atendente-${task.id}`}>
                  {" "}
                  {t("Doesn't run right now: no automated agent is live — Jev is only asked where an agent would reply. Publish an agent on a number, or take an agent off pause, in Agents.")}
                </span>
              )}
              {onEnable !== "desligada" && task.sem_atendente === "externo" && (
                <span className="text-muted-foreground" data-testid={`jev-ao-ligar-sem-atendente-${task.id}`}>
                  {" "}
                  {t("Doesn't run right now: this company's conversations are run by an outside system. Jev is only asked where an automated agent from here would reply.")}
                </span>
              )}
              {onEnable !== "desligada" && task.sem_fluxo === true && (
                <span className="text-muted-foreground" data-testid={`jev-ao-ligar-sem-fluxo-${task.id}`}>
                  {" "}
                  {t("Doesn't run right now: no published follow-up has the “Classify (AI)” step with two or more outputs. Jev only reads the client's reply where your usual AI chooses between outputs — publish a flow with that step in Follow-ups.")}{" "}
                  <Link className="underline underline-offset-4" href="/app/ai/followups">
                    {t("Open follow-ups")}
                  </Link>
                </span>
              )}
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground" data-testid="jev-ao-ligar">
          {climateAlone
            ? t(
                "Without a main AI to measure the mood, Jev starts out deciding on its own for this task: there's no one to compare with and no one to cover for a failure of its own.",
              )
            : comparam.length === 0
              ? null
              : anyDecides
                ? observeOnly
                  ? t(
                      "Where it decides, the choice you made before turning it off applies; where it only observes, your usual AI keeps deciding.",
                    )
                  : t(
                      "Where it decides, the choice you made before turning it off counts; where it only observes, your usual AI keeps deciding, and you compare the two before letting Jev decide.",
                    )
                : observeOnly
                  ? t("Where it only observes, your usual AI keeps deciding.")
                  : t(
                      "Where it only observes, your usual AI keeps deciding, and you compare the two before letting Jev decide.",
                    )}{" "}
          {requests.length > 0 &&
            (requests.some(({ aoLigar: onEnable }) => onEnable === "decidindo")
              ? t(
                  "For client requests, Jev counts the messages in which today's rule didn't recognize the request and notifies the team in the Notification center — it decides nothing in the conversation.",
                )
              : t(
                  "For client requests, Jev only counts the messages in which today's rule didn't recognize the request — nothing changes in the conversation.",
                ))}{" "}
          {anyPaused &&
            t("Paused tasks stay that way: after turning on Jev, turn them back on in the list that appears here.")}{" "}
          {climatePausedWithoutAi &&
            t("Without a main AI, the reactivated mood check goes back to deciding on its own: there's no one to compare with and no one to cover for a Jev failure.")}
        </p>
      </div>

      <div className="rounded-md border border-border p-3 text-sm">
        <p>
          {/* Consent names WHO receives it: through OpenRouter the message reaches it before TypeSafe. */}
          {cardOrigin(data) === "openrouter"
            ? t(
                "When on, each message the customer sends goes to TypeSafe AI, through OpenRouter, in the United States, one at a time and without the rest of the conversation, for Jev to evaluate. Before it leaves, the system removes tax IDs (CPF), phone numbers and emails from the text. With Jev off, nothing is sent.",
              )
            : t(
                "When turned on, every message the client sends goes to TypeSafe AI, in the United States, one at a time and without the rest of the conversation, for Jev to evaluate. Before leaving, the system deletes the CPF, phone number, and email from the text. With Jev off, nothing is sent.",
              )}
        </p>
        {consent === null ? (
          <div className="mt-3 flex items-start gap-2">
            <input
              id="jev-aceite"
              type="checkbox"
              className="mt-0.5 h-4 w-4 accent-[var(--color-accent)]"
              checked={consented}
              onChange={(e) => setConsented(e.target.checked)}
              disabled={!data.pode_editar}
            />
            <label htmlFor="jev-aceite" className="text-sm">
              {cardOrigin(data) === "openrouter"
                ? t(
                    "I agree to sending each customer message, one at a time and without the rest of the conversation, to TypeSafe AI, through OpenRouter, in the United States.",
                  )
                : t(
                    "I agree to sending each client message, one at a time and without the rest of the conversation, to TypeSafe AI, in the United States.",
                  )}
            </label>
          </div>
        ) : (
          <p className="mt-2 text-xs text-muted-foreground">
            {t("Sending accepted by the company on")}{" "}
            {new Date(consent.em).toLocaleDateString(tagDoIdioma)}.
          </p>
        )}
      </div>

      {data.pode_editar && (
        <Button
          size="sm"
          disabled={submitting || (needsConsent && !consented)}
          onClick={() =>
            void change(needsConsent ? { ligado: true, aceite_lgpd: true } : { ligado: true }, t("Jev was turned on."))
          }
        >
          {submitting ? t("Turning on…") : t("Turn on Jev")}
        </Button>
      )}
    </div>
  );
}

function Enabled({
  dados: data,
  estado: state,
  recarregar: reload,
}: {
  dados: DadosDoJev;
  estado: State;
  recarregar: () => Promise<void>;
}) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const { mudar: change, enviando: submitting } = useChangeJev(reload);
  // Task whose "Let Jev decide" action requires confirmation. Only deciding
  // requires it; pausing or returning to observe mode only removes Jev from
  // the customer's path.
  const [pendingConfirmation, setPendingConfirmation] = useState<{ tarefa: TarefaNoCartao; aberto: boolean } | null>(null);
  const n = data.numeros;

  // `cost_cents` is in US cents, and Jev costs a fraction of a cent per
  // message. With two decimal places, a whole week could display "US$ 0.00".
  const usd = new Intl.NumberFormat(tagDoIdioma, {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
  const seconds = new Intl.NumberFormat(tagDoIdioma, { maximumFractionDigits: 1 });
  const integerFormatter = new Intl.NumberFormat(tagDoIdioma);
  // Show each task's state and button only while Jev is actually measuring,
  // including while paused (the place to re-enable a disabled task).
  const running = state === "observando" || state === "decidindo" || state === "em_pausa" || state === "sozinho";
  const allPaused = cardTasks(data).every((t) => t.estado === "desligada");
  const failure = data.ultima_falha;
  const failureCopy: Readonly<Record<string, string>> = O_QUE_FAZER_DO_JEV;
  const whatToDo = failure?.motivo ? failureCopy[failure.motivo] : undefined;

  return (
    <div className="mt-4 space-y-4">
      <p className="text-sm">
        {state === "observando" && observingCopy(data, t)}
        {state === "decidindo" && decidingCopy(data, t)}
        {state === "sozinho" &&
          t(
            "Deciding alone on mood — the company doesn’t yet have a main AI that measures mood, so Jev measures without a backup. The other tasks say below what they do.",
          )}
        {state === "parado" &&
          t("On, but stopped: Jev only goes back to measuring once the key passes the test.")}
        {state === "em_pausa" &&
          (allPaused
            ? t("On, but with all tasks paused: Jev doesn't measure anything until you turn one back on below.")
            : t(
                "On, but no task is running right now: Jev doesn't measure anything. See below what's missing on the ones that say “Doesn't run,” or turn a paused one back on.",
              ))}
      </p>

      {/* One row per task with its state and "Let Jev decide" action. When the
          key is stopped, the card badge already describes every task, so rows
          do not repeat it or offer the button. Without the usual AI, climate
          decides alone and can only be paused; other tasks are unchanged. */}
      <ul className="divide-y divide-border rounded-md border border-border" data-testid="jev-tarefas">
        {cardTasks(data).map((task) => {
          const registry = fromRegistry(task.id);
          const onDecide = task.id === "roteador" && routerOnDemand(data)
            ? ROTEADOR_SOB_DEMANDA : registry?.aoDecidir;
          const notifies = notifiesTeam(task.id);
          const climateAlone = state === "sozinho" && task.id === TAREFA_DO_CLIMA.id;
          const climateWithoutAi = task.id === TAREFA_DO_CLIMA.id && !data.tem_ia_de_sempre;
          return (
          <li
            key={task.id}
            className="space-y-2 p-3"
            data-testid={`jev-tarefa-${task.id}`}
            data-estado={task.estado}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{t(task.rotulo)}</span>
              {running && (
                <Badge
                  variant={
                    climateAlone ? "warning" : runs(task) && task.estado === "decidindo" ? "success" : "neutral"
                  }
                >
                  {/* "Paused" matches the button verb. "Disabled" next to
                      "Pause this task" and Jev's overall "Disable" confused
                      the two states. */}
                  {task.estado === "desligada"
                    ? t("Paused")
                    : stopped(task)
                      ? t("Doesn't run")
                      : climateAlone
                        ? t("Decides on its own")
                        : task.estado === "observando"
                          ? t("Only observes")
                          : notifies
                            ? t("Notifies the team")
                            : t("Decides")}
                </Badge>
              )}
              {/* "Nova": the Portuguese word for task is feminine. The "Novo" key is for a new agent. */}
              {task.novo && <Badge variant="info">{t("New")}</Badge>}
            </div>

            {/* The badge alone explained nothing and never disappeared: explain its
                meaning, and "Manter só observando" (below) removes it. When stopped,
                the task observes nothing — the "Não roda" line explains why. */}
            {running && task.novo && task.estado === "observando" && !stopped(task) && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-nova-${task.id}`}>
                {notifies
                  ? t("Started on its own, only observing: nothing changes until you ask Jev to notify the team.")
                  : canDecide(task.id)
                    ? t("Started on its own, only observing: nothing changes for the client until you let Jev decide.")
                    : t("Started on its own, only observing: nothing changes for the client.")}
              </p>
            )}

            {/* Without this line the task stayed "Só observa", waiting for a
                comparison that never came: turns ask Jev only where regular AI
                is also consulted. Currently only manipulation follows a layer.
                Use the name shown in the agent UI — "Segurança" is only our internal term. */}
            {running && task.estado !== "desligada" && task.sem_camada && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-camada-${task.id}`}>
                {t(
                  "Doesn't run right now: the “Detect attempt to manipulate the assistant” check is off. It applies to the whole company: turn it on by opening any agent, in the “Checks before sending” tab, under “Before the assistant reads.” Jev only asks where your regular AI also asks.",
                )}{" "}
                <Link className="underline underline-offset-4" href="/app/ai/agents">
                  {t("Open the agents")}
                </Link>
              </p>
            )}
            {running && task.estado !== "desligada" && task.sem_roteador && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-roteador-${task.id}`}>
                {t(
                  "Doesn't run right now: no active intent router has intents for Jev to choose from. Jev only chooses the agent where a router already chooses — activate one, with its intents, in Routers.",
                )}{" "}
                <Link className="underline underline-offset-4" href="/app/ai/routers">
                  {t("Open the routers")}
                </Link>
              </p>
            )}
            {running && task.estado !== "desligada" && task.sem_fluxo === true && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-fluxo-${task.id}`}>
                {t(
                  "Doesn't run right now: no published follow-up has the “Classify (AI)” step with two or more outputs. Jev only reads the client's reply where your usual AI chooses between outputs — publish a flow with that step in Follow-ups.",
                )}{" "}
                <Link className="underline underline-offset-4" href="/app/ai/followups">
                  {t("Open follow-ups")}
                </Link>
              </p>
            )}
            {/* Request tasks are consulted only where automatic customer service
                would reply: without it on any number, "Só observa" with "nenhuma
                mensagem" would last forever. */}
            {running && task.estado !== "desligada" && task.sem_atendente === "ninguem_no_ar" && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-atendente-${task.id}`}>
                {t(
                  "Doesn't run right now: no automated agent is live — Jev is only asked where an agent would reply. Publish an agent on a number, or take an agent off pause, in Agents.",
                )}{" "}
                <Link className="underline underline-offset-4" href="/app/ai/agents">
                  {t("Open the agents")}
                </Link>
              </p>
            )}
            {running && task.estado !== "desligada" && task.sem_atendente === "externo" && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-sem-atendente-${task.id}`}>
                {t(
                  "Doesn't run right now: this company's conversations are run by an outside system. Jev is only asked where an automated agent from here would reply.",
                )}
              </p>
            )}

            {/* Without the button, explain why: this task only observes in this version. */}
            {running && runs(task) && registry?.soObserva !== undefined && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-so-observa-${task.id}`}>
                {t(registry.soObserva)}
              </p>
            )}

            {running && runs(task) && task.estado === "decidindo" && onDecide !== undefined && (
              <p className="text-sm text-muted-foreground" data-testid={`jev-decide-${task.id}`}>
                {t(onDecide)}
              </p>
            )}

            {/* Each task's agreement with regular AI — read before
                letting Jev decide. Sentiment counts cases that would call a person; the
                others compare the same label (in `jev_observacoes`). A cascading task has
                no agreement comparison — the existing rule always said no wherever Jev
                was asked — and counts messages where it detected the request. */}
            {running && runs(task) && registry?.familia === "cascata" && task.percebidos && (
              <DetectedTask
                tarefa={task}
                p={task.percebidos}
                frase={registry.percebidos}
                formatar={(n) => integerFormatter.format(n)}
              />
            )}
            {running && runs(task) && task.estado === "observando" && !climateAlone && registry?.familia !== "cascata" && taskAgreement(task, data) !== null && (
              <TaskAgreement
                tarefa={task}
                o={taskAgreement(task, data)!}
                frase={registry?.concordancia ?? TAREFA_DO_CLIMA.concordancia}
                formatar={(n) => integerFormatter.format(n)}
              />
            )}

            {data.pode_editar && running && (
              <div className="flex flex-wrap items-center gap-3">
                {/* Stopped by a layer or without a router, there is nothing to compare before
                    deciding; sentiment without regular AI already decides alone. */}
                {task.estado === "observando" && !stopped(task) && !climateAlone && canDecide(task.id) && (
                  <Button
                    size="sm"
                    disabled={submitting}
                    onClick={() => setPendingConfirmation({ tarefa: task, aberto: true })}
                  >
                    {notifies ? t("Notify the team") : t("Let Jev decide")}
                  </Button>
                )}
                {/* Without this path, users who let Jev decide could return to
                    comparison only by disabling it — and reenabling preserves the saved state. */}
                {task.estado === "decidindo" && !climateAlone && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting}
                    onClick={() =>
                      void change(changeBody(task, "observando"), t("Jev went back to only observing."))
                    }
                  >
                    {t("Go back to only observing")}
                  </Button>
                )}
                {/* Saves the existing state: the "Nova" badge disappears without any other change.
                    When stopped, the task observes nothing — the button would promise otherwise. */}
                {task.novo && task.estado === "observando" && !stopped(task) && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting}
                    onClick={() =>
                      void change(
                        { tarefa: task.id, estado: "observando" },
                        t("The task continues only observing."),
                      )
                    }
                  >
                    {t("Keep only observing")}
                  </Button>
                )}
                {/* One task only, without disabling Jev: a new task begins
                    observing independently (R7), and users who do not want it need
                    an exit that does not take the other tasks with it. */}
                {task.estado !== "desligada" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => void change(changeBody(task, "desligada"), t("The task was paused."))}
                  >
                    {t("Pause this task")}
                  </Button>
                )}
                {/* A paused task resumes observing — never directly deciding.
                    The exception is sentiment without regular AI: there is nothing
                    to compare against, so the worker lets it decide alone (DEC-012 #5).
                    The warning appears BEFORE the click. */}
                {task.estado === "desligada" && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={submitting}
                    onClick={() => void change(changeBody(task, "observando"), t("The task was turned back on."))}
                  >
                    {t("Turn back on")}
                  </Button>
                )}
              </div>
            )}
            {task.id === "roteador" && task.estado === "decidindo" && running && (
              <div className="mt-2 space-y-1 text-xs" data-testid="jev-modo-roteador">
                <label htmlFor="jev-router-mode" className="block font-medium">{t("How the router queries the AIs")}</label>
                <select id="jev-router-mode" className="block rounded-md border bg-background p-2 text-sm"
                  value={routerOnDemand(data) ? "sob_demanda" : "comparacao"} disabled={!data.pode_editar || submitting}
                  onChange={(e) => void change({ modo_roteador: e.target.value }, t("Router mode saved."))}>
                  <option value="comparacao">{t("Compare Jev and the usual AI")}</option>
                  <option value="sob_demanda" disabled={data.roteador_tem_ia_de_sempre !== true}>{t("Jev; usual AI only as fallback")}</option>
                </select>
                {data.roteador_tem_ia_de_sempre !== true ? (
                  <p className="text-muted-foreground" data-testid="jev-modo-roteador-sem-ia">{t(ROTEADOR_SOB_DEMANDA_SEM_IA)}</p>
                ) : (
                  <p className="text-muted-foreground">{routerOnDemand(data)
                    ? t("The usual AI is only called if Jev fails or is unsure.")
                    : t("Both AIs respond; Jev's choice decides.")}</p>
                )}
                <Link href="/app/ai/runs?tab=roteamento" className="underline underline-offset-4">{t("View routing results")}</Link>
              </div>
            )}
            {data.pode_editar && running && task.estado === "desligada" && climateWithoutAi && (
              <p className="text-xs text-muted-foreground" data-testid="jev-religar-clima-sozinho">
                {t(
                  "Without a main AI, the reactivated mood check goes back to deciding on its own: there's no one to compare with and no one to cover for a Jev failure.",
                )}
              </p>
            )}
          </li>
          );
        })}
      </ul>

      <div>
        <p className="text-xs text-muted-foreground">
          {t("In the last")} {n.dias} {t("days")}
        </p>
        {/* Columns follow the CARD width, not the screen width: with the sidebar
            open, an 800 px tablet yielded 3 columns of 117 px and
            split "US$ 0,000049" (130 px) across two lines. 9rem fits the widest
            number; below that, a column moves to the next row. */}
        <dl
          className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(9rem,1fr))] gap-x-6 gap-y-3 border-t border-border pt-3"
          data-testid="jev-numeros"
        >
          {/* Responses, not messages: with multiple tasks, each customer message
              yields one response per task. */}
          <Numero rotulo={t("Jev’s responses")} valor={integerFormatter.format(n.decisoes)} />
          <Numero rotulo={t("Upset clients detected")} valor={integerFormatter.format(n.irritados)} />
          <Numero
            rotulo={t("Cost")}
            valor={n.custo_cents === null ? "—" : usd.format(n.custo_cents / 100)}
          />
          <Numero
            rotulo={t("Average time")}
            valor={n.latencia_media_ms === null ? "—" : `${seconds.format(n.latencia_media_ms / 1000)} s`}
          />
          {/* Without regular AI for sentiment, there is no fallback to measure: a zero
              that never changes only confuses. The router has its own AI, however,
              and its coverage counts here too. */}
          {(data.tem_ia_de_sempre || n.reservas > 0) && (
            <Numero rotulo={t("Times your usual AI covered for Jev")} valor={integerFormatter.format(n.reservas)} />
          )}
        </dl>
        {n.custo_incompleto && (
          <p className="mt-2 text-xs text-muted-foreground" data-testid="jev-custo-parcial">
            {t(
              "Part of the measurements came from a version of Jev with no known price: the cost shown only adds up the others.",
            )}
          </p>
        )}
      </div>

      {failure && (
        <p className="rounded-md bg-warning-bg p-2 text-xs text-warning-fg" data-testid="jev-ultima-falha">
          <span className="font-medium">
            {t("Last failure")}
            {failure.tarefa ? <> — {t(failure.tarefa)}</> : null} ({new Date(failure.em).toLocaleString(tagDoIdioma)}):
          </span>{" "}
          {whatToDo ? t(whatToDo) : t("Jev couldn’t measure.")}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-3">
        {/* `py-1`: a 28 px touch target (previously 20) that still looks like a link. */}
        <Link
          className="inline-block py-1 text-sm underline underline-offset-4"
          href={`/app/ai/runs?provider=${PROVEDOR_DO_JEV}`}
        >
          {t("See Jev’s decisions")}
        </Link>
        {data.pode_editar && (
          <Button
            size="sm"
            variant="ghost"
            disabled={submitting}
            onClick={() => void change({ ligado: false }, t("Jev was turned off."))}
          >
            {t("Turn off")}
          </Button>
        )}
      </div>

      <ConfirmDecide
        modoRoteador={routerOnDemand(data) ? "sob_demanda" : "comparacao"}
        pedido={pendingConfirmation}
        aoFechar={() => setPendingConfirmation((p) => p && { ...p, aberto: false })}
        aoConfirmar={(task) =>
          void change(
            changeBody(task, "decidindo"),
            notifiesTeam(task.id) ? t("Jev now notifies the team.") : t("Now Jev decides."),
          )
        }
      />
    </div>
  );
}

/** "Let Jev decide" changes how every subsequent message is handled. */
function ConfirmDecide({
  modoRoteador: routerMode,
  pedido: request,
  aoFechar: onClose,
  aoConfirmar: onConfirm,
}: {
  modoRoteador?: "comparacao" | "sob_demanda";
  pedido: { tarefa: TarefaNoCartao; aberto: boolean } | null;
  aoFechar: () => void;
  aoConfirmar: (task: TarefaNoCartao) => void;
}) {
  const t = useT();
  const task = request?.tarefa ?? null;
  const effect = task?.id === "roteador" && routerMode === "sob_demanda"
    ? ROTEADOR_SOB_DEMANDA : task ? fromRegistry(task.id)?.aoConfirmarDecidir : undefined;
  const notifies = task !== null && notifiesTeam(task.id);
  return (
    <AlertDialog open={request?.aberto === true} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent data-testid="jev-confirmar-decidir" data-tarefa={task?.id}>
        <AlertDialogHeader>
          <AlertDialogTitle>{notifies ? t("Notify the team?") : t("Let Jev decide?")}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              {task && <p className="font-medium text-foreground">{t(task.rotulo)}</p>}
              {effect !== undefined && <p>{t(effect)}</p>}
              <p>{t("You can go back to only observing whenever you want.")}</p>
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => task && onConfirm(task)}>
            {notifies ? t("Notify the team") : t("Let Jev decide")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function TaskAgreement({
  tarefa: task,
  o,
  frase,
  formatar: format,
}: {
  tarefa: TarefaNoCartao;
  o: Agreement;
  /** What the two agreed on—the task's criterion from the registry. */
  frase: { antes: string; depois: string };
  formatar: (n: number) => string;
}) {
  const t = useT();
  const climate = task.id === TAREFA_DO_CLIMA.id;
  // Climate's test ID comes from wave 1; specs rely on it.
  return (
    <p className="text-sm" data-testid={climate ? "jev-concordancia" : `jev-concordancia-${task.id}`}>
      {o.comparadas === 0 ? (
        t("There are no messages measured by both yet. The comparison will appear here as soon as there are.")
      ) : (
        <>
          {t("In the last")} {o.dias} {t(frase.antes)}{" "}
          {/* Use a proportional font with tabular numerals; monospace in the
              middle of a sentence created wide gaps in "5  of  7". */}
          <span className="font-medium tabular-nums" data-testid={`jev-concordancia-numeros-${task.id}`}>
            {format(o.concordaram)} {t("of")} {format(o.comparadas)}
          </span>{" "}
          {t(frase.depois)}
          {o.teto_da_amostra !== undefined && (
            <>
              {" "}
              {t("The calculation uses only the")} {format(o.teto_da_amostra)} {t("most recent messages of the period.")}
            </>
          )}
          {/* What deciding changes in manipulation: the strong alert only Jev would give. */}
          {o.so_o_jev_alto !== undefined && (
            <>
              {" "}
              {t("Only Jev would give the strong alert in")}{" "}
              <span className="font-medium tabular-nums">{format(o.so_o_jev_alto)}</span>{" "}
              {t("of them — that’s what changes if you let Jev decide.")}
            </>
          )}
        </>
      )}
    </p>
  );
}

/**
 * "In the last 30 days, Jev noticed N messages requesting ... that today's
 * rule did not recognize"—and, when present, the related conversations ...
 */
function DetectedTask({
  tarefa: task,
  p,
  frase,
  formatar: format,
}: {
  tarefa: TarefaNoCartao;
  p: NonNullable<TarefaNoCartao["percebidos"]>;
  /** Registry copy with `{dias}` and `{n}` (the empty-state copy uses only `{dias}`). */
  frase: { nenhuma: string; uma: string; varias: string };
  formatar: (n: number) => string;
}) {
  const t = useT();
  const tagDoIdioma = useTagDeIdioma();
  const when = new Intl.DateTimeFormat(tagDoIdioma, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
  const selected = p.mensagens === 0 ? frase.nenhuma : p.mensagens === 1 ? frase.uma : frase.varias;
  const [before = "", after] = t(selected).replace("{dias}", format(p.dias)).split("{n}");
  return (
    <div className="space-y-1 text-sm">
      <p data-testid={`jev-percebidos-${task.id}`}>
        {before}
        {after !== undefined && (
          <>
            <span className="font-medium tabular-nums">{format(p.mensagens)}</span>
            {after}
          </>
        )}
      </p>
      {p.mensagens > 0 && p.conversas.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1" data-testid={`jev-percebidos-conversas-${task.id}`}>
          <span className="text-muted-foreground">{t("See the conversations:")}</span>
          {p.conversas.map((c) => {
            const em = when.format(new Date(c.em));
            return (
              <Link
                key={c.href}
                className="inline-block py-1 underline underline-offset-4"
                href={c.href}
                aria-label={`${t("Open the conversation for the request from")} ${em}`}
              >
                {em}
              </Link>
            );
          })}
        </p>
      )}
    </div>
  );
}

function Numero({ rotulo: label, valor: value }: { rotulo: string; valor: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-mono text-lg break-words">{value}</dd>
    </div>
  );
}
