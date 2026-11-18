"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Warning, X } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";
import { useT } from "@/hooks/i18n/useT";

/**
 * O LEITOR que faltava.
 *
 * As rotas de OAuth do Google terminam TODOS os desfechos — sucesso e as nove
 * falhas — voltando para `/app/agenda` com `?erro=<código>` ou `?ok=`. Doze
 * sítios de escrita, dez códigos distintos, e **zero leitores** no repositório
 * inteiro até este arquivo.
 *
 * O que isso produzia: a pessoa clica em conectar a agenda, alguma coisa falha,
 * o navegador volta para a Agenda — e a tela desenha a grade normal, sem aviso,
 * sem faixa, sem uma palavra. Ela vê a mesma tela de antes e conclui que o
 * clique não fez nada. Metade escrita de um contrato é pior que contrato
 * nenhum, porque quem escreveu acha que avisou.
 *
 * ## Por que FAIXA e não toast, ao contrário do precedente
 *
 * A mecânica é a do `StatusToast` da Nuvemshop (ler a query, agir uma vez,
 * limpar a URL para o reload não repetir). O formato é outro de propósito:
 * toast some sozinho em quatro segundos, e sete dos dez desfechos aqui exigem
 * que a pessoa FAÇA algo — reconectar, pedir ajuda a quem instalou, tentar de
 * novo. Aviso que exige ação não pode depender de a pessoa estar olhando na
 * hora. Sucesso e desistência, que não pedem nada, saem em toast.
 *
 * ## E o texto NÃO é o do precedente
 *
 * O da Nuvemshop diz "code ausente", "access token", "Verifique
 * NUVEMSHOP_OAUTH_ENCRYPTION_KEY". Quem lê isto aqui não programa: é dono de
 * clínica, de imobiliária, de loja. Código em inglês com ponto no meio na tela
 * é o pior que esta entrega pode mostrar.
 */

type Desfecho = {
  /** `aviso` desenha faixa que fica; `nota` sai em toast e some. */
  formato: "aviso" | "nota";
  titulo: string;
  corpo: string;
  /** Quem consegue resolver: a própria pessoa, ou quem cuidou da instalação. */
  acao?: "reconectar" | "falar_com_quem_instalou";
};

const DESFECHOS: Record<string, Desfecho> = {
  // ---- o único sucesso ----
  agenda_conectada: {
    formato: "nota",
    titulo: "Google Calendar connected.",
    corpo: "Appointments already there show up here, and what you book here goes there too.",
  },

  // ---- NÃO É ERRO: a pessoa clicou "Cancelar" na tela do Google ----
  // Merece frase própria. Tratá-la como as outras nove diria "algo deu errado"
  // para quem apenas mudou de ideia — e ensinaria a pessoa a desconfiar de
  // avisos que, nas outras vezes, são verdadeiros.
  conexao_cancelada: {
    formato: "nota",
    titulo: "You canceled the connection.",
    corpo: "Nothing changed. Connect again whenever you want.",
  },

  // ---- da INSTALAÇÃO, não da pessoa: ela não tem o que fazer sozinha ----
  google_nao_configurado: {
    formato: "aviso",
    titulo: "This installation doesn't have the Google connection set up yet",
    corpo:
      "It's nothing you did. Whoever installed the system needs to add the Google credentials — until then, the calendar works normally, it just doesn't sync.",
    acao: "falar_com_quem_instalou",
  },
  cifra_indisponivel: {
    formato: "aviso",
    titulo: "I couldn't securely save the connection",
    corpo:
      "This installation is missing a security key, and without it I'd rather not store your access details. Whoever installed the system can fix this.",
    acao: "falar_com_quem_instalou",
  },

  // ---- transitórios: tentar de novo costuma resolver ----
  retorno_nao_verificavel: {
    formato: "aviso",
    titulo: "The connection took too long and expired",
    corpo: "This happens when the page stays open too long. Connecting again fixes it.",
    acao: "reconectar",
  },
  retorno_incompleto: {
    formato: "aviso",
    titulo: "Google returned an incomplete response",
    corpo: "The connection couldn't be completed. Trying again usually fixes it.",
    acao: "reconectar",
  },
  troca_de_codigo_falhou: {
    formato: "aviso",
    titulo: "Google didn't confirm the connection",
    corpo:
      "Authorization was given, but Google didn't return access. Try again; if it happens again, it may be instability on their side.",
    acao: "reconectar",
  },
  conta_indisponivel: {
    formato: "aviso",
    titulo: "I couldn't read the Google account data",
    corpo: "The connection was authorized, but Google didn't say which account it is. Try again.",
    acao: "reconectar",
  },
  /**
   * O 403 que NÃO passa com o tempo.
   *
   * Medido em produção em 2026-09-01: três tentativas seguidas de conectar, as
   * três com `HTTP 403` na leitura da agenda — e a tela mandando "Tente de
   * novo", porque o único desfecho disponível para esse caminho era
   * `conta_indisponivel`. A pessoa repetiria para sempre: a autorização está
   * certa, os escopos estão certos, e quem recusa é o projeto do Google Cloud.
   *
   * A ação é do DONO DA INSTALAÇÃO, no Console do Google, e não de quem clicou.
   * Por isso o texto não oferece "tentar de novo" como primeira saída — oferecer
   * o botão errado é o que fez três tentativas virarem zero diagnóstico.
   */
  google_recusou_o_acesso: {
    formato: "aviso",
    titulo: "Google refused access to the calendar",
    corpo:
      "Authorization worked, but Google denied reading the calendar. It's almost always the Google Calendar API turned off in this installation's Google Cloud project — turn it on in APIs & Services › Library › Google Calendar API and connect again. The exact reason Google returned was recorded in the Audit Log, under the calendar connection failure.",
    acao: "reconectar",
  },
  nao_consegui_guardar: {
    formato: "aviso",
    titulo: "The connection worked, but I couldn't save it",
    corpo:
      "Google authorized it, and the problem was saving it here. Try again — if it happens again, tell whoever looks after the system.",
    acao: "reconectar",
  },

  // ---- a pessoa precisa refazer marcando as caixas ----
  permissao_incompleta: {
    formato: "aviso",
    titulo: "Permission to read and write to your calendar is missing",
    corpo:
      "On the Google screen, some permissions were left unchecked. Without them, I can't see your busy times or send appointments. Connect again and keep the boxes checked.",
    acao: "reconectar",
  },
};

/**
 * Fallback para código que esta tela ainda não conhece.
 *
 * NUNCA mostra o código cru — "Erro: retorno_nao_verificavel" na tela é o
 * defeito que este componente existe para consertar. Diz o que se sabe (não
 * conectou), o que fazer (tentar de novo) e o que NÃO mudou (o resto da agenda).
 */
const DESCONHECIDO: Desfecho = {
  formato: "aviso",
  titulo: "I couldn't connect your Google Calendar",
  corpo: "The rest of the calendar keeps working normally. Trying again usually fixes it.",
  acao: "reconectar",
};

function lerDesfecho(params: URLSearchParams | ReturnType<typeof useSearchParams>) {
  const ok = params.get("ok");
  const erro = params.get("erro");
  if (!ok && !erro) return null;
  const chave = ok ?? erro!;
  return { chave, desfecho: DESFECHOS[chave] ?? (ok ? DESFECHOS.agenda_conectada! : DESCONHECIDO) };
}

export function AvisoDaConexaoGoogle() {
  const t = useT();
  const params = useSearchParams();
  const router = useRouter();
  const jaTratou = useRef(false);

  /**
   * Estado derivado na PRIMEIRA leitura, não dentro de um efeito.
   *
   * O efeito abaixo limpa a query (`router.replace`) para o reload não repetir o
   * aviso — e se a faixa dependesse de um `setState` DENTRO do efeito, ela
   * nasceria e morreria no mesmo ciclo: o replace apaga o parâmetro que a
   * alimenta. Ler uma vez no `useState` inicializador desacopla o que a tela
   * MOSTRA do que a URL ainda CARREGA.
   */
  const [faixa, setFaixa] = useState<Desfecho | null>(() => {
    const lido = lerDesfecho(params);
    return lido && lido.desfecho.formato === "aviso" ? lido.desfecho : null;
  });

  useEffect(() => {
    if (jaTratou.current) return;
    const lido = lerDesfecho(params);
    if (!lido) return;
    jaTratou.current = true;
    const { chave, desfecho } = lido;

    if (desfecho.formato === "aviso") {
      // a faixa já veio do estado inicial; aqui só se limpa a URL
    } else {
      // `import()` em vez de import de topo: o toast só é necessário em dois dos
      // dez desfechos, e carregá-lo sempre pesaria a tela que abre todo dia.
      void import("sonner").then(({ toast }) => {
        // `t()` aqui e não no catálogo: `DESFECHOS` é módulo, não componente,
        // e um Record de rótulos fechados se traduz no ponto de render — a
        // mesma fronteira dos outros vocabulários deste produto.
        if (chave === "agenda_conectada") toast.success(t(desfecho.titulo), { description: t(desfecho.corpo) });
        else toast(t(desfecho.titulo), { description: t(desfecho.corpo) });
      });
    }

    // Limpa a query para o reload não repetir o aviso — mesma razão do
    // precedente da casa.
    router.replace("/app/agenda");
  }, [params, router, t]);

  if (!faixa) return null;

  return (
    <div
      data-testid="aviso-conexao-google"
      data-acao={faixa.acao ?? "nenhuma"}
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-lg border p-3",
        "border-warning/40 bg-warning-bg",
      )}
    >
      <Warning size={18} weight="fill" className="mt-0.5 shrink-0 text-warning" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-text">{t(faixa.titulo)}</p>
        <p className="mt-0.5 text-xs leading-4 text-text-muted">{t(faixa.corpo)}</p>
      </div>
      {faixa.acao === "reconectar" && (
        <Button variant="outline" size="sm" data-testid="reconectar" className="shrink-0">
          {t("Connect again")}
        </Button>
      )}
      <button
        type="button"
        aria-label={t("Close alert")}
        data-testid="fechar-aviso-google"
        onClick={() => setFaixa(null)}
        className="shrink-0 rounded-sm p-1 text-text-muted transition-colors hover:bg-surface hover:text-text"
      >
        <X size={14} weight="bold" aria-hidden />
      </button>
    </div>
  );
}

/** Os códigos que esta tela sabe ler — exportado para o teste cobrar cobertura. */
export const CODIGOS_CONHECIDOS = Object.keys(DESFECHOS);
