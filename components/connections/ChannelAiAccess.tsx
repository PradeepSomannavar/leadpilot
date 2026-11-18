"use client";

import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle,
  AlertDialogDescription, AlertDialogFooter, AlertDialogCancel, AlertDialogAction } from "@/components/ui/alert-dialog";
import { useT } from "@/hooks/i18n/useT";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { apiClient } from "@/lib/api/client";
import { aiAccessUpdateSchema, type AiAccessMode } from "@/lib/ai/elegibilidade/pre-go-live";

interface Access { mode: AiAccessMode; test_phone_numbers: string[] }

/** Mesma porta em todos os tipos de conexão; telefones acessíveis só a administradores. */
export function ChannelAiAccess({ channelId, phoneTesting = true }: { channelId: string; phoneTesting?: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const query = useQuery({
    queryKey: ["channel-ai-access", channelId],
    queryFn: () => apiClient.get<{ data: Access }>(`/api/v1/channel-sessions/${channelId}/ai-access`),
    refetchOnWindowFocus: !open,
  });
  const mode = query.data?.data.mode;
  return (
    <div className="flex flex-col items-start gap-2">
      {mode && <Badge variant={mode === "open" ? "neutral" : "warning"}>
        {mode === "pre_go_live" ? (phoneTesting ? t("AI in test mode") : t("AI paused")) : mode === "open" ? t("AI open to the public") : t("AI restricted by source")}
      </Badge>}
      {/* A frase inteira por número, e não `${n} ${t("números…")}` montado por
          pedaços: com um único testador o cartão dizia "1 números de teste
          autorizados" — achado olhando a tela, que é o único jeito de achar
          concordância. E montar por pedaços não sobrevive à tradução: em
          espanhol a forma muda junto. Lista vazia é o estado inicial de todo
          canal novo e merece a frase que diz o que fazer, não um "0". */}
      {mode === "pre_go_live" && <p className="text-xs text-muted-foreground">
        {(() => {
          if (!phoneTesting) return t("Messages arrive for human support. AI is paused on this channel.");
          const n = query.data?.data.test_phone_numbers.length ?? 0;
          if (n === 0) return t("No numbers authorized — the AI doesn't respond to anyone on this channel.");
          if (n === 1) return t("1 authorized test number");
          return `${n} ${t("authorized test numbers")}`;
        })()}
      </p>}
      <Button variant="outline" size="sm" onClick={() => { setOpen(true); void query.refetch(); }}>
        {t("Configure AI access")}
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="flex w-full flex-col gap-6 overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{(phoneTesting ? t("AI access on WhatsApp") : t("AI access on this network"))}</SheetTitle>
            <SheetDescription>{phoneTesting ? t("Test with people you trust before enabling automatic support.") : t("Pause AI to keep human support, or enable automatic replies on this channel.")}</SheetDescription>
          </SheetHeader>
          {query.isFetching ? <p role="status">{t("Loading…")}</p> : query.isError ? (
            <div className="flex flex-col gap-3" role="alert">
              <p>{t("Couldn't load AI access.")}</p>
              <Button variant="outline" onClick={() => void query.refetch()}>{t("Try again")}</Button>
            </div>
          ) : open && query.data ? (
            <AccessForm phoneTesting={phoneTesting} channelId={channelId} initial={query.data.data} onClose={() => setOpen(false)} />
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

function AccessForm({ channelId, initial, onClose, phoneTesting }: { channelId: string; initial: Access; onClose: () => void; phoneTesting: boolean }) {
  const t = useT();
  const telefoneExemplo = useTelefoneExemplo();
  const id = useId();
  const qc = useQueryClient();
  const [numbers, setNumbers] = useState(initial.test_phone_numbers.join("\n"));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);

  async function save(mode: "open" | "pre_go_live") {
    const parsed = aiAccessUpdateSchema.safeParse({
      mode, test_phone_numbers: phoneTesting ? numbers.split("\n").map(n => n.trim()).filter(Boolean) : [],
    });
    if (!parsed.success) {
      // O exemplo é o do país da organização, não um celular brasileiro escrito na frase.
      setError(t("Use one phone number with country code per line, for example {exemplo}.").replace("{exemplo}", () => telefoneExemplo));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await apiClient.patch<{ data: Access }>(`/api/v1/channel-sessions/${channelId}/ai-access`, parsed.data);
      qc.setQueryData(["channel-ai-access", channelId], saved);
      toast.success(t("AI access updated."));
      onClose();
    } catch {
      setError(t("Couldn't confirm the save. Reopen this panel to check the setting."));
    } finally { setBusy(false); }
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <Badge variant={initial.mode === "open" ? "neutral" : "warning"}>
          {initial.mode === "pre_go_live" ? (phoneTesting ? t("AI in test mode") : t("AI paused")) : initial.mode === "open" ? t("AI open to the public") : t("AI restricted by source")}
        </Badge>
        <p className="text-sm text-muted-foreground">
          {!phoneTesting ? t("Pause AI to keep human support, or enable automatic replies on this channel.") : initial.mode === "pre_go_live"
            ? t("Only the numbers on this list can receive automatic replies on this channel.")
            : initial.mode === "open"
              ? t("The test list doesn't restrict support while the AI is open to the public.")
              : t("This channel uses source-based authorizations. Turning on test mode replaces that rule with the list below.")}
        </p>
      </div>
      {phoneTesting && <div className="flex flex-col gap-2">
        <Label htmlFor={id}>{t("Numbers authorized for testing")}</Label>
        <Textarea id={id} rows={6} value={numbers} disabled={busy}
          onChange={e => { setNumbers(e.target.value); setError(null); }}
          aria-invalid={Boolean(error)} aria-describedby={`${id}-help`}
          placeholder={telefoneExemplo} />
        <p id={`${id}-help`} className="text-sm text-muted-foreground">
          {t("One phone number with country code per line. An empty list in test mode blocks all automatic replies.")}
        </p>
      </div>}
      <p className="text-sm text-muted-foreground">
        {phoneTesting ? t("Messages still arrive in the Inbox, and your team can reply manually. Tests are real WhatsApp messages, with the usual usage costs.") : t("Messages keep arriving in the inbox for your team to answer. Check other account automations before enabling AI here.")}
      </p>
      <p className="text-sm text-muted-foreground">
        {t("The agent needs to be published and linked to this channel. Contact blocks and human support are still respected.")}
      </p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void save("pre_go_live")}>
          {busy ? t("Saving…") : !phoneTesting ? t("Pause AI replies") : initial.mode === "pre_go_live" ? t("Save test list") : t("Turn on test mode")}
        </Button>
        {initial.mode !== "open" && <Button variant="outline" disabled={busy} onClick={() => setConfirmOpen(true)}>
          {t("Open support to the public")}
        </Button>}
        <Button variant="ghost" disabled={busy} onClick={onClose}>{t("Cancel")}</Button>
      </div>
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Open the AI to the public?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t("The test list will stop limiting replies. The AI will be able to respond to anyone who messages this channel, subject to the other blocks.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{phoneTesting ? t("Continue in test mode") : t("Keep AI paused")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => void save("open")}>{t("Confirm opening")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
