"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import {
  disconnectAdInsights,
  updateAdInsightsConnection,
} from "@/app/actions/settings/updateAdInsightsConnection";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/**
 * Cada recusa vira uma frase que diz O QUE FAZER — mesma regra do formulário de
 * Conversões. `cifra_indisponivel` é a que mais importa acertar: é problema de
 * INSTALAÇÃO, e um texto genérico mandaria o admin do tenant refazer um cadastro
 * que já está certo, para falhar igual.
 */
const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Check the fields: some value is not in the expected format.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization admin can change this connection.",
  mfa_required: "Confirm your second factor to save this change.",
  cifra_indisponivel:
    "This installation is missing the encryption master key, so the token wasn't saved. Whoever installed the system needs to configure it — redoing this setup here won't fix it.",
  erro_ao_gravar: "Couldn't save right now. Try again in a moment.",
};

export function FormularioDeMetaAds({
  conectada,
  contaPadrao,
  idioma,
}: {
  conectada: boolean;
  contaPadrao: string | null;
  idioma: Idioma;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [token, setToken] = useState("");
  const [conta, setConta] = useState(contaPadrao ?? "");

  // Na primeira conexão o token é obrigatório — a coluna é NOT NULL (0214) e a
  // Server Action recusa. Barrar aqui explica antes de o clique acontecer, em
  // vez de devolver um erro de validação depois.
  const podeSalvar = conectada || token.trim().length >= 20;

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    startTransition(async () => {
      const resultado = await updateAdInsightsConnection({
        platform: "meta_ads",
        access_token: token.trim() || undefined,
        default_account_id: conta.trim() || null,
      });

      if (resultado.ok) {
        // O campo é limpo no sucesso: deixá-lo preenchido dá a impressão de que
        // a tela guarda o token, e ela nunca o mostra de volta.
        setToken("");
        toast.success(t("Connection saved."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "I couldn't save right now."));
    });
  }

  function desconectar() {
    startTransition(async () => {
      const resultado = await disconnectAdInsights();
      if (resultado.ok) {
        setToken("");
        setConta("");
        toast.success(t("Account disconnected."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "I couldn't disconnect right now."));
    });
  }

  return (
    <Card className="p-6">
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <Label htmlFor="access_token">{t("Access token")}</Label>
          <Input
            id="access_token"
            type="password"
            autoComplete="off"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            placeholder={conectada ? t("Saved — fill in only to change it") : "EAA…"}
          />
          <p className="text-xs text-muted-foreground">
            {conectada
              ? t(
                  "A token is already saved. Leave it blank to keep it, or paste a new one to replace it.",
                )
              : t("Requires the ads_read permission.")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="default_account_id">{t("Default account (optional)")}</Label>
          <Input
            id="default_account_id"
            value={conta}
            onChange={(e) => setConta(e.target.value)}
            placeholder="act_123456789012345"
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "The account the Meta Ads screen opens by default. Left blank, it opens the first active account the token can reach.",
            )}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <Button type="submit" disabled={isPending || !podeSalvar}>
            {isPending ? t("Saving…") : t("Save")}
          </Button>

          {conectada && (
            <Button
              type="button"
              variant="outline"
              disabled={isPending}
              onClick={desconectar}
            >
              {t("Disconnect")}
            </Button>
          )}

          {!podeSalvar && (
            <span className="text-sm text-muted-foreground">
              {t("Paste the token to be able to save.")}
            </span>
          )}
        </div>

        {conectada && (
          <p className="text-xs text-muted-foreground">
            {/*
              Desconectar APAGA a linha — não existe "pausar" nesta feature, e o
              porquê está no cabeçalho da 0214: como nada roda sozinho, um estado
              "conectado mas desligado" teria a mesma consequência visível de não
              estar conectado.
            */}
            {t(
              "Disconnecting deletes the saved token. The Meta Ads screen will ask you to connect again, and no historical data is lost — nothing is stored here.",
            )}
          </p>
        )}
      </form>
    </Card>
  );
}
