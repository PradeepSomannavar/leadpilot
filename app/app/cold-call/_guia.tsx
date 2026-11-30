"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/hooks/i18n/useT";
import { useVoiceSessionStatus } from "@/hooks/voice/useVoiceSessionStatus";

const GUIDE_STORAGE_KEY = "cold-call-guia-visto";

/** Viewer convenience: without storage, the guide simply opens automatically again. */
export function guiaJaVisto(): boolean {
  try {
    return window.localStorage.getItem(GUIDE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function markGuideAsSeen(): void {
  try {
    window.localStorage.setItem(GUIDE_STORAGE_KEY, "1");
  } catch {
    // Without storage, the guide simply opens again on the next visit.
  }
}

const STEPS: readonly { titulo: string; texto: string; link?: { href: string; rotulo: string } }[] = [
  {
    titulo: "Connect the voice channel",
    texto: "In Connections, on the voice tab, scan the QR code with the WhatsApp of the number that will make calls. Without this, the Call button opens your device's dialer.",
    link: { href: "/app/connections", rotulo: "Open Connections" },
  },
  {
    titulo: "Allow the microphone",
    texto: "On the first call from the CRM, the browser asks whether it can use the microphone. Click Allow.",
  },
  {
    titulo: "Import the list and start",
    texto: "In Import spreadsheet, upload the leads. Then click Let's start, call, mark the outcome and move on to the next one.",
  },
];

export function GuiaDoColdCall({ aoFechar: onClose }: { aoFechar: () => void }) {
  const t = useT();
  const { data: voice } = useVoiceSessionStatus();
  const connected = !!voice?.configured && !!voice.paired;

  const guideClose = () => {
    markGuideAsSeen();
    onClose();
  };

  return (
    <Dialog open onOpenChange={(guideOpen) => !guideOpen && guideClose()}>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto" data-testid="guia-do-cold-call">
        <DialogHeader>
          <DialogTitle>{t("How to get Cold Call working")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-text-muted">{t("It only takes a few steps, and you do it once on each device.")}</p>

        <ol className="flex flex-col gap-3">
          {STEPS.map((step, i) => (
            <li key={step.titulo} className="flex gap-3">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-bold text-accent-foreground">
                {i + 1}
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <h3 className="text-sm font-semibold text-text">{t(step.titulo)}</h3>
                <p className="mt-0.5 text-sm leading-relaxed text-text-muted">{t(step.texto)}</p>
                {step.link && (
                  <a
                    href={step.link.href}
                                        className="mt-1 inline-block text-sm font-medium text-accent hover:underline"
                  >
                    {t(step.link.rotulo)}
                  </a>
                )}
              </div>
            </li>
          ))}
        </ol>

        <p
          className="rounded-xl border border-border/70 bg-surface px-3 py-2 text-sm text-text"
          data-testid="status-do-canal-de-voz"
        >
          {t("Voice channel")}:{" "}
          <strong className={connected ? "text-accent" : "text-warning"}>
            {connected ? t("connected") : t("waiting for the number to be connected")}
          </strong>
        </p>

        <p className="text-xs leading-relaxed text-text-muted">
          {t("Everyone calls from the same number, so expect one call at a time.")}
        </p>

        <div className="flex justify-end">
          <Button onClick={guideClose} data-testid="guia-entendi">
            {t("Got it")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
