"use client";

import { useId, useState, useTransition } from "react";

import {
  definirAgendaDosColegas,
  type ErroAgendaDosColegas,
} from "@/app/actions/settings/definirAgendaDosColegas";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

/**
 * AGENDA DOS COLEGAS — o interruptor da opção da migration 0343 (issue #978).
 *
 * Mora em Configurações › Tipos de agendamento, ao lado de "Clientes pela
 * agenda" e dos prazos da agenda: é a tela das regras de comportamento da
 * agenda por organização.
 *
 * LIGADO (o padrão, e o de quem já instalou): qualquer Atendente cancela e
 * remarca o compromisso de qualquer colega — o comportamento de sempre, e por
 * isso não há nada a avisar nem a confirmar. DESLIGADO: cada Atendente mexe só
 * no compromisso de que é dono; Gerente e Administrador seguem mexendo em tudo.
 *
 * ⚠️ NÃO PEDE CONFIRMAÇÃO, e a diferença para "Clientes pela agenda" é o
 * motivo: ali ligar reescreve etiquetas de toda a organização numa transação.
 * Aqui não se reescreve dado nenhum — a regra é lida no ato, e desfazer é
 * apertar de novo. Um diálogo de confirmação para o que se desfaz com o mesmo
 * clique seria cerimônia.
 *
 * ⚠️ DESLIGADA, ESTA OPÇÃO TAMBÉM MUDA O QUE O ATENDENTE VÊ — na agenda E nas
 * tarefas. Até a migration 0680 (issue #2902) ela só governava a escrita, e esta
 * tela afirmava que a leitura não mudava. Hoje, desligada, a agenda e as
 * tarefas seguem `visibility_mode` (Configurações › "O que cada atendente
 * enxerga"), como conversas e negócios: `fn_can_view_appointment` e
 * `fn_can_view_task`. Ligada, a RLS abre a organização inteira para o
 * atendente. Usar ESTA opção para a leitura foi escolha do PR #2954, não da
 * #978 (que decidiu só marcar/remarcar/cancelar) — se um dia virar opção
 * própria, a frase da tela muda junto.
 *
 * ⚠️ O interruptor NÃO é a autorização: quem decide é
 * `fn_definir_colegas_podem_mexer_na_agenda`, no banco. `podeMudar` é cortesia —
 * ele desabilita o controle para quem o banco recusaria de qualquer jeito.
 */

/** A frase de cada recusa. As gerais são as que "Clientes pela agenda" já usa. */
const TEXTO_DO_ERRO: Record<ErroAgendaDosColegas, string> = {
  sessao: "Your session expired. Sign in again.",
  somente_leitura: "Read-only or closed follow-up.",
  sem_empresa: "No active company.",
  sem_permissao: "Only a manager or administrator can change this rule.",
  mfa: "Confirm two-step verification.",
  tente_de_novo: "Another change was in progress. Try again.",
  falha: "I couldn't save that change right now.",
};

export function AgendaDosColegas({
  ligadoInicial,
  podeMudar,
}: {
  ligadoInicial: boolean;
  /**
   * Espelha o piso `manager` que `fn_definir_colegas_podem_mexer_na_agenda`
   * cobra. Cortesia, não autorização.
   */
  podeMudar: boolean;
}) {
  const t = useT();
  const idDoRotulo = useId();
  const [ligado, setLigado] = useState(ligadoInicial);
  const [erro, setErro] = useState<ErroAgendaDosColegas | null>(null);
  const [salvando, iniciar] = useTransition();

  function aplicar(novo: boolean) {
    setErro(null);
    iniciar(async () => {
      const r = await definirAgendaDosColegas(novo);
      if (!r.ok) {
        setErro(r.erro);
        return;
      }
      // O estado vem do CORPO da action (`ligado` do banco), nunca de um
      // `router.refresh` que perca a corrida para os prefetches.
      setLigado(r.ligado);
    });
  }

  return (
    <section className="space-y-3 rounded-xl border p-4" data-testid="agenda-dos-colegas">
      <h2 className="font-semibold">{t("Colleagues' calendar")}</h2>

      <div className="flex items-center gap-3">
        <Switch
          checked={ligado}
          onCheckedChange={aplicar}
          disabled={!podeMudar || salvando}
          aria-labelledby={idDoRotulo}
          data-testid="agenda-dos-colegas-interruptor"
        />
        <span id={idDoRotulo} className="text-sm font-medium">
          {t("Agents can modify colleagues' calendars")}
        </span>
      </div>

      <p className="text-sm text-text-muted">
        {t(
          "With this on, any agent can see, cancel and reschedule any colleague's appointment, and see and edit the team's tasks — that's how it's always worked. Turned off, each agent can only modify the appointments they're responsible for; managers and administrators can still modify everything.",
        )}
      </p>

      <p className="text-sm" data-testid="agenda-dos-colegas-estado">
        {ligado
          ? t("On: any agent can modify any colleague's calendar and tasks.")
          : t(
              "Off: each agent can only modify their own calendar, and the calendar and tasks follow what they can see. Managers and administrators can still modify everything.",
            )}
      </p>

      <p className="text-sm text-text-muted">
        {t(
          "When off, the calendar and tasks also follow “What each agent sees”: under “Only their own” or “Their own, plus the ones that don't have an owner yet”, agents see and modify only their own appointments and tasks, plus the tasks they created (and, in the second mode, whatever has no owner yet). Under “Everyone sees everything”, they still see everything.",
        )}
      </p>

      {!podeMudar && (
        <p className="text-sm text-text-muted">
          {t("Only a manager or administrator can change this rule.")}
        </p>
      )}

      {erro && (
        <p role="alert" className="text-sm text-destructive" data-testid="agenda-dos-colegas-erro">
          {t(TEXTO_DO_ERRO[erro])}
        </p>
      )}
    </section>
  );
}
