"use client";

/**
 * The "Maps" card in Providers: the Google key that turns WhatsApp location
 * pins into approximate street addresses and cities.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/hooks/i18n/useT";
import type { MotivoDaFalha } from "@/lib/mapas/geocodificacao";

interface MapState {
  configurada: boolean;
  ultimos4: string | null;
}

type Teste = { ok: true; endereco: string } | { ok: false; motivo: MotivoDaFalha | "erro"; detalhe: string | null };

async function readBody(res: Response): Promise<{ data?: unknown; error?: { message?: string } }> {
  try {
    return (await res.json()) as { data?: unknown; error?: { message?: string } };
  } catch {
    return {};
  }
}

export function CartaoDeMapas() {
  const t = useT();
  const [state, setState] = useState<MapState | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState<null | "salvar" | "testar" | "remover">(null);
  const [teste, setTeste] = useState<Teste | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/v1/ai/mapas").catch(() => null);
    if (!res || !res.ok) {
      setLoadError(true);
      return;
    }
    const body = await readBody(res);
    setState(body.data as MapState);
    setLoadError(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setBusy("salvar");
    setTeste(null);
    try {
      const res = await fetch("/api/v1/ai/mapas", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ api_key: key.trim() }),
      });
      const body = await readBody(res);
      if (!res.ok) {
        toast.error(body.error?.message ?? t("I couldn't save the key."));
        return;
      }
      setState(body.data as MapState);
      setKey("");
      toast.success(t("Maps key saved."));
    } finally {
      setBusy(null);
    }
  }

  async function test() {
    setBusy("testar");
    setTeste(null);
    try {
      const res = await fetch("/api/v1/ai/mapas/testar", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(key.trim() ? { api_key: key.trim() } : {}),
      });
      const body = await readBody(res);
      if (!res.ok) {
        toast.error(body.error?.message ?? t("I couldn't test right now."));
        return;
      }
      setTeste(body.data as Teste);
    } catch {
      setTeste({ ok: false, motivo: "erro", detalhe: null });
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("remover");
    setTeste(null);
    try {
      const res = await fetch("/api/v1/ai/mapas", { method: "DELETE" });
      const body = await readBody(res);
      if (!res.ok) {
        toast.error(body.error?.message ?? t("I couldn't remove the key."));
        return;
      }
      setState({ configurada: false, ultimos4: null });
      toast.success(t("Maps key removed."));
    } finally {
      setBusy(null);
    }
  }

  const canTest = Boolean(key.trim()) || Boolean(state?.configurada);

// Explain what each failure requires in plain language, not Google's status.
  const explanation: Record<MotivoDaFalha | "erro", string> = {
    api_desativada: t(
      "The Geocoding API is not enabled in this key's project. In Google Cloud: APIs & Services › Library › Geocoding API › Enable.",
    ),
    chave_recusada: t(
      "Google rejected the key. Check that it is complete and that its restrictions allow the Geocoding API and this server's IP address.",
    ),
    cota: t("The Google project has reached its quota or has no active billing."),
    sem_resultado: t("Google found no address for the test point."),
    rede: t("I couldn't reach Google right now. Try again in a moment."),
    desconhecido: t("Google replied with something unexpected."),
    erro: t("I couldn't test right now."),
  };

  return (
    <Card className="mt-8 p-4" data-testid="cartao-de-mapas">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">{t("Maps (Google)")}</h2>
        {state &&
          (state.configurada ? (
            <Badge variant="secondary" data-testid="mapas-estado">
              {t("Key saved")} ···{state.ultimos4}
            </Badge>
          ) : (
            <Badge variant="outline" data-testid="mapas-estado">
              {t("No key")}
            </Badge>
          ))}
      </div>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        {t(
          "When the client sends their location on WhatsApp, the system queries Google and the agent reads the approximate street and city — instead of just the coordinates. Without a key, nothing changes.",
        )}
      </p>

      {loadError && (
        <p className="mt-3 text-sm text-destructive">{t("I couldn't read the maps settings.")}</p>
      )}

      <div className="mt-4 space-y-2">
        <Label htmlFor="chave-de-mapas">
          {state?.configurada ? t("Change the Geocoding API key") : t("Geocoding API key")}
        </Label>
        <Input
          id="chave-de-mapas"
          type="password"
          autoComplete="off"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          placeholder="AIza…"
          data-testid="mapas-chave"
        />
        <p className="text-xs text-muted-foreground">
          {t(
            "Create the key in Google Cloud with the Geocoding API enabled, and restrict it to that API and to this server's IP address.",
          )}
        </p>
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button onClick={save} disabled={!key.trim() || busy !== null} data-testid="mapas-salvar">
          {t("Save key")}
        </Button>
        <Button variant="outline" onClick={test} disabled={!canTest || busy !== null} data-testid="mapas-testar">
          {busy === "testar" ? t("Testing…") : t("Test")}
        </Button>
        {state?.configurada && (
          <Button variant="ghost" onClick={remove} disabled={busy !== null} data-testid="mapas-remover">
            {t("Remove key")}
          </Button>
        )}
      </div>

      {teste && (
        <div
          className={`mt-3 rounded-md border p-3 text-sm ${teste.ok ? "border-emerald-500/40 bg-emerald-500/5" : "border-destructive/40 bg-destructive/5"}`}
          data-testid="mapas-resultado"
        >
          {teste.ok ? (
            <p>
              {t("It worked. At the test point, Google replied:")} <strong>{teste.endereco}</strong>
            </p>
          ) : (
            <>
              <p>{explanation[teste.motivo]}</p>
              {teste.detalhe && <p className="mt-1 text-xs text-muted-foreground">{teste.detalhe}</p>}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
