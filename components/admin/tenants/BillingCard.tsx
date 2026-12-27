"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { CopyPaymentLink } from "@/components/admin/billing/CopyPaymentLink";
import { showApiError } from "@/components/feedback/ApiErrorToast";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { payerDocument } from "@/lib/billing/document";
import { STATE_LABEL } from "@/lib/billing/labels";
import type { SubscriptionState } from "@/lib/billing/vocabulary";
import { useIdioma } from "@/lib/i18n/LanguageProvider";

export interface CardPlan {
  id: string;
  nome: string;
  arquivado_em: string | null;
}

export interface CardSubscription {
  plano_id: string;
  estado: SubscriptionState;
  trial_ate: string | null;
  prazo_extra_ate: string | null;
  provedor: string | null;
  plano_agendado_id: string | null;
  proximo_vencimento: string | null;
}

export function endOfDay(dia: string): string {
  return new Date(`${dia}T23:59:59`).toISOString();
}

export const OVERAGE_MESSAGE = {
  assentos: "Revoke access for {n} person(s) in Team.",
  canais: "Delete {n} number(s) in Connections.",
} as const;
type RecursoExcedente = keyof typeof OVERAGE_MESSAGE;

export function whatToRemove(err: unknown): Array<{ recurso: RecursoExcedente; n: number }> {
  if (!(err instanceof ApiError) || err.code !== "plan_limit_reached") return [];
  const excedente = err.details?.excedente;
  if (typeof excedente !== "object" || excedente === null) return [];
  return (Object.keys(OVERAGE_MESSAGE) as RecursoExcedente[]).flatMap((recurso) => {
    const n = (excedente as Record<string, unknown>)[recurso];
    return typeof n === "number" && n > 0 ? [{ recurso, n }] : [];
  });
}

export function BillingCard({
  orgId,
  planos,
  assinatura,
  suspensaPorCobranca,
  rotuloAntigo,
  pedeDocumento = false,
  documentoDoCadastro = null,
}: {
  orgId: string;
  planos: readonly CardPlan[];
  assinatura: CardSubscription | null;
  suspensaPorCobranca: boolean;
  rotuloAntigo: string | null;
  pedeDocumento?: boolean;
  documentoDoCadastro?: string | null;
}) {
  const t = useT();
  const idioma = useIdioma();
  const router = useRouter();
  const queryClient = useQueryClient();
  const ativos = planos.filter((p) => p.arquivado_em === null);
  const [escolhido, setEscolhido] = useState(ativos[0]?.id ?? "");
  const [prazo, setPrazo] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [remover, setRemover] = useState<ReturnType<typeof whatToRemove>>([]);
  const [documento, setDocumento] = useState(documentoDoCadastro ?? "");
  const [link, setLink] = useState<string | null>(null);
  const documentoNormalizado = payerDocument(documento);
  const documentoErrado = documento.trim() !== "" && documentoNormalizado === null;
  const base = `/api/v1/admin/tenants/${orgId}/subscription`;
  const data = new Intl.DateTimeFormat(idioma, { dateStyle: "short" });
  const nomeDoPlano = (id: string) => planos.find((p) => p.id === id)?.nome ?? "—";

  async function agir(acao: () => Promise<unknown>, sucesso: string | ((resultado: unknown) => string)) {
    setOcupado(true);
    setRemover([]);
    try {
      const resultado = await acao();
      setLink(null);
      toast.success(typeof sucesso === "string" ? sucesso : sucesso(resultado));
      router.refresh();
      await queryClient.invalidateQueries({ queryKey: ["admin", "tenant", orgId] });
    } catch (err) {
      const lista = whatToRemove(err);
      if (lista.length > 0) setRemover(lista);
      else showApiError(err);
    } finally {
      setOcupado(false);
    }
  }

  async function gerarLink() {
    setOcupado(true);
    try {
      const r = await apiClient.post<{ data: { url: string } }>(
        `${base}/checkout`,
        pedeDocumento && documentoNormalizado !== null ? { documento: documentoNormalizado } : {},
      );
      setLink(r.data.url);
      router.refresh();
      await queryClient.invalidateQueries({ queryKey: ["admin", "tenant", orgId] });
    } catch (err) {
      showApiError(err);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <Card className="space-y-4 p-6" aria-labelledby="cobranca-do-tenant">
      <h2 id="cobranca-do-tenant" className="text-base font-semibold">{t("Billing")}</h2>
      {suspensaPorCobranca && (
        <p role="status" className="text-sm text-warning-fg">
          {t("Suspended for non-payment. Giving an extension or making it exempt reactivates it immediately.")}
        </p>
      )}
      {assinatura ? (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">{t("Plan")}</dt>
          <dd>{nomeDoPlano(assinatura.plano_id)}</dd>
          {assinatura.plano_agendado_id && (
            <>
              <dt className="text-muted-foreground">{t("New plan")}</dt>
              <dd>
                {nomeDoPlano(assinatura.plano_agendado_id)}
                {assinatura.proximo_vencimento && `, ${t("starting at")} ${data.format(new Date(assinatura.proximo_vencimento))}`}
              </dd>
            </>
          )}
          <dt className="text-muted-foreground">{t("Status")}</dt>
          <dd>{t(STATE_LABEL[assinatura.estado])}</dd>
          {assinatura.trial_ate && (
            <>
              <dt className="text-muted-foreground">{t("Free trial until")}</dt>
              <dd>{data.format(new Date(assinatura.trial_ate))}</dd>
            </>
          )}
          {assinatura.prazo_extra_ate && (
            <>
              <dt className="text-muted-foreground">{t("Extension until")}</dt>
              <dd>{data.format(new Date(assinatura.prazo_extra_ate))}</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="text-sm text-muted-foreground">{t("Exempt: doesn't pay and has no limits.")}</p>
      )}
      {rotuloAntigo && (
        <p className="text-xs text-muted-foreground">
          {t("Old label:")} {rotuloAntigo}
        </p>
      )}

      {assinatura && assinatura.estado !== "ativa" && (
        <div className="space-y-2">
          {pedeDocumento && (
            <div className="space-y-1">
              <Label htmlFor="documento-do-pagador">{t("Payer's tax ID (CPF or CNPJ)")}</Label>
              <Input
                id="documento-do-pagador"
                className="max-w-xs"
                autoComplete="off"
                value={documento}
                onChange={(e) => setDocumento(e.target.value)}
                aria-invalid={documentoErrado}
                aria-describedby="documento-do-pagador-ajuda"
              />
              <p id="documento-do-pagador-ajuda" className="text-xs text-muted-foreground">
                {documentoErrado
                  ? t("Check the tax ID (CPF or CNPJ): the digits don't match.")
                  : t("Goes straight to Asaas, which issues the charge to this document; it isn't stored in this system.")}
              </p>
            </div>
          )}
          <Button
            variant="outline"
            disabled={ocupado || (pedeDocumento && documentoNormalizado === null)}
            onClick={() => void gerarLink()}
          >
            {t("Generate payment link")}
          </Button>
          {link && (
            <div className="space-y-1">
              <Label htmlFor="link-de-pagamento">{t("Payment link")}</Label>
              <div className="flex flex-wrap items-center gap-2">
                <Input id="link-de-pagamento" className="max-w-md" readOnly value={link} onFocus={(e) => e.currentTarget.select()} />
                <CopyPaymentLink link={link} />
              </div>
              <p className="text-xs text-muted-foreground">{t("Send it to the company. If the link expires, generate it again.")}</p>
            </div>
          )}
        </div>
      )}

      {remover.length > 0 && (
        <div role="alert" className="rounded-md border p-3 text-sm text-warning-fg">
          <p className="font-medium">{t("Current usage doesn't fit in the chosen plan. To change, first:")}</p>
          <ul className="mt-1 list-disc pl-5">
            {remover.map(({ recurso, n }) => (
              <li key={recurso}>{t(OVERAGE_MESSAGE[recurso]).replace("{n}", String(n))}</li>
            ))}
          </ul>
        </div>
      )}

      {ativos.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {t("No active plan to choose.")}{" "}
          <a className="underline" href="/admin/billing">
            {t("Create a plan in Billing")}
          </a>
        </p>
      )}

      {ativos.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="plano-da-empresa">{t("Company plan")}</Label>
            <select
              id="plano-da-empresa"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={escolhido}
              onChange={(e) => setEscolhido(e.target.value)}
            >
              {ativos.map((p) => (
                <option key={p.id} value={p.id}>{p.nome}</option>
              ))}
            </select>
          </div>
          {assinatura ? (
            <Button
              disabled={ocupado || !escolhido}
              onClick={() =>
                agir(
                  () => apiClient.patch(base, { plano_id: escolhido }),
                  (r) =>
                    t(
                      (r as { data?: { plano_agendado_id?: string | null } } | null)?.data?.plano_agendado_id
                        ? "Change scheduled: the new plan applies from the next paid charge."
                        : "Plan changed.",
                    ),
                )
              }
            >
              {t("Change plan")}
            </Button>
          ) : (
            <Button disabled={ocupado || !escolhido} onClick={() => agir(() => apiClient.post(base, { plano_id: escolhido }), t("Plan assigned."))}>
              {t("Assign plan")}
            </Button>
          )}
        </div>
      )}

      {(assinatura || suspensaPorCobranca) && (
        <div className="flex flex-wrap items-end gap-2">
          {assinatura && (
            <>
              <div className="space-y-1">
                <Label htmlFor="prazo-ate">{t("Extend until")}</Label>
                <Input id="prazo-ate" type="date" value={prazo} onChange={(e) => setPrazo(e.target.value)} />
              </div>
              <Button
                variant="outline"
                disabled={ocupado || !prazo}
                onClick={() => agir(() => apiClient.post(`${base}/prazo`, { ate: endOfDay(prazo) }), t("Extension granted."))}
              >
                {t("Give extension")}
              </Button>
            </>
          )}
          <Button variant="outline" disabled={ocupado} onClick={() => agir(() => apiClient.delete(base), t("The company is now exempt."))}>
            {t("Make exempt")}
          </Button>
        </div>
      )}
    </Card>
  );
}
