"use client";

import { useId, useState, useTransition } from "react";

import {
  definirMeetAberto,
  type ErroMeetAberto,
} from "@/app/actions/settings/definirMeetAberto";
import { Switch } from "@/components/ui/switch";
import { AVISO_MEET_ABERTO } from "@/lib/schemas/settings";
import { useT } from "@/hooks/i18n/useT";

/**
 * "GOOGLE MEET COM ACESSO ABERTO" — o interruptor da issue #2063 (migration
 * 0648), irmã de `AgendaDosColegas`: mesma tela, mesmo piso `manager`, mesma
 * leitura pela SESSÃO, mesmo `revalidatePath`, mesmo formato de erro.
 *
 * DESLIGADO (o padrão, e o de toda organização que já instalou): nada muda — o
 * Meet da reunião nasce pedindo para participar, como sempre. LIGADO, e só com
 * a conexão que recebeu o escopo opcional `meetings.space.created`, o espaço é
 * criado já aberto por `spaces.create` (lib/agenda/google/sync-executor.ts).
 *
 * ─── Por que o AVISO fica ao lado do interruptor, e não num diálogo ────────
 *
 * Ligar isto é decidir que qualquer pessoa com o LINK entra na reunião sem
 * ser admitida. É a única opção desta tela que troca segurança por
 * conveniência, então o risco se diz no mesmo lugar onde ele se liga: quem
 * lê a frase antes de apertar não precisa de confirmação depois. Um
 * diálogo de confirmação viraria cerimônia para o que se desfaz com o mesmo
 * clique — mas ele ESCONDERIA a frase, e a frase é o que importa.
 *
 * ⚠️ O interruptor NÃO é a autorização: quem grava é
 * `fn_definir_google_meet_acesso_aberto`, no banco. `podeMudar` é cortesia.
 */

/**
 * O AVISO DE RISCO (#2063). Mora em `lib/schemas/settings.ts`, ao lado da
 * leitura da opção, e é reexportado aqui porque é ele que se procura na tela.
 */
export { AVISO_MEET_ABERTO };

/**
 * A MEIA BOCA DO SELF-HOST (#2063, item 4). No self-host quem conecta o Google
 * é o próprio operador, com o app OAuth dele: sem a Meet API ligada no projeto
 * Google Cloud e sem o escopo na tela de consentimento, o `spaces.create`
 * devolve 403 e a reunião nasce com o Meet "confiável" do Calendar. Esta frase
 * é o aviso disso, e a mesma explicação está na doc de setup.
 */
export const AVISO_SELF_HOST =
  "On self-host, whoever connects Google uses their own OAuth app: turn on the Meet API in Google Cloud and add the meetings.space.created scope to the consent screen of your project — without it, Google rejects the open space and the link comes out plain.";

/** A frase de cada recusa. As gerais são as que as irmãs já usam. */
const TEXTO_DO_ERRO: Record<ErroMeetAberto, string> = {
  sessao: "Your session expired. Sign in again.",
  somente_leitura: "Read-only or closed follow-up.",
  sem_empresa: "No active company.",
  sem_permissao: "Only a manager or administrator can change this rule.",
  mfa: "Confirm two-step verification.",
  tente_de_novo: "Another change was in progress. Try again.",
  falha: "I couldn't save that change right now.",
};

export function MeetComAcessoAberto({
  ligadoInicial,
  podeMudar,
}: {
  /** `organizations.settings.google_meet_acesso_aberto` (migration 0648). */
  ligadoInicial: boolean;
  /** Espelha o piso `manager` da RPC. Cortesia, não autorização. */
  podeMudar: boolean;
}) {
  const t = useT();
  const idDoRotulo = useId();
  const [ligado, setLigado] = useState(ligadoInicial);
  const [erro, setErro] = useState<ErroMeetAberto | null>(null);
  const [salvando, iniciar] = useTransition();

  function aplicar(novo: boolean) {
    setErro(null);
    iniciar(async () => {
      const r = await definirMeetAberto(novo);
      if (!r.ok) {
        setErro(r.erro);
        return;
      }
      // O estado vem do CORPO da action, nunca de um refresh que perca a
      // corrida para os prefetches — mesma régua das duas irmãs.
      setLigado(r.ligado);
    });
  }

  return (
    <section className="space-y-3 rounded-xl border p-4" data-testid="meet-acesso-aberto">
      <h2 className="font-semibold">{t("Open-access Google Meet")}</h2>

      <div className="flex items-center gap-3">
        <Switch
          checked={ligado}
          onCheckedChange={aplicar}
          disabled={!podeMudar || salvando}
          aria-labelledby={idDoRotulo}
          data-testid="meet-acesso-aberto-interruptor"
        />
        <span id={idDoRotulo} className="text-sm font-medium">
          {t("The meeting's Meet is created with open access")}
        </span>
      </div>

      <p className="text-sm text-text-muted">
        {t(
          "With this on, when a booking gets a Meet the space is born open: anyone with the link gets in without asking to join. Off, Meet keeps asking for permission — the usual behavior.",
        )}
      </p>

      {/* O risco declarado AO LADO da opção: é a única troca de segurança por
          conveniência que esta tela faz, e quem lê antes de apertar não
          precisa de confirmação depois. */}
      <p
        className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm"
        data-testid="meet-acesso-aberto-aviso"
      >
        {t(AVISO_MEET_ABERTO)}
      </p>

      <p className="text-sm text-text-muted" data-testid="meet-acesso-aberto-self-host">
        {t(AVISO_SELF_HOST)}
      </p>

      {/* O escopo do espaço aberto só entra no consentimento: quem conectou
          antes de ligar a opção não o tem, e o gate do executor fica fechado
          até a reconexão. */}
      <p className="text-sm text-text-muted" data-testid="meet-acesso-aberto-reconectar">
        {t(
          "If Google Calendar was already connected, the option only takes effect after you reconnect it: reconnecting is when Google grants permission to create the open Meet.",
        )}
      </p>

      {!podeMudar && (
        <p className="text-sm text-text-muted">
          {t("Only a manager or administrator can change this rule.")}
        </p>
      )}

      {erro && (
        <p role="alert" className="text-sm text-destructive" data-testid="meet-acesso-aberto-erro">
          {t(TEXTO_DO_ERRO[erro])}
        </p>
      )}
    </section>
  );
}
