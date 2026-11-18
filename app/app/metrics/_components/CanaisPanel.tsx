"use client";

/**
 * Quadro "POR CANAL" (issue #2390) — linha = canal/conexão, colunas = volume de
 * conversas, 1ª resposta (média) e vazamento ("Sem resposta").
 *
 * É o corte que faltava em `/app/metrics`: as telas existentes cortam por
 * atendente e por atividade, e a operação se organiza por NÚMERO (rodízio
 * #1330, paixa por conexão #2318). A conta mora na RPC `fn_channel_metrics`
 * (migration 0590) com a régua da irmã; esta tela só apresenta — somar de novo
 * aqui faria a tela e o teste dizerem coisas diferentes.
 *
 * Mesma forma da tabela "Performance por atendente" ao lado: mesmo `Card`,
 * mesma `Table`, o mesmo filtro de atendente da página e a mesma frase de
 * período vazio. Canal arquivado APARECE, marcado — a conversa existiu.
 */
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useT } from "@/hooks/i18n/useT";
import { useChannelMetrics } from "@/hooks/metrics/useChannelMetrics";
import { formatarDuracao, rotuloCanal, totalDeConversas } from "@/lib/metrics/canais";

/** A mesma célula do ranking de `MetricsClient`: "Rótulo valor" no cartão do celular. */
const CELULA_DE_NUMERO = "text-right tabular-nums max-md:p-0 max-md:text-left max-md:before:mr-1 max-md:before:text-muted-foreground max-md:before:content-[attr(data-rotulo)]";

interface Props {
  /** O filtro de atendente da página (`null` = todos); a RLS escopa quem olha. */
  owner: string | null;
}

export function CanaisPanel({ owner }: Props) {
  const t = useT();
  const { data, isLoading, isError } = useChannelMetrics(owner);

  if (isLoading) {
    return (
      <div className="flex flex-col gap-2" aria-busy="true" aria-label={t("By channel")}>
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{t("By channel")}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-destructive">{t("Failed to load channels.")}</p>
        </CardContent>
      </Card>
    );
  }

  const canais = data.data.channels;
  const total = totalDeConversas(canais);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">
          {t("By channel")} · {total} {total === 1 ? t("conversation") : t("conversations")}
          {owner ? ` ${t("of the agent")}` : ""}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {canais.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("No activity in the period.")}</p>
        ) : (
          <Table className="max-md:block">
            <TableHeader className="max-md:hidden">
              <TableRow>
                <TableHead>{t("Channel")}</TableHead>
                <TableHead className="text-right">{t("Conversations")}</TableHead>
                <TableHead className="text-right">{t("1st reply (average)")}</TableHead>
                <TableHead className="text-right">{t("No response")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="max-md:block">
              {canais.map((c) => (
                <TableRow
                  key={c.channel_session_id}
                  className="max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:py-2"
                >
                  <TableCell className="font-medium max-md:col-span-2 max-md:p-0">
                    {rotuloCanal(c, t)}
                    {c.is_archived ? (
                      <span className="text-muted-foreground"> ({t("archived")})</span>
                    ) : null}
                  </TableCell>
                  <TableCell data-rotulo={t("Conversations")} className={CELULA_DE_NUMERO}>
                    {c.conversations_handled}
                  </TableCell>
                  <TableCell data-rotulo={t("1st reply (average)")} className={CELULA_DE_NUMERO}>
                    {formatarDuracao(c.avg_first_response_seconds)}
                  </TableCell>
                  <TableCell data-rotulo={t("No response")} className={CELULA_DE_NUMERO}>
                    {c.sem_resposta}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
