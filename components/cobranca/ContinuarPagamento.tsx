"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { documentoDoPagador, exigeDocumento } from "@/lib/cobranca/documento";
import { linkDePagamentoSeguro } from "@/lib/cobranca/link";
import { abrirNoNavegador } from "@/lib/cobranca/navegar";
import type { ProvedorDeCobranca } from "@/lib/cobranca/vocabulario";
import { useT } from "@/lib/i18n/IdiomaProvider";

const BASE = "/api/v1/cobranca/assinatura";
type Props = {
  temIntencao: boolean;
  automatico: boolean;
  provedor: ProvedorDeCobranca | null;
  clienteExiste: boolean;
  documentoInicial: string | null;
  voltou: boolean;
  cancelada?: boolean;
};

export function ContinuarPagamento(p: Props) {
  const t = useT();
  const router = useRouter();
  const [document, setDocument] = useState(p.documentoInicial ?? "");
  const [busy, setBusy] = useState(false);
  const [messageLocal, setMessage] = useState<string | null>(p.cancelada ? t("Canceled") : null);
  const [failed, setFailed] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const inFlight = useRef(false);
  const started = useRef(false);
  const mounted = useRef(true);
  const requestsDocument = exigeDocumento(p.provedor, p.clienteExiste);
  const normalized = documentoDoPagador(document);
  const errorDocument = document.trim() !== "" && normalized === null;

  const openPayment = useCallback((url: string) => {
    const safe = linkDePagamentoSeguro(url);
    if (!safe) throw new Error("link_invalido");
    window.history.replaceState(window.history.state, "", "/cobranca/contratar?retomar=1");
    setLink(safe);
    abrirNoNavegador(safe);
  }, []);

  const prepare = useCallback(async (byIntent: boolean) => {
    if (inFlight.current || !p.provedor || (requestsDocument && normalized === null)) return;
    inFlight.current = true;
    setBusy(true); setFailed(false); setMessage(t("Preparing your payment…"));
    try {
      const { data } = await apiClient.post<{ data: { url: string } }>(`${BASE}/checkout`, {
        volta: "contratacao",
        ...(byIntent ? { continuar_cadastro: true } : {}),
        ...(requestsDocument ? { documento: normalized } : {}),
      }, { timeoutMs: 90_000 });
      if (mounted.current) openPayment(data.url);
    } catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && e.code === "pagamento_em_andamento") {
        const existing = linkDePagamentoSeguro(e.details?.link_de_pagamento as string | undefined);
        if (existing) { openPayment(existing); return; }
      }
      if (e instanceof ApiError && e.code === "state_conflict") router.refresh();
      setFailed(true);
      setMessage(t(e instanceof ApiError ? e.message : "We couldn't prepare your payment. Try again."));
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [openPayment, normalized, p.provedor, requestsDocument, router, t]);

  const check = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setFailed(false); setMessage(t("Confirming your payment…"));
    try {
      const { data } = await apiClient.post<{ data: { estado: string | null; org_operante: boolean } }>(`${BASE}/sincronizar`, {});
      if (!mounted.current) return;
      if (data.estado === "cancelada") {
        setMessage(t("Canceled"));
        router.refresh();
        return;
      }
      if (data.estado === "ativa" && data.org_operante) {
        router.replace("/onboarding/welcome");
        router.refresh();
        return;
      }
      setMessage(t("We haven't detected the payment confirmation yet. You can resume the payment or check again in a moment."));
      router.refresh();
    } catch (e) {
      if (mounted.current) {
        setFailed(true);
        setMessage(t(e instanceof ApiError ? e.message : "We couldn't check the payment. Try again."));
      }
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }, [router, t]);

  useEffect(() => {
    mounted.current = true;
    let canceled = false;
    queueMicrotask(() => {
      if (canceled || started.current) return;
      started.current = true;
      if (p.voltou) void check();
      else if (p.automatico && (!requestsDocument || documentoDoPagador(p.documentoInicial ?? "") !== null)) void prepare(true);
    });
    return () => { canceled = true; mounted.current = false; };
  }, [check, p.automatico, p.documentoInicial, p.voltou, requestsDocument, prepare]);

  return (
    <div className="space-y-4">
      {!p.temIntencao && <p className="text-sm">{t("Review the plan and period above before continuing to payment.")}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void prepare(p.temIntencao); }} className="space-y-4">
        {requestsDocument && (
          <div className="space-y-2">
            <Label htmlFor="documento-da-contratacao">{t("Payer's tax ID (CPF or CNPJ)")}</Label>
            <Input id="documento-da-contratacao" autoComplete="off" maxLength={32} value={document}
              onChange={(e) => setDocument(e.target.value)} aria-invalid={errorDocument}
              aria-describedby="documento-da-contratacao-ajuda" disabled={busy} />
            <p id="documento-da-contratacao-ajuda" className="text-sm text-muted-foreground">
              {t(errorDocument ? "Check the tax ID (CPF or CNPJ): the digits don't match." : "Required to issue the charge in Asaas. The document goes to the provider and is not stored here beyond the company's registered tax ID (CNPJ).")}
            </p>
          </div>
        )}
        {!p.provedor ? (
          <p role="alert">{t("Billing is not available yet. Contact whoever manages the system; your plan is saved.")}</p>
        ) : (
          <Button className="w-full" type="submit" disabled={busy || (requestsDocument && normalized === null)}>
            {t(busy ? "Please wait…" : failed ? "Try again" : "Continue to payment")}
          </Button>
        )}
      </form>
      {link && <Button asChild variant="outline"><a href={link}>{t("Resume payment")}</a></Button>}
      {(p.clienteExiste || link || p.voltou) && (
        <Button type="button" variant="outline" disabled={busy} onClick={() => void check()}>{t("I've paid: check payment")}</Button>
      )}
      {messageLocal && <p role={failed ? "alert" : "status"} aria-live="polite" className="text-sm">{messageLocal}</p>}
      {p.provedor === "asaas" && <p className="text-sm text-muted-foreground">{t("Payment processed by Asaas. Choose from the methods available on the invoice; future charges follow the terms shown by the provider.")}</p>}
    </div>
  );
}
