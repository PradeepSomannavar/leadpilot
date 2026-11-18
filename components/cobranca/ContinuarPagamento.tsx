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

/** Só POST autenticado prepara pagamento; GET/preview não chama o provedor. */
export function ContinuarPagamento(p: Props) {
  const t = useT();
  const router = useRouter();
  const [documento, setDocumento] = useState(p.documentoInicial ?? "");
  const [ocupado, setOcupado] = useState(false);
  const [recado, setRecado] = useState<string | null>(p.cancelada ? t("Canceled") : null);
  const [falhou, setFalhou] = useState(false);
  const [link, setLink] = useState<string | null>(null);
  const emVoo = useRef(false);
  const iniciou = useRef(false);
  const montado = useRef(true);
  const pedeDocumento = exigeDocumento(p.provedor, p.clienteExiste);
  const normalizado = documentoDoPagador(documento);
  const erroDocumento = documento.trim() !== "" && normalizado === null;

  const abrirPagamento = useCallback((url: string) => {
    const segura = linkDePagamentoSeguro(url);
    if (!segura) throw new Error("link_invalido");
    // Voltar do Asaas mostra a continuação; não redireciona de novo em laço.
    window.history.replaceState(window.history.state, "", "/cobranca/contratar?retomar=1");
    setLink(segura);
    abrirNoNavegador(segura);
  }, []);

  const preparar = useCallback(async (pelaIntencao: boolean) => {
    if (emVoo.current || !p.provedor || (pedeDocumento && normalizado === null)) return;
    emVoo.current = true;
    setOcupado(true); setFalhou(false); setRecado(t("Preparing your payment…"));
    try {
      const { data } = await apiClient.post<{ data: { url: string } }>(`${BASE}/checkout`, {
        volta: "contratacao",
        ...(pelaIntencao ? { continuar_cadastro: true } : {}),
        ...(pedeDocumento ? { documento: normalizado } : {}),
      }, { timeoutMs: 90_000 });
      if (montado.current) abrirPagamento(data.url);
    } catch (e) {
      if (!montado.current) return;
      if (e instanceof ApiError && e.code === "pagamento_em_andamento") {
        const existente = linkDePagamentoSeguro(e.details?.link_de_pagamento as string | undefined);
        if (existente) { abrirPagamento(existente); return; }
      }
      if (e instanceof ApiError && e.code === "state_conflict") router.refresh();
      setFalhou(true);
      setRecado(t(e instanceof ApiError ? e.message : "We couldn't prepare your payment. Try again."));
    } finally {
      emVoo.current = false;
      if (montado.current) setOcupado(false);
    }
  }, [abrirPagamento, normalizado, p.provedor, pedeDocumento, router, t]);

  const conferir = useCallback(async () => {
    if (emVoo.current) return;
    emVoo.current = true; setOcupado(true); setFalhou(false); setRecado(t("Confirming your payment…"));
    try {
      const { data } = await apiClient.post<{ data: { estado: string | null; org_operante: boolean } }>(`${BASE}/sincronizar`, {});
      if (!montado.current) return;
      if (data.estado === "cancelada") {
        setRecado(t("Canceled"));
        router.refresh();
        return;
      }
      if (data.estado === "ativa" && data.org_operante) {
        router.replace("/onboarding/welcome");
        router.refresh();
        return;
      }
      setRecado(t("We haven't detected the payment confirmation yet. You can resume the payment or check again in a moment."));
      router.refresh();
    } catch (e) {
      if (montado.current) {
        setFalhou(true);
        setRecado(t(e instanceof ApiError ? e.message : "We couldn't check the payment. Try again."));
      }
    } finally {
      emVoo.current = false;
      if (montado.current) setOcupado(false);
    }
  }, [router, t]);

  useEffect(() => {
    montado.current = true;
    let cancelado = false;
    // Inicia o efeito externo depois da montagem; o cleanup também cancela a
    // primeira passagem do StrictMode antes de qualquer POST.
    queueMicrotask(() => {
      if (cancelado || iniciou.current) return;
      iniciou.current = true;
      if (p.voltou) void conferir();
      else if (p.automatico && (!pedeDocumento || documentoDoPagador(p.documentoInicial ?? "") !== null)) void preparar(true);
    });
    return () => { cancelado = true; montado.current = false; };
  }, [conferir, p.automatico, p.documentoInicial, p.voltou, pedeDocumento, preparar]);

  return (
    <div className="space-y-4">
      {!p.temIntencao && <p className="text-sm">{t("Review the plan and period above before continuing to payment.")}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void preparar(p.temIntencao); }} className="space-y-4">
        {pedeDocumento && (
          <div className="space-y-2">
            <Label htmlFor="documento-da-contratacao">{t("Payer's tax ID (CPF or CNPJ)")}</Label>
            <Input id="documento-da-contratacao" autoComplete="off" maxLength={32} value={documento}
              onChange={(e) => setDocumento(e.target.value)} aria-invalid={erroDocumento}
              aria-describedby="documento-da-contratacao-ajuda" disabled={ocupado} />
            <p id="documento-da-contratacao-ajuda" className="text-sm text-muted-foreground">
              {t(erroDocumento ? "Check the tax ID (CPF or CNPJ): the digits don't match." : "Required to issue the charge in Asaas. The document goes to the provider and is not stored here beyond the company's registered tax ID (CNPJ).")}
            </p>
          </div>
        )}
        {!p.provedor ? (
          <p role="alert">{t("Billing is not available yet. Contact whoever manages the system; your plan is saved.")}</p>
        ) : (
          <Button className="w-full" type="submit" disabled={ocupado || (pedeDocumento && normalizado === null)}>
            {t(ocupado ? "Please wait…" : falhou ? "Try again" : "Continue to payment")}
          </Button>
        )}
      </form>
      {link && <Button asChild variant="outline"><a href={link}>{t("Resume payment")}</a></Button>}
      {(p.clienteExiste || link || p.voltou) && (
        <Button type="button" variant="outline" disabled={ocupado} onClick={() => void conferir()}>{t("I've paid: check payment")}</Button>
      )}
      {recado && <p role={falhou ? "alert" : "status"} aria-live="polite" className="text-sm">{recado}</p>}
      {p.provedor === "asaas" && <p className="text-sm text-muted-foreground">{t("Payment processed by Asaas. Choose from the methods available on the invoice; future charges follow the terms shown by the provider.")}</p>}
    </div>
  );
}
