"use client";

import { useId, useState, useTransition } from "react";

import {
  definirClientePelaAgenda,
  type ErroClientePelaAgenda,
  type ResultadoClientePelaAgenda,
} from "@/app/actions/settings/definirClientePelaAgenda";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

/**
 * CLIENTES PELA AGENDA — o interruptor da regra da migration 0262.
 *
 * Mora em Configurações › Tipos de agendamento, logo abaixo de "Confirmação de
 * presença": é a única tela com regra de comportamento da agenda por
 * organização, e a regra nasce de `calendar_appointments`.
 *
 * ⚠️ LIGAR PEDE CONFIRMAÇÃO, DESLIGAR NÃO. Ligar etiqueta de uma vez todo
 * contato que já teve horário; RELIGAR também tira a etiqueta que o sistema
 * tinha posto em quem ficou sem horário que conte; e desligar depois não tira a
 * etiqueta de ninguém. O diálogo diz as três coisas ANTES, que é o único
 * momento em que a frase serve. Desligar não mexe em contato nenhum, então não
 * há o que confirmar.
 *
 * ⚠️ O ESTADO E O RESULTADO VÊM DO CORPO DA ACTION, nunca de um
 * `router.refresh` que perca a corrida para os prefetches da barra lateral. O
 * número de contatos etiquetados é o que o banco contou na mesma transação.
 */

/** A frase de cada recusa. Textos que o produto já usa em outras telas. */
const TEXTO_DO_ERRO: Record<ErroClientePelaAgenda, string> = {
  sessao: "Your session expired. Sign in again.",
  somente_leitura: "Read-only or closed follow-up.",
  sem_empresa: "No active company.",
  sem_permissao: "Only an administrator can change this rule.",
  mfa: "Confirm two-step verification.",
  tente_de_novo: "Another change was in progress. Try again.",
  falha: "I couldn't save that change right now.",
};

/**
 * A frase do resultado, escolhida pelos QUATRO números que o banco devolve.
 *
 * A versão anterior escolhia só por `ganharam_etiqueta`, e medido num banco
 * real: religar sem nada novo devolve `{ganharam: 0, clientes: 2}`, e a tela
 * afirmava "Nenhum contato tinha horário marcado ainda" sobre dois clientes.
 *
 * O conserto daquela vez cobriu `clientes > 0` e deixou o RAMO IRMÃO de pé —
 * medido depois, no mesmo banco: uma organização cujo único contato TEM horário
 * marcado, todos cancelados, devolve `{ganharam: 0, clientes: 0, perderam: 0}`
 * e caía na última frase, dizendo que ninguém tinha horário. Numa clínica com
 * cancelamentos é a primeira frase que se lê depois de ligar. Por isso o banco
 * passou a contar `com_agendamento_que_nao_conta`: zero etiquetas novas tem
 * QUATRO causas, e cada uma tem a sua frase.
 */
function frasesDoResultado(
  r: ResultadoClientePelaAgenda,
  t: (texto: string) => string,
): { ganho: string; perda: string | null } {
  const ganho =
    r.ganharam_etiqueta > 1
      ? t("{n} contacts got the “client” tag.").replace("{n}", String(r.ganharam_etiqueta))
      : r.ganharam_etiqueta === 1
        ? t("1 contact got the “client” tag.")
        : r.clientes > 1
          ? t("No new contact got the tag: {c} contacts were already clients.").replace(
              "{c}",
              String(r.clientes),
            )
          : r.clientes === 1
            ? t("No new contact got the tag: 1 contact was already a client.")
            : r.perderam_etiqueta > 0
              ? t("No contact got the tag.")
              : r.com_agendamento_que_nao_conta > 0
                ? t(
                    "No contact became a client: the existing appointments are canceled or marked as no-show.",
                  )
                : t(
                    "No contact had an appointment yet. Anyone who books one from now on gets the tag.",
                  );

  const perda =
    r.perderam_etiqueta > 1
      ? t(
          "{m} contacts lost the “client” tag: while the rule was off, their appointments were canceled, marked as no-show, or deleted.",
        ).replace("{m}", String(r.perderam_etiqueta))
      : r.perderam_etiqueta === 1
        ? t(
            "1 contact lost the “client” tag: while the rule was off, their appointments were canceled, marked as no-show, or deleted.",
          )
        : null;

  return { ganho, perda };
}

export function ClientePelaAgenda({
  ligadoInicial,
  podeLigar,
}: {
  ligadoInicial: boolean;
  /** Espelha o papel `admin` que `fn_definir_cliente_pela_agenda` cobra. Cortesia, não autorização. */
  podeLigar: boolean;
}) {
  const t = useT();
  const idDoRotulo = useId();
  const [ligado, setLigado] = useState(ligadoInicial);
  const [confirmando, setConfirmando] = useState(false);
  const [resultado, setResultado] = useState<ResultadoClientePelaAgenda | null>(null);
  const [erro, setErro] = useState<ErroClientePelaAgenda | null>(null);
  const [salvando, iniciar] = useTransition();

  function aplicar(novo: boolean) {
    setErro(null);
    setResultado(null);
    iniciar(async () => {
      const r = await definirClientePelaAgenda(novo);
      if (!r.ok) {
        setErro(r.erro);
        return;
      }
      setLigado(r.ligado);
      // Só a LIGAÇÃO tem o que contar; ao desligar, nenhum contato mudou.
      if (r.ligado && r.mudou) {
        setResultado({
          ligado: r.ligado,
          mudou: r.mudou,
          ganharam_etiqueta: r.ganharam_etiqueta,
          perderam_etiqueta: r.perderam_etiqueta,
          clientes: r.clientes,
          com_agendamento_que_nao_conta: r.com_agendamento_que_nao_conta,
        });
      }
    });
  }

  const frases = resultado ? frasesDoResultado(resultado, t) : null;

  function aoMudar(novo: boolean) {
    if (novo) {
      setConfirmando(true);
      return;
    }
    aplicar(false);
  }

  return (
    <section className="space-y-3 rounded-xl border p-4" data-testid="cliente-pela-agenda">
      <h2 className="font-semibold">{t("Clients by calendar")}</h2>

      <div className="flex items-center gap-3">
        <Switch
          checked={ligado}
          onCheckedChange={aoMudar}
          disabled={!podeLigar || salvando}
          aria-labelledby={idDoRotulo}
          data-testid="cliente-pela-agenda-interruptor"
        />
        <span id={idDoRotulo} className="text-sm font-medium">
          {t("Anyone with a scheduled appointment becomes a client")}
        </span>
      </div>

      <p className="text-sm text-text-muted">
        {t(
          "With this turned on, every contact with a scheduled appointment gets the “client” tag and their profile shows “Client since.” When you turn it on, anyone who already had an appointment also gets it. Canceled appointments and no-shows don't count: if a contact has no appointment left that counts, the tag the system added is removed — the one the team added by hand stays. If someone on the team removes the tag, it doesn't come back.",
        )}
      </p>

      <p className="text-sm" data-testid="cliente-pela-agenda-estado">
        {ligado
          ? t("On: anyone who books an appointment gets the “client” tag right away.")
          : t(
              "Off: no one gets the tag, the profile doesn't show “Client since,” and every new contact enters through the default pipeline. Tags that already exist stay as they are.",
            )}
      </p>

      <p className="text-sm text-text-muted">
        {t(
          "The “When a contact gets a tag” automations fire once per contact: the first time the system adds the tag. They don't fire for anyone who was already a client when you turned it on, for anyone who already had the tag added by hand, or again for anyone who cancels and books again.",
        )}
      </p>

      {!podeLigar && (
        <p className="text-sm text-text-muted">{t("Only an administrator can change this rule.")}</p>
      )}

      {frases && (
        <div role="status" className="space-y-1 text-sm" data-testid="cliente-pela-agenda-resultado">
          <p>{frases.ganho}</p>
          {frases.perda && <p>{frases.perda}</p>}
        </div>
      )}

      {erro && (
        <p role="alert" className="text-sm text-destructive" data-testid="cliente-pela-agenda-erro">
          {t(TEXTO_DO_ERRO[erro])}
        </p>
      )}

      <AlertDialog open={confirmando} onOpenChange={setConfirmando}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("Turn on clients by calendar?")}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(
                "All contacts who already had an appointment (not counting cancellations and no-shows) get the “client” tag now. If the rule was already on, anyone left without an appointment that counts loses the tag the system had added. Turning it off later doesn't remove the tag from anyone.",
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("Cancel")}</AlertDialogCancel>
            <Button
              onClick={() => {
                setConfirmando(false);
                aplicar(true);
              }}
              data-testid="cliente-pela-agenda-confirmar"
            >
              {t("Turn on")}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
