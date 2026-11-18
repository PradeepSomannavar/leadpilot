"use client";
/**
 * A LISTA DOS ÚLTIMOS AVISOS — a superfície do registro de entregas.
 *
 * ## Por que ela não é opcional
 *
 * Doutrina do Sistema Vivo: mecanismo invisível é mecanismo que morre. Sem esta
 * lista, "os avisos estão saindo?" só se responde com `psql` — e num self-host
 * quem instalou não abre `psql`.
 *
 * ## Por que a FONTE é esta tabela, e não a Central
 *
 * A falha definitiva também abre um item na Central, mas a Central **não é a
 * fonte da verdade**: qualquer membro apaga um item dela pelo PostgREST hoje
 * (dívida anterior, declarada no motor). Uma tela que lesse "não há item
 * aberto" como "está tudo bem" mentiria justo para quem foi conferir.
 *
 * ## O destino sai MASCARADO, e a máscara é do servidor
 *
 * Quem lê esta lista pode ser `manager` (a RLS da tabela), e o telefone do
 * plantão não é assunto de quem só quer saber se o aviso saiu. A rota já manda
 * `destino_mascarado`; o número inteiro nunca entra no wire desta lista.
 *
 * ## O laço de retorno vive aqui embaixo
 *
 * Invariante 7: a feature declara o que muda quando ela erra. O contraste é
 * intra-organização — casos avisados × casos não avisados —, porque num
 * self-host existe UMA organização e contraste entre contas não existe.
 */
import Link from "next/link";
import { format } from "date-fns";

import { Card } from "@/components/ui/card";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { FRASE_DO_ERRO_DO_AVISO } from "@/lib/escalacao/vocabulario-do-aviso";
import type { EntregaNaTela } from "@/lib/escalacao/tela-do-aviso";
import type { LacoDoAviso } from "@/lib/escalacao/laco-do-aviso";
import { ArrowSquareOut } from "@/lib/ui/icons";

/**
 * A palavra que descreve cada estado da entrega para quem não programa.
 *
 * Tabela rasa de módulo: é assim que o guarda de espanhol resolve `t(X[k])` e
 * cobra tradução de cada uma. `pendente` diz "ainda tentando" e não "pendente",
 * que para um leigo parece coisa parada esperando ELE.
 */
const SITUACAO_DA_ENTREGA = {
  pendente: "Trying to send",
  enviado: "Delivered",
  falhou: "Not sent",
  cancelado: "Canceled",
} as const;

function situacao(status: string): string {
  return status in SITUACAO_DA_ENTREGA
    ? SITUACAO_DA_ENTREGA[status as keyof typeof SITUACAO_DA_ENTREGA]
    : status;
}

function fraseDoErro(codigo: string | null): string | null {
  if (!codigo) return null;
  return codigo in FRASE_DO_ERRO_DO_AVISO
    ? FRASE_DO_ERRO_DO_AVISO[codigo as keyof typeof FRASE_DO_ERRO_DO_AVISO]
    : null;
}

export function EntregasDoAviso({
  entregas,
  laco,
}: {
  entregas: EntregaNaTela[];
  laco: LacoDoAviso;
}) {
  const t = useT();
  const locale = useLocaleDeData();

  return (
    <Card className="p-4">
      <div className="mb-3 space-y-1">
        <h2 className="text-sm font-semibold">{t("Latest case alerts")}</h2>
        <p className="text-xs text-muted-foreground">
          {t(
            "This list records case alerts. The result of handoff-to-human alerts appears in the corresponding item in the Alert center.",
          )}
        </p>
      </div>

      {entregas.length === 0 ? (
        <p
          className="rounded-lg border border-dashed p-4 text-xs text-muted-foreground"
          data-testid="entregas-vazias"
        >
          {t(
            "No case alerts in this list yet. Attempts show up here when the assistant opens a case, even if they fail.",
          )}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border" data-testid="lista-de-entregas">
          {entregas.map((entrega) => {
            const frase = fraseDoErro(entrega.erro_codigo);
            const quando = entrega.enviado_em ?? entrega.created_at;
            return (
              <li key={entrega.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3">
                <span className="text-xs text-muted-foreground tabular-nums">
                  {format(new Date(quando), "MM/dd 'at' HH:mm", { locale })}
                </span>
                <span
                  className="text-xs font-medium"
                  data-testid={`entrega-situacao-${entrega.status}`}
                >
                  {t(situacao(entrega.status))}
                </span>
                <span className="text-xs text-muted-foreground">
                  {t(entrega.update_event_id ? "Client reply" : "Opening")}
                </span>
                <span className="text-xs text-muted-foreground">{entrega.destino_mascarado}</span>
                <Link
                  href={`/app/ai/cases?caso=${entrega.case_id}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                >
                  {t("Open the conversation")}
                  <ArrowSquareOut className="h-3 w-3" />
                </Link>
                {frase ? (
                  <span className="basis-full text-xs text-muted-foreground">{t(frase)}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      <LacoDeRetorno laco={laco} />
    </Card>
  );
}

/**
 * "O aviso adiantou alguma coisa?" — a única pergunta que justifica o recurso
 * continuar existindo.
 *
 * Os dois grupos contam do MESMO marco (a abertura do caso), que é o instante
 * em que o cliente começou a esperar. O atraso da própria entrega aparece
 * separado, porque é outra pergunta.
 */
function LacoDeRetorno({ laco }: { laco: LacoDoAviso }) {
  const t = useT();
  const temAmostra = laco.comAviso.respondidos > 0 || laco.semAviso.respondidos > 0;

  return (
    <div className="mt-4 border-t pt-3" data-testid="laco-do-aviso">
      <h3 className="text-xs font-semibold">{t("Is the alert speeding up response?")}</h3>
      {!temAmostra ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t(
            "There aren't enough cases in the last 30 days to compare yet. The comparison will appear on its own once there are.",
          )}
        </p>
      ) : (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <Medida
            titulo={t("Cases where the alert arrived")}
            casos={laco.comAviso.casos}
            respondidos={laco.comAviso.respondidos}
            minutos={laco.comAviso.medianaMinutos}
          />
          <Medida
            titulo={t("Cases without an alert")}
            casos={laco.semAviso.casos}
            respondidos={laco.semAviso.respondidos}
            minutos={laco.semAviso.medianaMinutos}
          />
        </div>
      )}
      <p className="mt-2 text-[11px] text-muted-foreground">
        {t(
          "Typical time between the assistant getting stuck and someone on the team acting, over the last 30 days. Both groups count from the same moment.",
        )}
      </p>
    </div>
  );
}

function Medida({
  titulo,
  casos,
  respondidos,
  minutos,
}: {
  titulo: string;
  casos: number;
  respondidos: number;
  minutos: number | null;
}) {
  const t = useT();
  return (
    <div className="rounded-lg border p-3">
      <p className="text-xs text-muted-foreground">{titulo}</p>
      <p className="text-lg font-semibold tabular-nums">
        {minutos === null ? "—" : `${minutos} min`}
      </p>
      <p className="text-[11px] text-muted-foreground">
        {respondidos}/{casos} {t("cases already had a team action")}
      </p>
    </div>
  );
}
