"use client";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { CheckCircle, CircleNotch, Phone } from "@/lib/ui/icons";
import { useT } from "@/hooks/i18n/useT";

interface State {
  configured: boolean;
  paired: boolean;
  status: string | null;
  jid: string | null;
}

function errMsg(err: unknown, fallback: string, t: (text: string) => string): string {
  return err instanceof ApiError && err.message ? t(err.message) : t(fallback);
}

export function VoiceChannelClient({ wacallsConfigured }: { wacallsConfigured: boolean }) {
  const t = useT();
  const [state, setState] = useState<State | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState<boolean | null>(null);
  const [pairing, setPairing] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const esRef = useRef<EventSource | null>(null);

  const load = async () => {
    try {
      const r = await apiClient.get<{ data: State }>("/api/v1/voice/sessions/status");
      setState(r.data);
    } catch {
      setState(null);
    }
    try {
      const o = await apiClient.get<{ data: { ligada: boolean } }>("/api/v1/voice/opt-in");
      setVoiceEnabled(o.data.ligada);
    } catch {
      setVoiceEnabled(null);
    }
  };

  useEffect(() => {
    void load();
    return () => esRef.current?.close();
  }, []);

  const pair = async () => {
    setPairing(true);
    setQrDataUrl(null);
    try {
      let pairingTriggered = false;
      const es = new EventSource("/api/v1/voice/events");
      esRef.current = es;
      es.onopen = () => {
        if (pairingTriggered) return;
        pairingTriggered = true;
        apiClient.post("/api/v1/voice/sessions/pair", {}).catch((err) => {
          es.close();
          esRef.current = null;
          setPairing(false);
          setQrDataUrl(null);
          toast.error(errMsg(err, "Pairing couldn't be started.", t));
          void load();
        });
      };
      es.onmessage = (ev) => {
        const payload = JSON.parse(ev.data) as { type: string; dataUrl?: string };
        if (payload.type === "qr" && payload.dataUrl) {
          setQrDataUrl(payload.dataUrl);
        } else if (payload.type === "expired") {
          es.close();
          esRef.current = null;
          setPairing(false);
          setQrDataUrl(null);
          toast.error(t("The pairing code expired. Click Pair to generate another one."));
        } else if (payload.type === "paired") {
          es.close();
          esRef.current = null;
          setPairing(false);
          setQrDataUrl(null);
          toast.success(t("Voice calling paired!"));
          void load();
        }
      };
      es.onerror = () => {
        es.close();
        esRef.current = null;
        setPairing(false);
        setQrDataUrl(null);
        toast.error(t("The pairing code couldn't be received. Try again."));
        void load();
      };
    } catch (err) {
      toast.error(errMsg(err, "Pairing couldn't be started.", t));
      setPairing(false);
    }
  };

  if (!wacallsConfigured) {
    return (
      <div className="rounded-md border border-warning bg-warning-bg p-4 text-sm text-warning-fg">
        <p className="font-medium">{t("Voice calling isn't set up.")}</p>
        <p className="mt-1">
          {t("The service address is missing (")}
          <code>WACALLS_API_BASE_URL</code>
          {t(") from this installation's environment variables.")}
        </p>
      </div>
    );
  }

  if (voiceEnabled === false) {
    return (
      <div className="rounded-md border border-border bg-surface p-4 text-sm">
        <p className="font-medium">{t("Voice calling is off in this company.")}</p>
        <p className="mt-1 text-muted-foreground">
          {t(
            "Connecting the device requires turning it on first, in Settings › Security — that's where the warning about the risk of WhatsApp blocking the account is, and whoever turns it on needs to have read it.",
          )}
        </p>
      </div>
    );
  }

  const connected = state?.paired ?? false;

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">{t("WhatsApp voice call")}</h3>
          <p className="text-xs text-muted-foreground">
            {t(
              "A second device linked to the same already-connected number, just for making and answering calls. Scan once to activate it.",
            )}
          </p>
        </div>
        {connected ? (
          <Badge variant="secondary">{t("Connected")}</Badge>
        ) : (
          <Badge variant="outline">{t("Not paired")}</Badge>
        )}
      </div>

      {connected && (
        <div className="rounded-md border border-border bg-muted/40 p-3 text-sm">
          <p className="font-medium">{state?.jid ?? t("Device paired")}</p>
        </div>
      )}

      {qrDataUrl ? (
        <div className="flex flex-col items-center gap-3 py-2">
          <p className="text-xs text-muted-foreground">
            {t(
              "On your phone: WhatsApp → Linked devices → Link a device → scan the code.",
            )}
          </p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={qrDataUrl}
            alt={t("QR code to pair voice calling")}
            className="h-64 w-64 rounded-md border bg-white p-2"
          />
        </div>
      ) : pairing ? (
        <div className="flex flex-col items-center gap-2 py-6 text-sm text-muted-foreground">
          <CircleNotch size={28} className="animate-spin" aria-hidden />
          {t("Preparing the code…")}
        </div>
      ) : !connected ? (
        <div>
          <Button size="sm" onClick={pair} disabled={pairing}>
            <Phone size={14} aria-hidden />
            {t("Pair voice calling")}
          </Button>
          <p className="mt-1.5 text-xs text-muted-foreground">
            {t(
              "Risk accepted: WhatsApp may flag a second device linked to the same number.",
            )}
          </p>
        </div>
      ) : (
        <div className="flex items-center gap-2 text-sm font-medium text-success-fg">
          <CheckCircle size={18} weight="fill" aria-hidden />
          {t("Ready to call — the call button appears on contacts with a phone number.")}
        </div>
      )}
    </Card>
  );
}
