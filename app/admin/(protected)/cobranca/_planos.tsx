"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { signupRequiresPlanSelection } from "@/lib/cobranca/cadastro";
import { CURRENCIES, type Interval, type Currency } from "@/lib/cobranca/vocabulario";
import { useIdioma } from "@/lib/i18n/IdiomaProvider";
import { formatCents } from "@/lib/money";
import { novoPlanoSchema } from "@/lib/schemas/cobranca-plano";

/** A `cobranca_planos` plan as received by the screen (COLUNAS_DO_PLANO). */
export interface PlanoDaTela {
  id: string;
  nome: string;
  preco_cents: number;
  /** Plan currency (migration 9332). Selected only on creation. */
  moeda: Currency;
  intervalo: Interval;
  trial_dias: number;
  max_assentos: number | null;
  max_canais: number | null;
  teto_ia_usd_cents: number | null;
  padrao_no_cadastro: boolean;
  /** false = only the owner can assign it (negotiated plan); the company cannot see or select it. */
  oferecido_ao_cliente: boolean;
  arquivado_em: string | null;
}

interface PlanFields {
  nome: string;
  preco: string;
  moeda: Currency;
  intervalo: Interval;
  trial_dias: string;
  max_assentos: string;
  max_canais: string;
  teto_ia: string;
}

const EMPTY: PlanFields = { nome: "", preco: "", moeda: "BRL", intervalo: "mes", trial_dias: "14", max_assentos: "", max_canais: "", teto_ia: "" };
const FIELDS_WARNING =
  "Check the plan fields: price from 5.00 in the plan's currency, free trial from 0 to 90 days and limits from 1.";

const toCents = (v: string) => Math.round(Number(v.replace(",", ".")) * 100);
const integerOrNull = (v: string) => (v.trim() === "" ? null : Number(v));
const decimal = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");

/** Request body accepted by plan routes. An empty limit field means no limit (null). */
function buildPlanBody(c: PlanFields) {
  return {
    nome: c.nome.trim(),
    preco_cents: toCents(c.preco),
    intervalo: c.intervalo,
    trial_dias: Number(c.trial_dias),
    max_assentos: integerOrNull(c.max_assentos),
    max_canais: integerOrNull(c.max_canais),
    teto_ia_usd_cents: c.teto_ia.trim() === "" ? null : toCents(c.teto_ia),
  };
}

function fieldsFrom(p: PlanoDaTela): PlanFields {
  return {
    nome: p.nome,
    preco: decimal(p.preco_cents),
    moeda: p.moeda,
    intervalo: p.intervalo,
    trial_dias: String(p.trial_dias),
    max_assentos: p.max_assentos === null ? "" : String(p.max_assentos),
    max_canais: p.max_canais === null ? "" : String(p.max_canais),
    teto_ia: p.teto_ia_usd_cents === null ? "" : decimal(p.teto_ia_usd_cents),
  };
}

/**
 * Installation plans (billing spec §9, Plans tab): create, edit,
 * archive, and mark the sign-up plan.
 */
export function PlanosDaInstalacao({ planos: plans }: { planos: readonly PlanoDaTela[] }) {
  const t = useT();
  const idioma = useIdioma();
  const router = useRouter();
  const [fields, setFields] = useState<PlanFields>(EMPTY);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const usd = new Intl.NumberFormat(idioma, { style: "currency", currency: "USD" });
  const fieldProps = (k: Exclude<keyof PlanFields, "intervalo" | "moeda">) => ({
    value: fields[k],
    onChange: (e: ChangeEvent<HTMLInputElement>) => setFields({ ...fields, [k]: e.target.value }),
  });
  const formatLimit = (n: number | null) => (n === null ? t("no limit") : String(n));

  async function savePlan(e: FormEvent) {
    e.preventDefault();
    const body = buildPlanBody(fields);
    if (!novoPlanoSchema.safeParse(body).success) {
      toast.error(t(FIELDS_WARNING));
      return;
    }
    setSaving(true);
    try {
      // Currency is sent only on creation: editing does not change a plan's currency (migration 9332).
      if (editingId) await apiClient.patch(`/api/v1/admin/cobranca/planos/${editingId}`, body);
      else await apiClient.post("/api/v1/admin/cobranca/planos", { ...body, moeda: fields.moeda });
      toast.success(t("Plan saved."));
      setFields(EMPTY);
      setEditingId(null);
      router.refresh();
    } catch (err) {
      showApiError(err);
    } finally {
      setSaving(false);
    }
  }

  async function changePlan(id: string, body: Record<string, unknown>) {
    try {
      await apiClient.patch(`/api/v1/admin/cobranca/planos/${id}`, body);
      router.refresh();
    } catch (err) {
      showApiError(err);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_1fr]">
      <form onSubmit={savePlan} className="space-y-3 rounded-lg border p-4" aria-label={editingId ? t("Edit plan") : t("New plan")}>
        <h3 className="text-sm font-semibold">{editingId ? t("Edit plan") : t("New plan")}</h3>
        <div className="space-y-1">
          <Label htmlFor="plano-nome">{t("Plan name")}</Label>
          <Input id="plano-nome" maxLength={60} {...fieldProps("nome")} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="plano-moeda">{t("Currency")}</Label>
            <select
              id="plano-moeda"
              className="h-9 w-full rounded-md border bg-background px-2 text-sm disabled:opacity-60"
              value={fields.moeda}
              disabled={editingId !== null}
              onChange={(e) => setFields({ ...fields, moeda: e.target.value as Currency })}
            >
              {CURRENCIES.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="plano-preco">{`${t("Price")} (${fields.moeda})`}</Label>
            <Input id="plano-preco" inputMode="decimal" {...fieldProps("preco")} />
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="plano-intervalo">{t("Billing interval")}</Label>
            <select
              id="plano-intervalo"
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={fields.intervalo}
              onChange={(e) => setFields({ ...fields, intervalo: e.target.value as Interval })}
            >
              <option value="mes">{t("Monthly")}</option>
              <option value="ano">{t("Annual")}</option>
            </select>
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="plano-trial">{t("Free trial days")}</Label>
          <Input id="plano-trial" inputMode="numeric" aria-describedby="plano-trial-dica" {...fieldProps("trial_dias")} />
          <p id="plano-trial-dica" className="text-xs text-muted-foreground">
            {t("0 = paid entry: a company that joins this plan stays suspended until the first payment.")}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label htmlFor="plano-assentos">{t("Maximum people")}</Label>
            <Input id="plano-assentos" inputMode="numeric" {...fieldProps("max_assentos")} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="plano-canais">{t("Maximum connected numbers")}</Label>
            <Input id="plano-canais" inputMode="numeric" {...fieldProps("max_canais")} />
          </div>
        </div>
        <div className="space-y-1">
          <Label htmlFor="plano-ia">{t("Monthly AI usage cap (US$)")}</Label>
          <Input id="plano-ia" inputMode="decimal" {...fieldProps("teto_ia")} />
        </div>
        <p className="text-xs text-muted-foreground">{t("Leave a limit empty for no limit.")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={saving}>
            {editingId ? t("Save changes") : t("Save plan")}
          </Button>
          {editingId && (
            <Button type="button" variant="ghost" onClick={() => { setEditingId(null); setFields(EMPTY); }}>
              {t("Cancel editing")}
            </Button>
          )}
        </div>
      </form>

      <div className="space-y-2">
        {/* The trigger criterion from 0679 (doc 146): with an offered plan and no default, anyone signing up must choose. */}
        {signupRequiresPlanSelection({
          padraoId: plans.find((p) => p.padrao_no_cadastro && !p.arquivado_em)?.id ?? null,
          oferecidos: plans.filter((p) => p.oferecido_ao_cliente && !p.arquivado_em),
        }) && (
          <p role="status" className="rounded-md border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm dark:border-amber-500/30 dark:bg-amber-950/20">
            {t("No plan is marked for sign-up. Anyone signing up has to choose a plan, “Sign in with Google” disappears from the sign-up screen, and companies created without a plan through the integration are rejected. Use “Use at sign-up” on a plan.")}
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          {t("A plan's price and interval lock once someone subscribes to it: to change them, archive it and create another one.")}
        </p>
        {plans.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("No plans yet. Create the first one in the form above: name, price, free trial days and, if you want, the limits. Then assign it to each company in its panel, under Tenants.")}
          </p>
        ) : (
          <ul className="space-y-2">
            {plans.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-medium">
                    {p.nome}
                    {p.padrao_no_cadastro && <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-xs">{t("Sign-up plan")}</span>}
                    {p.arquivado_em && <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-xs">{t("Archived")}</span>}
                    {!p.oferecido_ao_cliente && <span className="ml-2 rounded-md bg-muted px-1.5 py-0.5 text-xs">{t("Only you assign")}</span>}
                  </p>
                  <p className="text-muted-foreground">
                    {formatCents(p.preco_cents, p.moeda)} {p.intervalo === "mes" ? t("per month") : t("per year")} · {p.trial_dias} {t("trial days")}
                  </p>
                  <p className="text-muted-foreground">
                    {t("People")}: {formatLimit(p.max_assentos)} · {t("Connected numbers")}: {formatLimit(p.max_canais)} · {t("AI")}:{" "}
                    {p.teto_ia_usd_cents === null ? t("no limit") : usd.format(p.teto_ia_usd_cents / 100)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" onClick={() => { setEditingId(p.id); setFields(fieldsFrom(p)); }}>
                    {t("Edit")}
                  </Button>
                  {!p.arquivado_em && (
                    <Button size="sm" variant="outline" onClick={() => changePlan(p.id, { padrao_no_cadastro: !p.padrao_no_cadastro })}>
                      {p.padrao_no_cadastro ? t("Remove from sign-up") : t("Use at sign-up")}
                    </Button>
                  )}
                  {!p.arquivado_em && (
                    <Button size="sm" variant="outline" onClick={() => changePlan(p.id, { oferecido_ao_cliente: !p.oferecido_ao_cliente })}>
                      {p.oferecido_ao_cliente ? t("Hide from companies") : t("Show to companies")}
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => changePlan(p.id, { arquivado: !p.arquivado_em })}>
                    {p.arquivado_em ? t("Unarchive") : t("Archive")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
