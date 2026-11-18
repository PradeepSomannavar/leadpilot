"use client";
/**
 * "AVISO DE AGENDAMENTO" — a tela que liga o aviso, escolhe para onde ele vai
 * e prova que ele sai.
 *
 * O desenho é o da tela do aviso de caso
 * (`app/app/ai/cases/avisos/_components/AvisoNoWhatsApp.tsx`):
 *
 * - **o formulário renasce por `key`** quando o servidor confirma a gravação,
 *   e não por `useEffect` (o ESLint acusa `setState` em cascata);
 * - **`aviso_numero_de_cliente` é uma pergunta**, mostrada com a consequência
 *   e reenviada com a confirmação;
 * - **o teste manda de verdade**, com o preço escrito antes do clique.
 *
 * O que é próprio desta tela é a opção "usar o mesmo número do aviso de caso",
 * que vem marcada quando o aviso de caso já tem número. Ela é uma REFERÊNCIA:
 * trocar o número do aviso de caso troca também o destino destes avisos.
 *
 * O seletor filtra por CAPACIDADE (`aceitaMensagemLivre`), nunca por provedor —
 * `pnpm lint:channels` reprova nome de provedor fora de `lib/channels/`.
 */
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import {
  useAvisoDeAgendamento,
  useGruposDaConexao,
  useSalvarAvisoDeAgendamento,
  useTestarAvisoDeAgendamento,
} from "@/hooks/agenda/useAvisoDeAgendamento";
import { useTelefoneExemplo } from "@/hooks/contacts/useTelefoneExemplo";
import { useT } from "@/hooks/i18n/useT";
import {
  SEM_GRUPO,
  conexaoQueEnviaDoRascunho,
  mudarRascunhoDoAviso,
  numeroPareceDeForaDoBrasil,
  oQueFaltaParaLigar,
  type RascunhoDoAvisoDeAgendamento,
} from "@/lib/agenda/rascunho-do-aviso-de-agendamento";
import type { EstadoDaTelaDoAvisoDeAgendamento } from "@/lib/agenda/tela-do-aviso-de-agendamento";
import {
  FRASE_DO_STATUS_DE_AGENDAMENTO,
  type StatusDaEntregaDeAgendamento,
} from "@/lib/agenda/vocabulario-do-aviso-de-agendamento";
import { ApiError } from "@/lib/api/types";
import { normalizarTelefoneDeAviso, telefoneDeAvisoValido } from "@/lib/escalacao/estado-do-aviso";
import { FRASE_DO_ERRO_DO_AVISO } from "@/lib/escalacao/vocabulario-do-aviso";
import { CheckCircle, PaperPlaneTilt, WarningOctagon } from "@/lib/ui/icons";

const FRASE_DO_ESPACAMENTO =
  "This number sent a message just now. WhatsApp requires an interval between them — try again in a few seconds.";

const TITULO_DO_EVENTO: Record<string, string> = {
  "appointment.created": "New appointment",
  "appointment.rescheduled": "Rescheduled",
  "appointment.cancelled": "Canceled",
};

/** O título de uma entrega na lista — o lembrete antes do horário (9326) não tem evento. */
function tituloDaEntrega(tipo: string, evento: string | null): string {
  if (tipo === "resumo") return "Day summary";
  if (tipo === "lembrete") return "Reminder before the appointment";
  return TITULO_DO_EVENTO[evento ?? ""] ?? "Alert";
}

type Rascunho = RascunhoDoAvisoDeAgendamento;

function rascunhoDoEstado(estado: EstadoDaTelaDoAvisoDeAgendamento): Rascunho {
  if (!estado.config) {
    return {
      usaNumeroDoCaso: estado.aviso_de_caso !== null,
      canal: "",
      telefone: "",
      grupo: SEM_GRUPO,
      ligado: false,
      lembrarAntes: false,
    };
  }
  return {
    usaNumeroDoCaso: estado.config.usa_numero_do_aviso_de_caso,
    canal: estado.config.channel_session_id ?? "",
    telefone: estado.config.telefone ?? "",
    grupo: estado.config.grupo ?? SEM_GRUPO,
    ligado: estado.config.ligado,
    lembrarAntes: estado.config.lembrar_antes === true,
  };
}

export function AvisoDeAgendamento() {
  const t = useT();
  const { data: estado, isLoading, error } = useAvisoDeAgendamento();

  if (isLoading) {
    return (
      <div className="flex flex-col gap-3">
        <Skeleton className="h-64 w-full" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (error || !estado) {
    return (
      <Card className="flex items-start gap-3 p-4">
        <WarningOctagon className="mt-0.5 h-5 w-5 shrink-0 text-destructive" weight="duotone" />
        <p className="text-sm">
          {t(
            "Couldn't open this screen right now. Refresh the page; if it keeps happening, let whoever installed the system know.",
          )}
        </p>
      </Card>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <FormularioDoAviso key={estado.config?.atualizado_em ?? "sem-configuracao"} estado={estado} />
      <p className="text-xs text-muted-foreground">
        {t(
          "From 10 p.m. to 7 a.m. no alerts go out, so nobody gets woken up: whatever is booked during that time appears in the 7 a.m. summary. The time is the company's.",
        )}
      </p>
      <EntregasDoAviso estado={estado} />
    </div>
  );
}

function FormularioDoAviso({ estado }: { estado: EstadoDaTelaDoAvisoDeAgendamento }) {
  const t = useT();
  const salvar = useSalvarAvisoDeAgendamento();
  const testar = useTestarAvisoDeAgendamento();
  const telefoneExemplo = useTelefoneExemplo();
  const [rascunho, setRascunho] = useState<Rascunho>(() => rascunhoDoEstado(estado));
  const [confirmarContato, setConfirmarContato] = useState<string | null>(null);

  const oferecidas = estado.conexoes.filter((c) => c.aceitaMensagemLivre);
  const temAvisoDeCaso = estado.aviso_de_caso !== null;
  const usaCaso = rascunho.usaNumeroDoCaso && temAvisoDeCaso;
  const telefoneOk = telefoneDeAvisoValido(rascunho.telefone);
  const falta = oQueFaltaParaLigar({
    usaNumeroDoCaso: usaCaso,
    conexaoOferecida: oferecidas.some((c) => c.id === rascunho.canal),
    telefoneOk,
  });
  const destinoOk = falta === null;
  const podeSalvar = destinoOk && !salvar.isPending;
  const jaSalvo = estado.config !== null;
  const conexaoDoCaso = estado.conexoes.find((c) => c.id === estado.aviso_de_caso?.channel_session_id);
  const conexaoQueEnvia = conexaoQueEnviaDoRascunho(rascunho, estado.aviso_de_caso);
  const grupos = useGruposDaConexao(conexaoQueEnvia);
  // Trocar a conexão que envia zera o grupo: ele era da conexão anterior (R1, issue #1).
  const mudar = (mudanca: Partial<Rascunho>) =>
    setRascunho((r) => mudarRascunhoDoAviso(r, mudanca, estado.aviso_de_caso));

  async function enviar(confirma: boolean) {
    try {
      await salvar.mutateAsync({
        usa_numero_do_aviso_de_caso: usaCaso,
        ...(usaCaso ? {} : { channel_session_id: rascunho.canal, telefone: rascunho.telefone }),
        grupo: rascunho.grupo === SEM_GRUPO ? null : rascunho.grupo,
        ligado: rascunho.ligado,
        lembrar_antes: rascunho.ligado ? rascunho.lembrarAntes === true : false,
        ...(confirma ? { confirma_contato: true } : {}),
      });
      setConfirmarContato(null);
      toast.success(t("Alert saved."));
    } catch (erro) {
      if (erro instanceof ApiError && erro.code === "aviso_numero_de_cliente") {
        setConfirmarContato(erro.message);
        return;
      }
      toast.error(erro instanceof ApiError ? erro.message : t("Couldn't save the alert. Try again."));
    }
  }

  const fraseDoMotivo = (codigo: string | undefined) =>
    codigo === "espacamento"
      ? t(FRASE_DO_ESPACAMENTO)
      : codigo && codigo in FRASE_DO_ERRO_DO_AVISO
        ? t(FRASE_DO_ERRO_DO_AVISO[codigo as keyof typeof FRASE_DO_ERRO_DO_AVISO])
        : t("The test alert didn't go out.");

  async function mandarTeste() {
    try {
      const r = await testar.mutateAsync();
      if (r.enviado) {
        toast.success(
          r.grupo?.enviado
            ? t("Test alert sent to the number and the group. Check WhatsApp.")
            : t("Test alert sent. Check the WhatsApp for that number."),
        );
      } else {
        toast.error(fraseDoMotivo(r.codigo));
        if (r.grupo?.enviado) toast.success(t("Test alert sent to the group. Check WhatsApp."));
      }
      if (r.grupo && !r.grupo.enviado) {
        toast.error(`${t("The test didn't reach the group.")} ${fraseDoMotivo(r.grupo.codigo)}`);
      }
    } catch (erro) {
      toast.error(erro instanceof ApiError ? erro.message : t("Couldn't send the test right now."));
    }
  }

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id="usa-numero-do-caso"
          checked={usaCaso}
          disabled={!temAvisoDeCaso || salvar.isPending}
          onCheckedChange={(v) => mudar({ usaNumeroDoCaso: v })}
          aria-label={t("Use the same number as the case alert")}
        />
        <div className="space-y-1">
          <Label htmlFor="usa-numero-do-caso" className="text-sm font-medium">
            {t("Use the same number as the case alert")}
          </Label>
          <p className="text-xs text-muted-foreground" data-testid="numero-do-caso">
            {temAvisoDeCaso
              ? `${t("Alerts go to")} ${estado.aviso_de_caso?.destino_mascarado}${
                  conexaoDoCaso ? `, ${t("sent by")} ${conexaoDoCaso.nome}` : ""
                }. ${t("If you change that number in the case alert, these alerts follow it.")}`
              : t("The case alert doesn't have a number yet. Choose below a number just for the calendar.")}
          </p>
        </div>
      </div>

      {!usaCaso ? (
        <>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="conexao">{t("Connection that sends alerts")}</Label>
            <Select
              value={rascunho.canal}
              onValueChange={(v) => mudar({ canal: v })}
              disabled={oferecidas.length === 0}
            >
              <SelectTrigger id="conexao" className="w-full sm:w-96">
                <SelectValue placeholder={t("Choose a connected number")} />
              </SelectTrigger>
              <SelectContent>
                {oferecidas.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.nome}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">
              {oferecidas.length === 0
                ? t("No connected number can send these alerts. Connect a WhatsApp in Connections.")
                : t("Only numbers that can send a message at any time appear here.")}
            </p>
          </div>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="telefone">{t("Number that receives alerts")}</Label>
            <Input
              id="telefone"
              inputMode="tel"
              className="w-full sm:w-72"
              placeholder={telefoneExemplo}
              value={rascunho.telefone}
              onChange={(e) => setRascunho((r) => ({ ...r, telefone: normalizarTelefoneDeAviso(e.target.value) }))}
              aria-invalid={rascunho.telefone !== "" && !telefoneOk}
            />
            <p className="text-xs text-muted-foreground">
              {t("Start with the country code. A cell phone number in Brazil looks like this: +55, area code, and the number.")}
            </p>
            {rascunho.telefone !== "" && !telefoneOk ? (
              <p className="text-xs text-destructive" data-testid="telefone-invalido">
                {t("This number isn't complete yet.")}
              </p>
            ) : null}
            {numeroPareceDeForaDoBrasil(rascunho.telefone, telefoneExemplo) ? (
              <p className="text-xs text-warning-fg" data-testid="telefone-fora-do-brasil">
                {t("That number doesn't start with +55. Is it from outside Brazil? If so, go ahead; if not, start with +55 and the area code.")}
              </p>
            ) : null}
          </div>
        </>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="grupo">{t("WhatsApp group that also receives the alerts")}</Label>
        <Select
          value={rascunho.grupo}
          onValueChange={(v) => setRascunho((r) => ({ ...r, grupo: v }))}
          disabled={!conexaoQueEnvia || grupos.isLoading}
        >
          <SelectTrigger id="grupo" className="w-full sm:w-96" data-testid="grupo-do-aviso">
            <SelectValue placeholder={t("No group")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={SEM_GRUPO}>{t("No group")}</SelectItem>
            {(grupos.data ?? [])
              .filter((g) => g.presente || g.chatId === rascunho.grupo)
              .map((g) => (
                <SelectItem key={g.chatId} value={g.chatId}>
                  {g.subject ?? g.chatId}
                </SelectItem>
              ))}
            {rascunho.grupo !== SEM_GRUPO &&
            rascunho.grupo === estado.config?.grupo &&
            !grupos.data?.some((g) => g.chatId === rascunho.grupo) ? (
              <SelectItem value={rascunho.grupo}>{t("Group saved")}</SelectItem>
            ) : null}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {grupos.isError
            ? t("We couldn't list this connection's groups right now. Check that it's connected.")
            : t("Optional. The team sees the same alerts and the 7 a.m. summary in the group, without anyone forwarding them.")}
        </p>
      </div>

      <div className="flex items-start gap-3 rounded-lg border p-3">
        <Switch
          id="ligado"
          checked={rascunho.ligado}
          disabled={!destinoOk}
          onCheckedChange={(v) => setRascunho((r) => ({ ...r, ligado: v }))}
          aria-label={t("Receive appointment alerts on WhatsApp")}
        />
        <div className="space-y-1">
          <Label htmlFor="ligado" className="text-sm font-medium">
            {t("Receive appointment alerts on WhatsApp")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "It includes the customer's first name, the service, the day and time, who's serving and where it came from: AI, team or Google Calendar.",
            )}
          </p>
          {falta ? (
            <p className="text-xs text-warning-fg" data-testid="o-que-falta-para-ligar">
              {falta === "conexao_e_numero"
                ? t("To turn it on, choose the connection that sends and fill in the number that receives the alerts.")
                : falta === "conexao"
                  ? t("To turn it on, choose the connection that sends the alerts.")
                  : t("To turn it on, fill in the full number that receives the alerts.")}
            </p>
          ) : null}
        </div>
      </div>

      <div className="flex items-start gap-3 rounded-lg border p-3" data-testid="lembrar-antes-do-horario">
        <Switch
          id="lembrar-antes"
          checked={rascunho.ligado && rascunho.lembrarAntes === true}
          disabled={!rascunho.ligado}
          onCheckedChange={(v) => setRascunho((r) => ({ ...r, lembrarAntes: v }))}
          aria-label={t("Also remind me before each appointment")}
        />
        <div className="space-y-1">
          <Label htmlFor="lembrar-antes" className="text-sm font-medium">
            {t("Also remind me before each appointment")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t(
              "At the same times as the customer reminder, set in each appointment type (for example, 1 day and 1 hour before). If the meeting is on Google Meet, the link goes along.",
            )}
          </p>
          {!rascunho.ligado ? (
            <p className="text-xs text-muted-foreground">{t("Turn on the appointment alerts above to use this option.")}</p>
          ) : null}
        </div>
      </div>

      {confirmarContato ? (
        <div
          className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3"
          data-testid="confirmar-numero-de-cliente"
        >
          <p className="text-sm font-medium">{confirmarContato}</p>
          <p className="text-xs text-muted-foreground">
            {t("This number becomes team-only: whatever it sends will no longer turn into a conversation.")}
          </p>
          <div className="flex gap-2">
            <Button variant="destructive" size="sm" onClick={() => void enviar(true)}>
              {t("Use anyway")}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirmarContato(null)}>
              {t("Choose another number")}
            </Button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void enviar(false)} disabled={!podeSalvar}>
          {salvar.isPending ? t("Saving…") : t("Save")}
        </Button>
        <Button variant="outline" onClick={() => void mandarTeste()} disabled={!jaSalvo || testar.isPending}>
          <PaperPlaneTilt className="mr-2 h-4 w-4" />
          {testar.isPending ? t("Sending…") : t("Send test")}
        </Button>
        {testar.data?.enviado || testar.data?.grupo?.enviado ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="teste-enviado-para">
            <CheckCircle className="h-4 w-4" weight="duotone" />
            {[
              testar.data.enviado ? `${t("Sent to")} ${testar.data.destinoMascarado ?? ""}` : null,
              testar.data.grupo?.enviado
                ? `${testar.data.enviado ? t("and to the group") : t("Sent to the group")} ${
                    grupos.data?.find((g) => g.chatId === estado.config?.grupo)?.subject ?? ""
                  }`
                : null,
            ]
              .filter(Boolean)
              .join(" ")
              .trim()}
          </span>
        ) : null}
      </div>
      <p className="text-xs text-muted-foreground">
        {t("The test sends a real message and counts toward that number's daily limit. Save before testing.")}
      </p>
    </Card>
  );
}

/** No relógio da empresa; fuso inválido cai no do navegador em vez de quebrar a lista. */
function dataEHora(instante: Date, fuso: string): string {
  try {
    return instante.toLocaleString(undefined, { timeZone: fuso, dateStyle: "short", timeStyle: "short" });
  } catch {
    return instante.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
  }
}

function EntregasDoAviso({ estado }: { estado: EstadoDaTelaDoAvisoDeAgendamento }) {
  const t = useT();
  return (
    <Card className="flex flex-col gap-3 p-4" data-testid="entregas-do-aviso-de-agendamento">
      <h2 className="text-sm font-semibold">{t("Latest alerts")}</h2>
      {estado.entregas.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {t("No alerts yet. When an appointment is booked with the alert on, it shows up here.")}
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {estado.entregas.map((e) => {
            const quando = new Date(e.enviado_em ?? e.created_at);
            const titulo =
              t(tituloDaEntrega(e.tipo, e.evento));
            const status = t(FRASE_DO_STATUS_DE_AGENDAMENTO[e.status as StatusDaEntregaDeAgendamento] ?? "Alert");
            const erro =
              e.erro_codigo && e.erro_codigo in FRASE_DO_ERRO_DO_AVISO
                ? t(FRASE_DO_ERRO_DO_AVISO[e.erro_codigo as keyof typeof FRASE_DO_ERRO_DO_AVISO])
                : null;
            return (
              <li key={e.id} className="flex flex-col gap-0.5 py-2 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{titulo}</span>
                  <span className="text-xs text-muted-foreground">
                    {dataEHora(quando, estado.fuso)}
                  </span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {status}
                  {e.destino_mascarado ? ` · ${e.destino_mascarado}` : ""}
                </span>
                {erro ? <span className="text-xs text-destructive">{erro}</span> : null}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
