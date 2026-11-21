"use client";

import Link from "next/link";
import { useId } from "react";
import { format } from "date-fns";

import { Button } from "@/components/ui/button";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type { CartaoDaPassagem } from "@/lib/escalacao/cartao-da-passagem";
import { Robot, Warning } from "@/lib/ui/icons";

interface Props {
  cartao: CartaoDaPassagem;
  /** Para o gesto de opt-out: a ficha do contato é onde mora o bloqueio. */
  contatoId: string | null;
  /** Assumir a conversa. É o MESMO gesto do cabeçalho — uma rota, um efeito. */
  onAssumir: () => void;
  assumindo: boolean;
}

/** O CARTÃO "POR QUE A IA PASSOU PARA VOCÊ", dentro do fio da conversa. */
export function PassagemCard({ cartao, contatoId, onAssumir, assumindo }: Props) {
  const t = useT();
  const localeDaData = useLocaleDeData();
  const tituloId = useId();
  const hora = format(new Date(cartao.criadoEm), "dd/MM HH:mm", { locale: localeDaData });

  if (cartao.recolhido) {
    return (
      <div className="flex w-full justify-center px-4 py-1">
        <details
          className="w-full max-w-[85%] rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm"
          data-testid="cartao-passagem"
          data-passagem-recolhido="true"
        >
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {t(cartao.motivo)}
            {cartao.percebidoPeloJev && <> {t("(detected by Jev)")}</>} · {hora}
          </summary>
          <div className="mt-2">
            <Corpo cartao={cartao} tituloId={tituloId} />
          </div>
        </details>
      </div>
    );
  }

  const emAberto = cartao.estado === "aberta";

  return (
    <div className="flex w-full justify-center px-4 py-2">
      <article
        aria-labelledby={tituloId}
        data-testid="cartao-passagem"
        data-passagem-estado={cartao.estado}
        className={
          emAberto
            ? "w-full max-w-[85%] rounded-xl border border-warning/50 bg-warning-bg px-3 py-2.5 text-sm shadow-sm"
            : "w-full max-w-[85%] rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm shadow-sm"
        }
      >
        <div className="flex items-start justify-between gap-2">
          <h3 id={tituloId} className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Robot size={14} weight="fill" aria-hidden />
            {t(cartao.titulo)}
          </h3>
          <span className="shrink-0 text-[11px] text-muted-foreground">{hora}</span>
        </div>

        <Corpo cartao={cartao} tituloId={tituloId} />

        <Rodape
          cartao={cartao}
          contatoId={contatoId}
          onAssumir={onAssumir}
          assumindo={assumindo}
        />
      </article>
    </div>
  );
}

/** As seções. Separado do invólucro porque o estado recolhido reusa exatamente isto. */
function Corpo({ cartao, tituloId }: { cartao: CartaoDaPassagem; tituloId: string }) {
  const t = useT();

  if (cartao.anonimizada) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        {t("This contact was anonymized at their request. The context of this handoff was deleted.")}
      </p>
    );
  }

  return (
    <>
      <p className="mt-1.5 font-medium" data-testid="passagem-motivo">
        {t(cartao.motivo)}
        {cartao.percebidoPeloJev && <> {t("(detected by Jev)")}</>}
      </p>

      {cartao.clienteQuer !== null && (
        <Secao rotulo={t("The client wants")}>
          <p className="whitespace-pre-wrap break-words">{cartao.clienteQuer}</p>
        </Secao>
      )}

      {cartao.tentativas.length > 0 && (
        <Secao rotulo={t("The AI already tried")}>
          <ol className="list-decimal space-y-0.5 pl-4" data-testid="passagem-tentativas">
            {cartao.tentativas.map((tentativa, i) => (
              <li key={`${tituloId}-t${i}`} className="whitespace-pre-wrap break-words">
                {tentativa.o_que}
                {tentativa.desfecho !== undefined && ` → ${tentativa.desfecho}`}
              </li>
            ))}
          </ol>
        </Secao>
      )}

      {/* Aspas e itálico separam a PALAVRA DO CLIENTE da conclusão da IA. Quem lê
          precisa saber o que foi dito de quem interpretou — é a mitigação de
          injeção pelo histórico levada para a tela, não só para o prompt. */}
      {cartao.falaDoCliente !== null && (
        <Secao rotulo={t("Client's last words")}>
          <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border pl-2 italic">
            {`“${cartao.falaDoCliente}”`}
          </blockquote>
        </Secao>
      )}

      {/* "(confira)" no rótulo, e não numa nota de rodapé: é a IA resumindo, e
          quem vai responder assume o que disser. Esconder a seção quando ela é o
          piso evita o cabeçalho órfão — três linhas para dizer nada. */}
      {cartao.resumo !== null && (
        <Secao rotulo={t("AI summary (double-check)")}>
          <p className="whitespace-pre-wrap break-words" data-testid="passagem-resumo">
            {cartao.resumo}
          </p>
        </Secao>
      )}

      {cartao.textoDeQuemPassou !== null && (
        <Secao rotulo={t("Written by whoever handed it off")}>
          <p className="whitespace-pre-wrap break-words">{cartao.textoDeQuemPassou}</p>
        </Secao>
      )}

      {cartao.semContexto && !cartao.anonimizada && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t("No accumulated summary yet — the conversation is recent. Scroll up to see everything that was said.")}
        </p>
      )}

      {cartao.aviso !== null && (
        <p
          className="mt-2 flex items-start gap-1.5 text-xs"
          data-testid="passagem-aviso-ao-cliente"
        >
          {cartao.aviso.avisado ? (
            <span>{t("The client has already been notified that a person will take over.")}</span>
          ) : (
            <>
              <Warning size={13} weight="fill" aria-hidden className="mt-0.5 shrink-0" />
              <span>
                {t("The client was NOT notified — they're waiting without knowing.")}
                {cartao.aviso.frase !== null && ` (${t(cartao.aviso.frase)})`}
              </span>
            </>
          )}
        </p>
      )}
    </>
  );
}

function Secao({ rotulo, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="mt-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {rotulo}
      </p>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

/**
 * O gesto. QUAL gesto é decisão de `montarCartoesDaPassagem` — aqui só se
 * desenha, porque o vocabulário do banco que distingue os casos é proibido em …
 */
function Rodape({
  cartao,
  contatoId,
  onAssumir,
  assumindo,
}: {
  cartao: CartaoDaPassagem;
  contatoId: string | null;
  onAssumir: () => void;
  assumindo: boolean;
}) {
  const t = useT();

  if (cartao.estado === "reconhecida") {
    return (
      <p className="mt-2 text-[11px] text-muted-foreground">
        {cartao.assumidaPor === null
          ? t("Someone on the team has already taken over this conversation.")
          : `${t("Taken over by")} ${cartao.assumidaPor}`}
      </p>
    );
  }

  if (cartao.estado === "devolvida") {
    return (
      <p className="mt-2 text-[11px] text-muted-foreground">
        {t("Conversation returned to automatic — no one took over.")}
      </p>
    );
  }

  switch (cartao.acao.tipo) {
    case "assumir_e_responder":
      return (
        <div className="mt-2.5 flex justify-end">
          <Button size="sm" onClick={onAssumir} disabled={assumindo} data-testid="passagem-assumir">
            {assumindo ? t("Taking over...") : t("Take over and reply")}
          </Button>
        </div>
      );
    case "abrir_contato":
      // Sem convite de responder, de propósito: um botão que diz "assumir e
      // responder" empurra alguém a escrever para quem acabou de pedir para …
      return (
        <div className="mt-2.5 flex justify-end">
          {contatoId !== null ? (
            <Button size="sm" variant="outline" asChild data-testid="passagem-abrir-contato">
              <Link href={`/app/contacts/${contatoId}`}>
                {t("Open the contact to confirm the block")}
              </Link>
            </Button>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              {t("Confirm in the contact's profile whether they asked to stop receiving messages.")}
            </p>
          )}
        </div>
      );
    case "avisa_quem_atende":
      // O gesto que existe é transferir, e ele mora no cabeçalho. Duplicá-lo
      // aqui seria dois botões para um ato;
      return (
        <p className="mt-2 text-[11px] text-muted-foreground">
          {cartao.acao.donoNome === null
            ? t("Someone else is handling this. If you need to take over, use Transfer at the top of the conversation.")
            : `${cartao.acao.donoNome} ${t("is handling this. If you need to take over, use Transfer at the top of the conversation.")}`}
        </p>
      );
    case "nenhuma":
      return null;
  }
}
