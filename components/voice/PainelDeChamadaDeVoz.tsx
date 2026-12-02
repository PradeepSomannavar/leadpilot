"use client";
import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";

type State = {
  ligada: boolean;
  instalacaoOferece: boolean;
  motivo: "ligada" | "instalacao_nao_oferece" | "organizacao_nao_ligou";
  riscoAceitoEm: string | null;
  podeEditar: boolean;
};

export function PainelDeChamadaDeVoz() {
  const t = useT();
  const tagOfLanguage = useTagDeIdioma();
  const [state, setState] = React.useState<State | null>(null);
  const [unreadable, setUnreadable] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [accepted, setAccepted] = React.useState(false);
  const [saving, setSaving] = React.useState(false);

  const load = React.useCallback(async () => {
    try {
      const res = await fetch("/api/v1/voice/opt-in", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) {
        setState(null);
        setUnreadable(false);
        return;
      }
      if (!res.ok) {
        setState(null);
        setUnreadable(true);
        return;
      }
      const json = (await res.json()) as { data: State };
      setState(json.data);
      setUnreadable(false);
    } catch {
      setState(null);
      setUnreadable(true);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function change(enable: boolean) {
    setSaving(true);
    try {
      const res = await fetch("/api/v1/voice/opt-in", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: enable, riscoAceito: enable ? accepted : undefined }),
      });
      const json = (await res.json().catch(() => null)) as
        | { error?: { message?: string }; data?: { aparelhoDesconectado?: boolean } }
        | null;
      if (!res.ok) {
        toast.error(json?.error?.message ?? t("Couldn't save."));
        return;
      }
      toast.success(
        enable
          ? t("Voice calling turned on.")
          : json?.data?.aparelhoDesconectado
            ? t("Voice calling turned off and device disconnected.")
            : t("Voice calling turned off."),
      );
      setAccepted(false);
      await load();
    } finally {
      setSaving(false);
    }
  }

  if (loading) return null;

  if (unreadable) {
    return (
      <Card className="space-y-2 p-6">
        <h2 className="text-sm font-semibold">{t("WhatsApp voice calling")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "I couldn't check whether voice calling is on in this company. Reload the page; if it continues, let whoever manages the installation know.",
          )}
        </p>
      </Card>
    );
  }

  if (!state) return null;

  return (
    // `data-testid` para o e2e conseguir ISOLAR este painel e medir o texto
    // dele — a tela de Segurança tem outros cartões, e uma varredura de …
    <Card className="space-y-4 p-6" data-testid="painel-voz">
      <div className="space-y-1">
        <h2 className="text-sm font-semibold">{t("WhatsApp voice calling")}</h2>
        <p className="text-sm text-muted-foreground">
          {state.ligada
            ? t("On. Your team can make and receive calls through the connected number.")
            : t("Off. No one can make or receive calls here.")}
        </p>
      </div>

      <div className="rounded-md border border-amber-300/60 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-100">
        <p className="font-medium">{t("Read before turning on")}</p>
        <p className="mt-1">
          {t(
            "To make calls, the system needs to connect a second device to the same WhatsApp number you already use for support. This connection isn't made through WhatsApp's official channel.",
          )}
        </p>
        <p className="mt-2">
          {t(
            "WhatsApp may see this as misuse and block the ACCOUNT — not just the call. If that happens, you also lose the messages from that number, and recovering it depends on WhatsApp, not on us.",
          )}
        </p>
        <p className="mt-2">
          {t(
            "Only turn it on if voice calling is worth that risk for your business. You can turn it off at any time right here — and the device is disconnected instantly.",
          )}
        </p>
      </div>

      {state.motivo === "instalacao_nao_oferece" ? (
        <p className="text-sm text-muted-foreground">
          {t(
            "This server doesn't have voice calling installed. Whoever manages the installation needs to enable it first — then this option becomes available here.",
          )}
        </p>
      ) : !state.podeEditar ? (
        <p className="text-sm text-muted-foreground">
          {t("Only an administrator of this company can change this.")}
        </p>
      ) : state.ligada ? (
        <div className="space-y-2">
          {state.riscoAceitoEm ? (
            <p className="text-xs text-muted-foreground">
              {t("Risk accepted on")} {new Date(state.riscoAceitoEm).toLocaleString(tagOfLanguage)}
            </p>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => void change(false)}
          >
            {saving ? t("Turning off…") : t("Turn off and disconnect the device")}
          </Button>
        </div>
      ) : (
        <div className="space-y-3">
          <label className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              className="mt-1"
              checked={accepted}
              disabled={saving}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            <span>
              {t(
                "I've read the warning above and accept the risk of WhatsApp blocking this account.",
              )}
            </span>
          </label>
          <Button
            size="sm"
            disabled={saving || !accepted}
            onClick={() => void change(true)}
          >
            {saving ? t("Turning on…") : t("Turn on voice calling")}
          </Button>
        </div>
      )}
    </Card>
  );
}
