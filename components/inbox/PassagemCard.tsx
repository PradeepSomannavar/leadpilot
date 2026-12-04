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
  contatoId: string | null;
  onAssumir: () => void;
  assumindo: boolean;
}

export function PassagemCard({ cartao: card, contatoId: contactId, onAssumir: onClaim, assumindo: claiming }: Props) {
  const t = useT();
  const localeOfData = useLocaleDeData();
  const titleId = useId();
  const time = format(new Date(card.criadoEm), "dd/MM HH:mm", { locale: localeOfData });

  if (card.recolhido) {
    return (
      <div className="flex w-full justify-center px-4 py-1">
        <details
          className="w-full max-w-[85%] rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm"
          data-testid="cartao-passagem"
          data-passagem-recolhido="true"
        >
          <summary className="cursor-pointer text-xs text-muted-foreground">
            {t(card.motivo)}
            {card.percebidoPeloJev && <> {t("(detected by Jev)")}</>} · {time}
          </summary>
          <div className="mt-2">
            <Body cartao={card} tituloId={titleId} />
          </div>
        </details>
      </div>
    );
  }

  const inOpen = card.estado === "aberta";

  return (
    <div className="flex w-full justify-center px-4 py-2">
      <article
        aria-labelledby={titleId}
        data-testid="cartao-passagem"
        data-passagem-estado={card.estado}
        className={
          inOpen
            ? "w-full max-w-[85%] rounded-xl border border-warning/50 bg-warning-bg px-3 py-2.5 text-sm shadow-sm"
            : "w-full max-w-[85%] rounded-xl border border-border bg-muted/40 px-3 py-2.5 text-sm shadow-sm"
        }
      >
        <div className="flex items-start justify-between gap-2">
          <h3 id={titleId} className="flex items-center gap-1.5 text-[13px] font-semibold">
            <Robot size={14} weight="fill" aria-hidden />
            {t(card.titulo)}
          </h3>
          <span className="shrink-0 text-[11px] text-muted-foreground">{time}</span>
        </div>

        <Body cartao={card} tituloId={titleId} />

        <Footer
          cartao={card}
          contatoId={contactId}
          onAssumir={onClaim}
          assumindo={claiming}
        />
      </article>
    </div>
  );
}

function Body({ cartao: cardLocal, tituloId: titleIdLocal }: { cartao: CartaoDaPassagem; tituloId: string }) {
  const t = useT();

  if (cardLocal.anonimizada) {
    return (
      <p className="mt-1.5 text-xs text-muted-foreground">
        {t("This contact was anonymized at their request. The context of this handoff was deleted.")}
      </p>
    );
  }

  return (
    <>
      <p className="mt-1.5 font-medium" data-testid="passagem-motivo">
        {t(cardLocal.motivo)}
        {cardLocal.percebidoPeloJev && <> {t("(detected by Jev)")}</>}
      </p>

      {cardLocal.clienteQuer !== null && (
        <Section rotulo={t("The client wants")}>
          <p className="whitespace-pre-wrap break-words">{cardLocal.clienteQuer}</p>
        </Section>
      )}

      {cardLocal.tentativas.length > 0 && (
        <Section rotulo={t("The AI already tried")}>
          <ol className="list-decimal space-y-0.5 pl-4" data-testid="passagem-tentativas">
            {cardLocal.tentativas.map((attempt, i) => (
              <li key={`${titleIdLocal}-t${i}`} className="whitespace-pre-wrap break-words">
                {attempt.o_que}
                {attempt.desfecho !== undefined && ` → ${attempt.desfecho}`}
              </li>
            ))}
          </ol>
        </Section>
      )}

      {cardLocal.falaDoCliente !== null && (
        <Section rotulo={t("Client's last words")}>
          <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border pl-2 italic">
            {`“${cardLocal.falaDoCliente}”`}
          </blockquote>
        </Section>
      )}

      {cardLocal.resumo !== null && (
        <Section rotulo={t("AI summary (double-check)")}>
          <p className="whitespace-pre-wrap break-words" data-testid="passagem-resumo">
            {cardLocal.resumo}
          </p>
        </Section>
      )}

      {cardLocal.textoDeQuemPassou !== null && (
        <Section rotulo={t("Written by whoever handed it off")}>
          <p className="whitespace-pre-wrap break-words">{cardLocal.textoDeQuemPassou}</p>
        </Section>
      )}

      {cardLocal.semContexto && !cardLocal.anonimizada && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          {t("No accumulated summary yet — the conversation is recent. Scroll up to see everything that was said.")}
        </p>
      )}

      {cardLocal.aviso !== null && (
        <p
          className="mt-2 flex items-start gap-1.5 text-xs"
          data-testid="passagem-aviso-ao-cliente"
        >
          {cardLocal.aviso.avisado ? (
            <span>{t("The client has already been notified that a person will take over.")}</span>
          ) : (
            <>
              <Warning size={13} weight="fill" aria-hidden className="mt-0.5 shrink-0" />
              <span>
                {t("The client was NOT notified — they're waiting without knowing.")}
                {cardLocal.aviso.frase !== null && ` (${t(cardLocal.aviso.frase)})`}
              </span>
            </>
          )}
        </p>
      )}
    </>
  );
}

function Section({ rotulo: label, children }: { rotulo: string; children: React.ReactNode }) {
  return (
    <div className="mt-2">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <div className="mt-0.5">{children}</div>
    </div>
  );
}

function Footer({
  cartao: cardLocal2,
  contatoId: contactIdLocal,
  onAssumir: onClaimLocal,
  assumindo: claimingLocal,
}: {
  cartao: CartaoDaPassagem;
  contatoId: string | null;
  onAssumir: () => void;
  assumindo: boolean;
}) {
  const t = useT();

  if (cardLocal2.estado === "reconhecida") {
    return (
      <p className="mt-2 text-[11px] text-muted-foreground">
        {cardLocal2.assumidaPor === null
          ? t("Someone on the team has already taken over this conversation.")
          : `${t("Taken over by")} ${cardLocal2.assumidaPor}`}
      </p>
    );
  }

  if (cardLocal2.estado === "devolvida") {
    return (
      <p className="mt-2 text-[11px] text-muted-foreground">
        {t("Conversation returned to automatic — no one took over.")}
      </p>
    );
  }

  switch (cardLocal2.acao.tipo) {
    case "assumir_e_responder":
      return (
        <div className="mt-2.5 flex justify-end">
          <Button size="sm" onClick={onClaimLocal} disabled={claimingLocal} data-testid="passagem-assumir">
            {claimingLocal ? t("Taking over...") : t("Take over and reply")}
          </Button>
        </div>
      );
    case "abrir_contato":
      return (
        <div className="mt-2.5 flex justify-end">
          {contactIdLocal !== null ? (
            <Button size="sm" variant="outline" asChild data-testid="passagem-abrir-contato">
              <Link href={`/app/contacts/${contactIdLocal}`}>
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
      return (
        <p className="mt-2 text-[11px] text-muted-foreground">
          {cardLocal2.acao.donoNome === null
            ? t("Someone else is handling this. If you need to take over, use Transfer at the top of the conversation.")
            : `${cardLocal2.acao.donoNome} ${t("is handling this. If you need to take over, use Transfer at the top of the conversation.")}`}
        </p>
      );
    case "nenhuma":
      return null;
  }
}
