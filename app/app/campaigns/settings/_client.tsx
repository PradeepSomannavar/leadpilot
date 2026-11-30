"use client";
/** Campaign settings — the three things that apply to ALL campaigns. */
import Link from "next/link";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  useApagarTexto,
  useConfiguracaoDeCampanhas,
  useExclusoes,
  useExcluirNumero,
  useSalvarConfiguracao,
  useSalvarTexto,
  useTextosSalvos,
  useTirarDaExclusao,
} from "@/hooks/campanhas/useConfiguracao";
import { useT } from "@/hooks/i18n/useT";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { ArrowBendUpLeft } from "@/lib/ui/icons";

export function ConfiguracaoDeCampanhas() {
  const t = useT();
  return (
    <div className="mx-auto max-w-3xl space-y-4 p-6">
      <div>
        <Link
          href="/app/campaigns"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-text"
        >
          <ArrowBendUpLeft size={14} aria-hidden />
          {t("Campaigns")}
        </Link>
      </div>
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">{t("Campaign settings")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("What applies to all campaigns, not just one.")}
        </p>
      </header>

      <Defaults />
      <SavedTexts />
      <SuppressionList />
    </div>
  );
}

function Defaults() {
  const t = useT();
  const q = useConfiguracaoDeCampanhas();
  const save = useSalvarConfiguracao();
  const [assignment, setAssignment] = useState("");
  const [interval, campaignSetInterval] = useState("");
  const [dailyCap, setDailyCap] = useState("");
  const [hourlyCap, setHourlyCap] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const c = q.data?.configuracao;
    if (!c || loaded) return;
    setAssignment(String(c.atribuicao_horas));
    campaignSetInterval(txt(c.intervalo_segundos));
    setDailyCap(txt(c.teto_diario));
    setHourlyCap(txt(c.teto_horario));
    setStart(txt(c.janela_inicio_hora));
    setEnd(txt(c.janela_fim_hora));
    setLoaded(true);
  }, [q.data, loaded]);

  if (q.isLoading || !loaded) return <Skeleton className="h-64 w-full" />;

  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="font-medium">{t("This organization's defaults")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("An empty field means it inherits from the number. Every new campaign starts with these values and can only get slower, never faster.")}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="atribuicao">{t("Count as a reply for up to (hours after sending)")}</Label>
        <Input
          id="atribuicao"
          type="number"
          min={1}
          max={720}
          value={assignment}
          onChange={(e) => setAssignment(e.target.value)}
        />
        <p className="text-sm text-muted-foreground">
          {t("A message that arrives after this deadline is a new conversation, not a reply to the campaign. This changes the number of replies the screen shows, including for campaigns already sent.")}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="p-intervalo" rotulo={t("Minimum interval between messages (seconds)")} valor={interval} onChange={campaignSetInterval} />
        <Field id="p-dia" rotulo={t("Maximum per day")} valor={dailyCap} onChange={setDailyCap} />
        <Field id="p-hora" rotulo={t("Maximum per hour")} valor={hourlyCap} onChange={setHourlyCap} />
        <div />
        <Field id="p-inicio" rotulo={t("Send only starting at (time)")} valor={start} onChange={setStart} />
        <Field id="p-fim" rotulo={t("Stop sending at (time)")} valor={end} onChange={setEnd} />
      </div>

      <p className="text-sm text-muted-foreground">
        {t("The number's protection — pace, window, and warm-up that apply to everything sent through it — lives in")}{" "}
        <Link href="/app/connections" className="underline">
          {t("Connections › Send protection")}
        </Link>
        .
      </p>

      <div className="flex items-center gap-3">
        <Button
          size="sm"
          disabled={save.isPending}
          onClick={() =>
            save.mutate({
              atribuicao_horas: Number(assignment) || 72,
              intervalo_segundos: num(interval),
              teto_diario: num(dailyCap),
              teto_horario: num(hourlyCap),
              janela_inicio_hora: num(start),
              janela_fim_hora: num(end),
            })
          }
        >
          {save.isPending ? t("Saving…") : t("Save defaults")}
        </Button>
        {save.isSuccess && !save.isPending && (
          <span className="text-sm text-success-fg">{t("Defaults saved.")}</span>
        )}
      </div>
    </Card>
  );
}

function SavedTexts() {
  const t = useT();
  const q = useTextosSalvos();
  const save = useSalvarTexto();
  const remove = useApagarTexto();
  const [campaignName, setName] = useState("");
  const [body, setBody] = useState("");

  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="font-medium">{t("Saved texts")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Copy you reuse across campaigns. Changing a text here doesn't change a message that's already been prepared or already sent.")}
        </p>
      </div>

      <div className="space-y-2">
        <Label htmlFor="t-nome">{t("Name")}</Label>
        <Input id="t-nome" value={campaignName} onChange={(e) => setName(e.target.value)} placeholder={t("E.g.: First contact — producer")} />
        <Label htmlFor="t-corpo">{t("Text")}</Label>
        <Textarea id="t-corpo" rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
        <Button
          size="sm"
          disabled={campaignName.trim() === "" || body.trim() === "" || save.isPending}
          onClick={async () => {
            await save.mutateAsync({ name: campaignName.trim(), body: body.trim() });
            setName("");
            setBody("");
          }}
        >
          {save.isPending ? t("Saving…") : t("Save text")}
        </Button>
      </div>

      <div className="divide-y divide-border">
        {(q.data ?? []).map((text) => (
          <div key={text.id} className="flex items-start justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="font-medium">{text.name}</p>
              <p className="truncate text-sm text-muted-foreground">{text.body}</p>
            </div>
            <Button size="sm" variant="outline" disabled={remove.isPending} onClick={() => remove.mutate(text.id)}>
              {t("Delete")}
            </Button>
          </div>
        ))}
        {(q.data ?? []).length === 0 && !q.isLoading && (
          <p className="py-2 text-sm text-muted-foreground">{t("No saved text yet.")}</p>
        )}
      </div>
    </Card>
  );
}

function SuppressionList() {
  const t = useT();
  const examplePhone = useTelefoneExemplo();
  const q = useExclusoes();
  const deleteItem = useExcluirNumero();
  const removeItem = useTirarDaExclusao();
  const [phone, setPhone] = useState("");
  const [reason, setReason] = useState("");

  return (
    <Card className="space-y-4 p-4">
      <div>
        <h2 className="font-medium">{t("Exclusion list")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Numbers that no campaign reaches. Different from someone who asked to stop: here, support continues normally if the person writes in — this is your decision, not theirs.")}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="x-tel">{t("Phone with country and area code")}</Label>
          <Input id="x-tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={examplePhone} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="x-motivo">{t("Reason (optional)")}</Label>
          <Input id="x-motivo" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </div>
      <Button
        size="sm"
        disabled={phone.trim() === "" || deleteItem.isPending}
        onClick={async () => {
          await deleteItem.mutateAsync({ address: phone.trim(), reason: reason.trim() || null });
          setPhone("");
          setReason("");
        }}
      >
        {deleteItem.isPending ? t("Saving…") : t("Exclude from campaigns")}
      </Button>

      <div className="divide-y divide-border">
        {(q.data ?? []).map((e) => (
          <div key={e.id} className="flex items-center justify-between gap-3 py-2 text-sm">
            <span>
                  {/* Only the last digits: the server does not return the complete number. */}
              {t("ends in")} {e.address_tail ?? "—"}
              {e.reason ? ` · ${e.reason}` : ""}
            </span>
            <Button size="sm" variant="outline" disabled={removeItem.isPending} onClick={() => removeItem.mutate(e.id)}>
              {t("Remove from list")}
            </Button>
          </div>
        ))}
        {(q.data ?? []).length === 0 && !q.isLoading && (
          <p className="py-2 text-sm text-muted-foreground">{t("No numbers excluded.")}</p>
        )}
      </div>
    </Card>
  );
}

function Field({
  id,
  rotulo: label,
  valor: value,
  onChange,
}: {
  id: string;
  rotulo: string;
  valor: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type="number" min={0} value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function txt(value: number | null): string {
  return value === null || value === undefined ? "" : String(value);
}

function num(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "") return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}
