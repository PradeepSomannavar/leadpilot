"use client";

import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
/**
 * O card de orçamento de IA — a peça que, até a 0159, mentia POR DEFAULT.
 *
 * ═══ O QUE ESTAVA ERRADO ═══
 *
 * 1. A frase "a IA pausa ao chegar no limite" era falsa para 100% das
 *    instalações: a tela editava `ai_budgets.monthly_limit_cents` e quem barrava
 *    a chamada lia `organizations.settings.llm.monthly_budget_cents` — outro
 *    campo, sem escritor de produto.
 * 2. O dropdown "Ação ao atingir 100%" oferecia "Pausar" e "Desabilitar" como se
 *    fossem futuros diferentes. Não eram: nada no produto os distinguia. Saiu.
 * 3. Os badges "Pausado"/"Desabilitado" liam `is_throttled`/`is_disabled`, que
 *    têm leitor e NENHUM escritor vivo — o card ficava em silêncio exatamente
 *    enquanto o gate recusava a chamada. Agora o estado vem de um
 *    `budget_exceeded` aberto, que é o único produtor real.
 * 4. "0 desativa o orçamento" era um sentinela: um número com dois significados
 *    (e o enforcement lia o oposto — teto 0 bloqueava TUDO). Saiu. "Não quero
 *    limite" é a primeira opção do radio.
 * 5. O valor era formatado em R$ e o número é centavo de DÓLAR
 *    (`lib/agent-engine/edge/llm/pricing.ts` calcula em USD). Quem lia "R$ 50"
 *    tinha um teto ~5x maior do que pensava. Não convertemos moeda (exigiria
 *    fonte de câmbio, dependência externa nova num produto self-host); o rótulo
 *    passa a dizer a unidade real.
 *
 * ═══ A REGRA DE COPY DESTA TELA ═══
 *
 * Cada opção diz o que ACONTECE, e a que para a IA diz também o custo — as
 * conversas vão para a fila humana. Dizer o custo no momento da decisão é o que
 * separa uma escolha de uma armadilha.
 */
import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PISO_DE_TETO_CENTS } from "@/lib/agent-engine/edge/llm/orcamento";
import { useAiBudget, useUpdateBudget, type BudgetStatus } from "@/hooks/ai/useAiBudget";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  initialData?: BudgetStatus;
  isAdmin: boolean;
}

type Modo = BudgetStatus["enforcement_mode"];

/**
 * DÓLAR, e não real. `llm_calls.cost_cents` é centavo de USD — é o que o
 * provedor cobra. Formatar em BRL fazia o dono do negócio ler um teto ~5x maior
 * do que o que estava armando.
 */
const usd = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" });

function fmtCents(cents: number): string {
  return usd.format((cents ?? 0) / 100);
}

function fmtData(iso: string, idioma: string): string {
  return new Date(iso).toLocaleString(idioma, { dateStyle: "short", timeStyle: "short" });
}

/**
 * O mês CORRENTE, escrito por extenso.
 *
 * ⚠️ Não é `status.current_period_start`. Aquela coluna só é preenchida pelo
 * DEFAULT do INSERT (`date_trunc('month', now())::date`), e o único escritor que
 * a atualizaria era o `runBudgetReset` — que nunca teve agendador e foi apagado.
 * O gasto ao lado dela vem de `fn_gasto_de_ia_do_mes`, que soma o MÊS CORRENTE.
 * Numa organização cuja linha nasceu em março, o rótulo dizia "Período iniciado
 * em 2026-03-01" ao lado do gasto de agosto: o rótulo contradizia o número que
 * ele rotula. Derivar da mesma janela da régua é o conserto; ressuscitar um
 * escritor da coluna seria manter dado morto vivo.
 */
function mesCorrente(idioma: string): string {
  const agora = new Date();
  const nome = new Date(Date.UTC(agora.getUTCFullYear(), agora.getUTCMonth(), 1)).toLocaleDateString(
    idioma,
    { month: "long", year: "numeric", timeZone: "UTC" },
  );
  return nome;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

/** A frase de estado. Uma por modo, e todas verdadeiras — essa é a regra. */
function frameDoEstado(
  status: BudgetStatus,
  t: (texto: string) => string = (texto) => texto,
  // Mesmo tratamento do `t`: esta função é auxiliar e não pode chamar hook.
  // Default no padrão do produto, para nenhum chamador quebrar.
  tagDoIdioma = "pt-BR",
): string {
  const efetivoEm = status.enforcement_effective_at;
  if (status.enforcement_mode === "off") {
    return t("This is just for tracking. The AI won't stop on its own due to spend.");
  }
  if (status.enforcement_mode === "avisar") {
    return `${t("We notify when it passes")} ${status.alarm_threshold_pct}% ${t("of the limit. The AI doesn't stop.")}`;
  }
  if (efetivoEm && new Date(efetivoEm).getTime() > Date.now()) {
    return `${t("The stop takes effect on")} ${fmtData(efetivoEm, tagDoIdioma)}. ${t("Until then, we'll just notify you.")}`;
  }
  return (
    `${t("The AI stops responding when it reaches")} ${fmtCents(status.monthly_limit_cents)}. ` +
    t(
      "When that happens, ongoing conversations go to the human support queue and return to automatic mode one by one, from each conversation's header.",
    )
  );
}

/**
 * O kill switch da INSTALAÇÃO. Sem esta faixa, quem escolhe "Parar a IA" numa
 * VPS com a chave afrouxada estaria mexendo num controle que o processo ignora —
 * que é o defeito que este trabalho inteiro existe para consertar.
 */
function avisoDaChave(status: BudgetStatus, t: (texto: string) => string = (texto) => texto): string | null {
  if (status.enforcement_env === "off") {
    return t(
      "Spend protection is off in this installation. Whatever is chosen here won't take effect until someone turns it back on in Optional features › Behavior, in Admin.",
    );
  }
  if (status.enforcement_env === "avisar") {
    return t(
      'In this installation the protection only warns: even with "Stop the AI" chosen, it will keep responding. Whoever administers the installation set it up that way in Optional features › Behavior, in Admin.',
    );
  }
  return null;
}

/**
 * A RESSALVA DE MEDIÇÃO — o furo debaixo de tudo, dito onde a pessoa decide.
 *
 * O produto só sabe calcular o custo de três famílias de modelo
 * (`lib/agent-engine/edge/llm/pricing.ts`, casamento por prefixo). Fora delas o
 * custo é gravado como NULO e o gasto somado fica MENOR que o real — no limite,
 * zero. Um card que promete "Parar a IA ao chegar em US$ X" nessa instalação
 * promete uma parada que nunca dispara. Prometer é pior que não oferecer.
 */
const AVISO_DE_MEDICAO =
  "Part of what the AI spent this month isn't included in this total: the product doesn't know the price of the model in use yet, so the number below is LOWER than the real one and the stop at the limit may not happen. In the meantime, track the spend directly on your AI provider's dashboard.";

export function BudgetCard({ initialData, isAdmin }: Props) {
  const tagDoIdioma = useTagDeIdioma();
  const t = useT();
  const q = useAiBudget({ initialData });
  const status = q.data;

  if (!status) {
    return (
      <Card className="p-4">
        <p className="text-sm text-muted-foreground">{t("Loading budget...")}</p>
      </Card>
    );
  }

  const limit = status.monthly_limit_cents;
  const consumed = status.current_month_consumed_cents;
  const pct = clamp(status.pct, 0, 100);
  const overLimit = status.pct >= 100;
  const chave = avisoDaChave(status, t);

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold tracking-tight">{t("Monthly AI budget")}</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {t("Spend of")} {mesCorrente(tagDoIdioma)} ·{" "}
            {t("amounts in dollars (the currency the AI provider charges in)")}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Um badge só de parada, e ele vem do ÚNICO produtor real: um
              `budget_exceeded` aberto na Central. */}
          {status.blocked_now && <Badge variant="destructive">{t("AI stopped due to spend")}</Badge>}
          {!status.blocked_now && overLimit && limit > 0 && (
            <Badge variant="secondary">{t("Went over the limit")}</Badge>
          )}
          {isAdmin && <EditBudgetDialog status={status} />}
        </div>
      </div>

      {chave && (
        <p className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200">
          {chave}
        </p>
      )}

      {status.gasto_incompleto && (
        <p
          data-testid="aviso-medicao-incompleta"
          className="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs text-amber-900 dark:text-amber-200"
        >
          {t(AVISO_DE_MEDICAO)}
        </p>
      )}

      <div className="mt-4 space-y-2">
        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
          <div
            className={`h-full transition-all ${
              status.pct >= 100
                ? "bg-destructive"
                : status.pct >= status.alarm_threshold_pct
                  ? "bg-amber-500"
                  : "bg-primary"
            }`}
            style={{ width: `${pct}%` }}
            aria-valuenow={pct}
            aria-valuemin={0}
            aria-valuemax={100}
            role="progressbar"
          />
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
          <span>
            <strong>{fmtCents(consumed)}</strong>
            {limit > 0 ? (
              <>
                {" "}
                {t("spent of")} {fmtCents(limit)}
              </>
            ) : (
              <> {t("spent this month")}</>
            )}
          </span>
          <span className="text-muted-foreground">
            {limit > 0 ? (
              <>
                {status.pct.toFixed(0)}% {t("of the limit")} · {frameDoEstado(status, t, tagDoIdioma)}
              </>
            ) : (
              t("No limit set — the AI won't stop on its own due to spend.")
            )}
          </span>
        </div>
      </div>
    </Card>
  );
}

function OpcaoDeModo({
  valor,
  atual,
  titulo,
  corpo,
  onPick,
  disabled,
  motivoBloqueado,
}: {
  valor: Modo;
  atual: Modo;
  titulo: string;
  corpo: string;
  onPick: (v: Modo) => void;
  disabled: boolean;
  motivoBloqueado?: string;
}) {
  const marcado = atual === valor;
  return (
    <label
      data-testid={`opcao-orcamento-${valor}`}
      data-marcada={marcado ? "sim" : "nao"}
      className={`flex items-start gap-3 rounded-lg border p-3 transition-colors ${
        disabled
          ? "cursor-not-allowed border-border opacity-60"
          : marcado
            ? "cursor-pointer border-primary bg-primary/5"
            : "cursor-pointer border-border hover:bg-muted/40"
      }`}
    >
      <input
        type="radio"
        name="orcamento-modo"
        value={valor}
        checked={marcado}
        onChange={() => onPick(valor)}
        disabled={disabled}
        className="mt-1 h-4 w-4 shrink-0 accent-primary"
        aria-label={titulo}
      />
      <span className="space-y-1">
        <span className="block text-sm font-medium">{titulo}</span>
        <span className="block text-xs text-muted-foreground">{corpo}</span>
        {disabled && motivoBloqueado && (
          <span className="block text-xs text-amber-700 dark:text-amber-300">
            {motivoBloqueado}
          </span>
        )}
      </span>
    </label>
  );
}

function EditBudgetDialog({ status }: { status: BudgetStatus }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const update = useUpdateBudget();
  const [limitUsd, setLimitUsd] = useState<string>(
    (status.monthly_limit_cents / 100).toFixed(2),
  );
  const [thresholdPct, setThresholdPct] = useState<number>(status.alarm_threshold_pct);
  const [modo, setModo] = useState<Modo>(status.enforcement_mode);
  const [imediato, setImediato] = useState(false);

  useEffect(() => {
    if (open) {
      setLimitUsd((status.monthly_limit_cents / 100).toFixed(2));
      setThresholdPct(status.alarm_threshold_pct);
      setModo(status.enforcement_mode);
      setImediato(false);
    }
  }, [open, status]);

  // Campo vazio é INVÁLIDO, e não zero: `Number("")` é 0, e cair em "sem teto"
  // por um campo apagado seria desarmar a proteção sem ninguém escolher isso.
  const digitado = limitUsd.trim();
  const valorUsd = digitado === "" ? Number.NaN : Number(digitado.replace(",", "."));
  const centsValidos = Number.isFinite(valorUsd) && valorUsd >= 0;
  const centsDigitados = centsValidos ? Math.round(valorUsd * 100) : 0;
  const tetoParaCopy = centsValidos ? centsDigitados : status.monthly_limit_cents;

  // A ESCADA, na tela. O servidor recusa `off → bloquear` com 422; aqui a opção
  // nasce desabilitada com o motivo escrito, para que ninguém descubra a regra
  // por uma mensagem de erro.
  const pularDegrau = status.enforcement_mode === "off";
  // O piso NÃO desabilita o radio: quem já está em "Parar a IA" e digita um
  // valor baixo continua com a opção marcada (um radio marcado e desabilitado
  // parece defeito) — o que trava é o salvar, com o motivo escrito ao lado do
  // campo que ofende.
  //
  // ⚠️ VALE PARA `avisar` TAMBÉM (espelha o 422 da rota): "Me avisar ao passar de
  // 80% de US$ 0,00" era salvável, e produzia um aviso PERMANENTE e falso na
  // Central — a condição do limiar vira `gasto >= 0`, sempre verdadeira, e o
  // retrato exigia `gasto < 0`. Quem quer acompanhar sem limite escolhe "Só
  // acompanhar".
  const tetoInsuficiente = modo !== "off" && centsValidos && centsDigitados < PISO_DE_TETO_CENTS;
  const armando = modo === "bloquear" && status.enforcement_mode !== "bloquear";
  // Um só lugar decide o limiar que a cópia MOSTRA e que o payload MANDA: dois
  // cálculos separados é como a frase e o dado passam a discordar. O 50..99 é o
  // CHECK do banco; campo apagado vira 0 no `Number("")` e o clamp o sobe.
  const limiarEfetivo = Number.isFinite(thresholdPct)
    ? clamp(Math.round(thresholdPct), 50, 99)
    : status.alarm_threshold_pct;

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!centsValidos || tetoInsuficiente) return;
    update.mutate(
      {
        enforcement_mode: modo,
        monthly_limit_cents: centsDigitados,
        alarm_threshold_pct: limiarEfetivo,
        ...(armando && imediato ? { confirmar_imediato: true } : {}),
      },
      { onSuccess: () => setOpen(false) },
    );
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          {t("Edit limit")}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("AI budget")}</DialogTitle>
          <DialogDescription>
            {t(
              "Choose what happens when the month's spend reaches the limit. Amounts are in dollars — that's the currency the AI provider charges in.",
            )}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="space-y-2">
            <OpcaoDeModo
              valor="off"
              atual={modo}
              onPick={setModo}
              disabled={update.isPending}
              titulo={t("Just monitor")}
              corpo={t("The AI never stops due to spend. You see the number on this screen and decide what to do.")}
            />
            <OpcaoDeModo
              valor="avisar"
              atual={modo}
              onPick={setModo}
              disabled={update.isPending}
              titulo={`${t("Notify me when it passes")} ${limiarEfetivo}% ${t("of")} ${fmtCents(tetoParaCopy)}`}
              corpo={t("We open a notification in the Notification center. The AI keeps responding normally.")}
            />
            <OpcaoDeModo
              valor="bloquear"
              atual={modo}
              onPick={setModo}
              disabled={update.isPending || pularDegrau}
              titulo={`${t("Stop the AI when it reaches")} ${fmtCents(tetoParaCopy)}`}
              corpo={
                t(
                  'Ongoing conversations go to the human support queue — no one is left without a response, but someone has to reply. Each one returns to automatic mode via the "Return to automatic" button in its header.',
                ) +
                (status.gasto_incompleto
                  ? " " +
                    t(
                      "⚠️ Attention: the product doesn't know the price of the model in use yet, so the measured spend is lower than the real one and this stop may not trigger.",
                    )
                  : "")
              }
              {...(pularDegrau
                ? {
                    // A regra do servidor é de ESTADO, não de tempo (`modoAntes !==
                    // 'off'`). O texto anterior dizia "depois de um tempo em Me
                    // avisar" e prometia uma janela que o código não garante: dá
                    // para salvar "Me avisar", reabrir e armar a parada em segundos.
                    // Quem garante tempo é a carência de 72h — e é dela que a frase
                    // fala agora.
                    motivoBloqueado: t(
                      'Available after saving "Notify me" — and once you arm the stop, it only takes effect 72 hours later.',
                    ),
                  }
                : {})}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="limit-usd">{t("Monthly limit (US$)")}</Label>
            <Input
              id="limit-usd"
              type="number"
              min={0}
              step="0.01"
              value={limitUsd}
              onChange={(e) => setLimitUsd(e.target.value)}
              aria-invalid={tetoInsuficiente || !centsValidos}
            />
            {tetoInsuficiente && (
              <p className="text-xs text-destructive">
                {t("To notify or stop at the limit, it needs to be at least")}{" "}
                {fmtCents(PISO_DE_TETO_CENTS)} {t("per month. Below that it isn't a budget of")}{" "}
                {t(
                  'a conversation — it\'s a typo. If you just want to track spending with no limit, choose "Just track".',
                )}
              </p>
            )}
          </div>

          {modo !== "off" && (
            <div className="space-y-1.5">
              <Label htmlFor="threshold-pct">{t("Notify when it reaches (% of the limit)")}</Label>
              <Input
                id="threshold-pct"
                type="number"
                min={50}
                max={99}
                step={1}
                value={thresholdPct}
                onChange={(e) => setThresholdPct(Number(e.target.value))}
              />
            </div>
          )}

          {armando && (
            <div className="space-y-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3">
              <p className="text-xs">
                {t("The stop takes effect")} <strong>72 {t("hours")}</strong> {t("after saving. It's the time for you to see the alert arrive before any conversation stalls.")}
              </p>
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={imediato}
                  onChange={(e) => setImediato(e.target.checked)}
                  className="h-4 w-4 accent-primary"
                />
                {t("Take effect now, without waiting the 72 hours")}
              </label>
            </div>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setOpen(false)}
              disabled={update.isPending}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={update.isPending || !centsValidos || tetoInsuficiente}>
              {update.isPending ? t("Saving...") : t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
