"use client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { copyToClipboard } from "@/lib/clipboard";
import { useSystemVersion } from "@/hooks/system/useSystemVersion";
import { markdownParaTextoSimples } from "@/lib/system/changelog";
import { ehVersaoPublicada, textoDaRodadaDoBanco } from "@/lib/system/update-run";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useT } from "@/hooks/i18n/useT";
import { goToMfaChallenge } from "@/lib/auth/ir-ao-desafio-de-mfa";

// Sem `cd <pasta>`: o instalador não fixa o nome da pasta do clone
// (REPO_DIR é configurável, default "deskcommcrm" minúsculo) — quem tem …
const COMANDO_MANUAL = "bash hostgator-setup-kit/update.sh";

/** Tira o "v" das versões: a tela fala "1.1.0", não "v1.1.0". */
function semV(versao: string | undefined): string {
  return (versao ?? "").replace(/^v/i, "");
}

/** "14h10" — a hora da volta automática (#2757). */
function horaCurta(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}h${String(d.getMinutes()).padStart(2, "0")}`;
}

/** O um-clique que fecha o ciclo sem terminal (#2757). */
function BotaoVoltar({
  destino,
  mutate,
  isPending,
  erro,
}: {
  destino: string;
  mutate: () => void;
  isPending: boolean;
  erro: string | null;
}) {
  const t = useT();
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={mutate} disabled={isPending}>
          {isPending ? t("Going back…") : t("Go back to the previous version")}
        </Button>
        <span className="text-sm text-muted-foreground">
          {t("The system goes offline for about 2 minutes and comes back on version")}{" "}
          <strong>{destino}</strong>.
        </span>
      </div>
      <p className="mt-3 text-sm text-muted-foreground">
        {t(
          "Your data stays intact: the backup made before the attempt is still stored on the server.",
        )}
      </p>
      {erro && <p className="mt-3 text-sm text-error-fg">{erro}</p>}
    </>
  );
}

/**
 * Só o comando, como plano B, depois do botão "Voltar para a versão anterior"
 * (#2757).
 */
function comandoDeVolta(fromVersion: string | undefined): string {
  const anterior = semV(fromVersion);
  return ehVersaoPublicada(anterior)
    ? `bash hostgator-setup-kit/update.sh --to v${anterior} --force`
    : "bash hostgator-setup-kit/update.sh --force";
}

const PASSOS = [
  { chave: "backup", texto: "Backing up your data" },
  { chave: "codigo", texto: "Downloading the new version" },
  { chave: "banco", texto: "Updating the database" },
  { chave: "app", texto: "Restarting the system" },
] as const;

export function UpdatePanel() {
  const t = useT();
  const { data, isError } = useSystemVersion({ refetchInterval: 5_000 });
  const queryClient = useQueryClient();
  const [erro, setErro] = useState<string | null>(null);

  const atualizar = useMutation({
    mutationFn: async () => apiClient.post("/api/v1/system/update", {}),
    onSuccess: () => {
      setErro(null);
      queryClient.invalidateQueries({ queryKey: ["system-version"] });
    },
    onError: (err) => {
      // O código desta sessão venceu (ou nunca foi provado): "tente de novo"
      // não resolve, e entrar de novo não o pede a quem confiou no dispositivo.
      if (err instanceof ApiError && err.code === "mfa_required") return goToMfaChallenge();
      // 409 é estado de negócio ("já tem um run rodando" / "já está em dia"),
      // não falha técnica — mostra a mensagem que a API já escreveu em …
      const mensagem =
        err instanceof ApiError && err.status === 409
          ? t(err.message)
          : t("Couldn't start the update. Try again in a moment.");
      setErro(mensagem);
    },
  });

  // O botão "Voltar para a versão anterior" (#2757) — o MESMO pedido que a
  // tela pedia em forma de comando, agora registrado como run.
  const voltar = useMutation({
    mutationFn: async () => apiClient.post("/api/v1/system/update", { rollback: true }),
    onSuccess: () => {
      setErro(null);
      queryClient.invalidateQueries({ queryKey: ["system-version"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "mfa_required") return goToMfaChallenge();
      const mensagem =
        err instanceof ApiError && err.status === 409
          ? t(err.message)
          : t("I couldn't request going back to the previous version. Try again in a moment.");
      setErro(mensagem);
    },
  });

  // O atalho do estado de falha (#2756) — o MESMO endpoint de sempre, com um
  // corpo de UMA chave. O cliente manda a intenção e nunca um comando:
  const forcar = useMutation({
    mutationFn: async () => apiClient.post("/api/v1/system/update", { force: true }),
    onSuccess: () => {
      setErro(null);
      queryClient.invalidateQueries({ queryKey: ["system-version"] });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === "mfa_required") return goToMfaChallenge();
      const mensagem =
        err instanceof ApiError && err.status === 409
          ? t(err.message)
          : t("Couldn't start the update. Try again in a moment.");
      setErro(mensagem);
    },
  });

  // O app reinicia no meio da atualização: a requisição falhar aqui é
  // ESPERADA, não é erro. Só é erro de verdade se nunca houve run em curso.
  const rodando = data?.run?.status === "dispatched";

  /** O AVISO DE "SEM SMTP" ATRAVESSA TODOS OS ESTADOS DESTA TELA. */
  const semSmtp = data?.smtp_configured === false;

  if (isError && rodando) return <Reiniciando semSmtp={semSmtp} />;
  if (!data) {
    return (
      <Layout semSmtp={semSmtp}>
        <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
      </Layout>
    );
  }

  const versao = semV(data.current_version);
  const nova = semV(data.latest_version);

  if (rodando) {
    /** ESTE É O TRECHO EM QUE A TELA PARECIA TRAVADA. */
    /**
     * O alvo do pedido EM CURSO vem do run (#2757): um "voltar" tem como alvo
     * a versão de onde se saiu, e não a última publicada — dizer "Atualizando …
     */
    const destinoDoPedido = semV(data.run?.to_version) || nova;

    if (!data.run?.last_step) {
      return (
        <AguardandoOServidor
          dispatchedAt={data.run?.dispatched_at}
          // O destino é o do RUN (#2757) — a mesma razão do título logo abaixo.
          destino={destinoDoPedido}
          semSmtp={semSmtp}
        />
      );
    }

    return (
      <Layout semSmtp={semSmtp} titulo={`${t("Updating to version")} ${destinoDoPedido}`}>
        <ol className="space-y-2 text-sm">
          {PASSOS.map((passo) => {
            const indice = PASSOS.findIndex((p) => p.chave === data.run?.last_step);
            const atual = PASSOS.findIndex((p) => p.chave === passo.chave);
            const feito = indice >= 0 && atual <= indice;
            return (
              <li key={passo.chave} className={feito ? "text-foreground" : "text-muted-foreground"}>
                {feito ? "✓" : "○"} {t(passo.texto)}
              </li>
            );
          })}
        </ol>
        <p className="mt-4 text-sm text-muted-foreground">
          {t(
            "The system goes offline for a few moments and comes back on its own. You can leave this page open.",
          )}
        </p>
      </Layout>
    );
  }

  /** O OUTRO LADO DO MESMO SILÊNCIO — e este era pior que parecer travado. */
  // O que a rodada do banco contou de si mesma, em português de gente.
  const contaDoBanco = textoDaRodadaDoBanco(data.run?.rodada_do_banco);
  // O ponteiro para o `.update.log` vem junto do resumo, mas só quando a
  // rodada REGISTROU disputa — é aí que existe passada por passada para ler. …
  const detalheNoLog = data.run?.rodada_do_banco?.disputa === true;

  if (data.just_updated) {
    const pedida = semV(data.run?.to_version);
    return (
      <Layout
        semSmtp={semSmtp}
        titulo={`${t("The update to version")} ${pedida} ${t("finished")}`}
      >
        <p className="text-sm">
          {t(
            "The server hasn't confirmed to me yet which version it came back online on — the last version it confirmed is",
          )}{" "}
          <strong>{versao}</strong>.
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          {t(
            "As soon as it talks to me, in a few minutes, this screen updates itself. I won't offer to update again: the request has already been handled.",
          )}
        </p>
        {contaDoBanco ? (
          <p className="mt-3 text-sm text-muted-foreground">{t(contaDoBanco)}</p>
        ) : null}
        {/* O resumo é a ponta; quem quer ver passada por passada precisa saber
            ONDE. Esse endereço até aqui só existia no log do servidor — quem
            apertou o botão não tinha como chegar lá sem SSH. Só quando HÁ o que
            procurar lá (disputa registrada): ponteiro em rodada limpa é ruído, e
            quem para de ler o ruído para de ler o aviso. */}
        {detalheNoLog ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {t(
              "The detail of each run is in the .update.log file, in the project folder on the server.",
            )}
          </p>
        ) : null}
      </Layout>
    );
  }

  // As versões de uma falha vêm do RUN, nunca de `current_version`:
  const alvo = semV(data.run?.to_version);
  const anterior = semV(data.run?.from_version);
  // Falha já superada por um deploy posterior não é mais o estado do servidor:
  // mostrar o aviso dela (sem botão) travaria a próxima atualização pela tela.
  const falhaVigente = !data.run?.superseded;
  const podeForcar =
    data.force_update_supported === true &&
    data.identity?.status === "confirmed" &&
    data.identity.customized === false &&
    !data.manual_reconciliation_required;
  const podeVoltar =
    data.identity?.status === "confirmed" &&
    !data.manual_reconciliation_required &&
    ehVersaoPublicada(data.run?.from_version) &&
    !(data.run?.status === "failed_rolled_back" && data.run.volta_automatica);

  if (
    falhaVigente &&
    data.identity &&
    data.identity.status !== "legacy" &&
    ["failed", "failed_rolled_back"].includes(data.run?.status ?? "")
  ) {
    return (
      <Layout
        semSmtp={semSmtp}
        titulo={`${t("The update to version")} ${alvo} ${t("didn't work")}`}
      >
        <p className="text-sm">
          {t(
            "The last attempt failed. The installed state appears in the services confirmation above.",
          )}
        </p>
        {data.run?.status === "failed_rolled_back" && data.run.volta_automatica ? (
          <AvisoVoltaAutomatica anterior={anterior} alvo={alvo} finishedAt={data.run.finished_at} />
        ) : null}
        <DetalhesTecnicos texto={data.run?.log_tail} />
        {podeVoltar ? (
          <BotaoVoltar
            destino={anterior}
            mutate={() => voltar.mutate()}
            isPending={voltar.isPending}
            erro={erro}
          />
        ) : (
          <p className="mt-3 text-sm">
            {t("Check the execution and keep your own changes before swapping the images.")}
          </p>
        )}
        {podeForcar ? (
          <div className="mt-3">
            <BotaoForcar
              mutate={() => forcar.mutate()}
              isPending={forcar.isPending}
              erro={podeVoltar ? null : erro}
            />
            <Comando comando={comandoDeVolta(data.run?.from_version)} />
          </div>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">
            {t(
              "The server agent hasn't confirmed support for redoing the update from the screen yet.",
            )}
          </p>
        )}
      </Layout>
    );
  }

  if (falhaVigente && data.run?.status === "failed_rolled_back") {
    return (
      <Layout
        semSmtp={semSmtp}
        titulo={`${t("The update to version")} ${alvo} ${t("didn't work")}`}
      >
        {/* A VOLTA QUE NINGUÉM PEDIU (#2757).
            O agente do host devolve a versão sozinho quando o site não
            responde duas vezes seguidas logo depois da atualização — e até
            aqui isso só ficava no log da VPS: quem abria o painel via a versão
            mudar sem explicação, e quem não usa terminal nunca sabia o que
            houve. A frase é a mesma que o mantenedor pediu, com as quatro
            informações em linguagem de gente: para onde voltou, quando, e por
            quê (a versão que falhou vem junto porque situa o leitor).
            Só aparece quando NINGUÉM pediu o run — uma volta pedida pela tela
            continua dizendo "Voltei o sistema", que ali é verdade. */}
        {data.run.volta_automatica ? (
          <AvisoVoltaAutomatica anterior={anterior} alvo={alvo} finishedAt={data.run.finished_at} />
        ) : null}
        <p className={data.run.volta_automatica ? "mt-3 text-sm" : "text-sm"}>
          {t("I rolled the system back to version")} {anterior},{" "}
          {t(
            "which is the one now live, and your data is intact. The database had already been updated and stays that way — that's safe, version",
          )}{" "}
          {anterior}{" "}
          {t(
            "works with it. The backup made before the attempt is still stored on the server, but it cannot be restored over the database in use: it only restores into an empty database. If you also need to undo the database, ask whoever manages the server for help.",
          )}
        </p>
        {contaDoBanco ? (
          <p className="mt-3 text-sm text-muted-foreground">{t(contaDoBanco)}</p>
        ) : null}
        {detalheNoLog ? (
          <p className="mt-3 text-sm text-muted-foreground">
            {t(
              "The detail of each run is in the .update.log file, in the project folder on the server.",
            )}
          </p>
        ) : null}
        <DetalhesTecnicos texto={data.run.log_tail} />
        <Saida
          botao={false}
          mutate={() => atualizar.mutate()}
          isPending={atualizar.isPending}
          erro={erro}
          texto={`${t("To put the entire server back on version")} ${anterior} ${t("— including the code, which has already been replaced —, whoever has access can run:")}`}
          comando={comandoDeVolta(data.run.from_version)}
          // O MESMO alvo do comando logo abaixo, entregue como run (#2757) —
          // e só quando ele existe de verdade:
          voltar={
            !data.run.volta_automatica && ehVersaoPublicada(data.run.from_version)
              ? {
                  destino: anterior,
                  mutate: () => voltar.mutate(),
                  isPending: voltar.isPending,
                  erro,
                }
              : undefined
          }
          // O clique que executa o comando logo abaixo (#2756). Sem guarda de
          // versão publicada de propósito:
          forcar={
            podeForcar ? { mutate: () => forcar.mutate(), isPending: forcar.isPending } : undefined
          }
        />
      </Layout>
    );
  }

  if (falhaVigente && data.run?.status === "failed") {
    // Já houve aqui um texto próprio para "o host recusou antes de começar",
    // detectado por `last_step` nulo. Era sinal errado:
    return (
      <Layout
        semSmtp={semSmtp}
        titulo={`${t("The update to version")} ${alvo} ${t("didn't work")}`}
      >
        <p className="text-sm">
          {t("And I")} <strong>{t("couldn't")}</strong> {t("roll back on my own to version")}{" "}
          {anterior}: {t("the system may be running version")} {alvo}{" "}
          {t(
            "with a defect, or offline. Your data is intact, and the backup made before the attempt is still stored on the server.",
          )}
        </p>
        <DetalhesTecnicos texto={data.run.log_tail} />
        <Saida
          botao={false}
          mutate={() => atualizar.mutate()}
          isPending={atualizar.isPending}
          erro={erro}
          texto={`${t("To bring the system back online on version")} ${anterior}${t(", whoever has access to the server needs to run:")}`}
          comando={comandoDeVolta(data.run.from_version)}
          // Mesmo botão do estado anterior (#2757): o agente já devolveu os
          // SERVIÇOS em qualquer saída, mas esta versão não subiu — o clique …
          voltar={
            ehVersaoPublicada(data.run.from_version)
              ? {
                  destino: anterior,
                  mutate: () => voltar.mutate(),
                  isPending: voltar.isPending,
                  erro,
                }
              : undefined
          }
          // Mesmo atalho do estado anterior (#2756): o comando logo abaixo é o
          // alvo, e é o SERVIDOR que o deriva — a tela só manda `{ force: true }`.
          forcar={
            podeForcar ? { mutate: () => forcar.mutate(), isPending: forcar.isPending } : undefined
          }
        />
      </Layout>
    );
  }

  if (data.run?.status === "unknown") {
    return (
      <Layout semSmtp={semSmtp} titulo={t("I can't tell how it finished")}>
        <p className="text-sm">
          {t("I started the update to version")} {alvo}{" "}
          {t(
            "but lost contact with the server before it finished. Check whether the system is working normally — if it is, it probably worked.",
          )}
        </p>
        <DetalhesTecnicos texto={data.run.log_tail} />
        <Saida
          botao={Boolean(data.update_available)}
          mutate={() => atualizar.mutate()}
          isPending={atualizar.isPending}
          erro={erro}
          texto={t("To check from the server, whoever has access can run:")}
          comando={COMANDO_MANUAL}
        />
      </Layout>
    );
  }

  if (data.identity && !["legacy", "confirmed"].includes(data.identity.status)) {
    return (
      <Layout semSmtp={semSmtp}>
        <p>
          {t(
            "The services' execution hasn't been confirmed yet. Wait for the server's next check.",
          )}
        </p>
      </Layout>
    );
  }
  if (data.manual_reconciliation_required) {
    return (
      <Layout semSmtp={semSmtp}>
        <h2 className="font-semibold">{t("Custom installation")}</h2>
        <p className="mt-2 text-sm">
          {t("This installation keeps its own changes on top of the official base.")}
        </p>
        {data.update_available && (
          <p className="mt-2 text-sm">
            {t("New version")} · {semV(data.latest_version)}
          </p>
        )}
        <p className="mt-2 text-sm text-muted-foreground">
          {t(
            "Reconcile the changes before swapping the images. The published version doesn't automatically replace this installation.",
          )}
        </p>
      </Layout>
    );
  }
  if (!data.agent_online) {
    return (
      <Layout semSmtp={semSmtp} titulo={t("Automatic update unavailable")}>
        <p className="text-sm">
          {t(
            "I'm not able to reach the server where the system is installed, so I can't update it on my own. Whoever has access to the server can go to the folder where the system was installed and run this command — if it's the first time, run it twice: the first downloads the new program and the second turns on the button on this screen.",
          )}
        </p>
        <Comando comando={COMANDO_MANUAL} />
      </Layout>
    );
  }

  // O host disse, com todas as letras, que não conseguiu comparar. Recusar a
  // agir é defensável;
  if (data.compare_failed) {
    return (
      <Layout semSmtp={semSmtp} titulo={t("I couldn't check whether there's a new version")}>
        <p className="text-sm">
          {t("The server couldn't compare your version (")}
          <strong>{versao}</strong>
          {t(
            ") with the latest published one — this is usually unstable internet or a lack of disk space at check time.",
          )}{" "}
          <strong>{t("It doesn't mean it's outdated, nor that it's up to date")}</strong>:{" "}
          {t("it means I don't know.")}
        </p>
        <p className="mt-3 text-sm">
          {t(
            "I'll try again on my own every few minutes. If it keeps happening, whoever has access to the server can check right away with:",
          )}
        </p>
        <Comando comando={COMANDO_MANUAL} />
      </Layout>
    );
  }

  // O RETRATO É VELHO DEMAIS PARA FALAR PELA INSTALAÇÃO (#3488).
  if (data.agent_stale && !data.update_available) {
    return (
      <Layout semSmtp={semSmtp} titulo={t("I don't know if there's a new version")}>
        <p className="text-sm">
          {t("The server hasn't talked to me since")}{" "}
          <strong>{horaCurta(data.agent_last_seen_at)}</strong>
          {t(
            ". It's the one that checks whether a new version is out — so I can't say this is the latest.",
          )}
        </p>
        <p className="mt-3 text-sm text-muted-foreground">
          <strong>{t("It doesn't mean it's outdated, nor that it's up to date")}</strong>:{" "}
          {t("it means I don't know.")}
        </p>
        <p className="mt-3 text-sm">
          {t(
            "As soon as it talks to me again, this screen updates on its own. If it takes a while, check the server's internet connection or ask whoever looks after it for help.",
          )}
        </p>
      </Layout>
    );
  }

  if (!data.update_available && !data.off_release) {
    return (
      <Layout semSmtp={semSmtp} titulo={`${t("You're on version")} ${versao}`}>
        <p className="text-sm text-muted-foreground">
          {t("It's the latest. There's nothing to do.")}
        </p>
      </Layout>
    );
  }

  // Sem nenhuma versão nova para oferecer numa instalação que não está numa
  // versão publicada, há duas explicações bem diferentes — e afirmar a …
  if (!nova) {
    if (!data.has_known_release) {
      return (
        <Layout semSmtp={semSmtp} titulo={t("There's no published version yet")}>
          <p className="text-sm">
            {t(
              "This project doesn't have any published version yet to compare with your installation — normal for a new fork or one recently created from source code.",
            )}{" "}
            <strong>{t("There's nothing to update right now")}</strong>, {t("and that's not a problem.")}
          </p>
          <p className="mt-3 text-sm">
            {t(
              "When the first published version comes out, it will appear here on its own. Whoever has access to the server can check at any time with the command below — it doesn't change anything without warning:",
            )}
          </p>
          <Comando comando={COMANDO_MANUAL} />
        </Layout>
      );
    }
    return (
      <Layout semSmtp={semSmtp} titulo={t("You're ahead of the published version")}>
        <p className="text-sm">
          {t("Your system runs a newer version than the latest published one, so")}{" "}
          <strong>{t("there's nothing to update")}</strong>.{" "}
          {t(
            "That's expected when the installation tracks development, and nothing here is wrong because of it — your version's mark is",
          )}{" "}
          <strong>{versao}</strong>.
        </p>
        <p className="mt-3 text-sm">
          {t(
            "When a published version newer than yours comes out, it will appear here on its own. Whoever has access to the server can check at any time with the command below — it doesn't change anything without warning:",
          )}
        </p>
        <Comando comando={COMANDO_MANUAL} />
      </Layout>
    );
  }

  return (
    <Layout semSmtp={semSmtp} titulo={`${t("Version")} ${nova} ${t("available")}`}>
      {data.off_release && (
        <p className="mb-4 rounded-md border border-warning bg-warning-bg p-3 text-sm text-warning-fg">
          {t(
            "Your installation is on a development version. Updating will take it to the published version",
          )}{" "}
          {nova}.
        </p>
      )}

      {/* Os avisos de TODAS as versões da faixa, reunidos e sempre à vista.
          Nenhum deles entra em `<details>`: esconder o que exige ação manual é
          exatamente o defeito que esta tela passou a consertar. Cada um diz de
          que versão veio — num salto de várias, "reconecte o número" sem dizer
          de qual release não informa o operador, assusta. */}
      {data.notes?.requires_attention.length ? (
        <div className="mb-4 rounded-md border border-warning bg-warning-bg p-3 text-sm text-warning-fg">
          <p className="mb-1 font-medium">⚠️ {t("Requires attention")}</p>
          {data.notes.requires_attention.map((aviso) => (
            <div key={aviso.version} className="mt-2">
              <p className="font-medium">
                {t("From version")} {aviso.version}:
              </p>
              <p className="whitespace-pre-line">{markdownParaTextoSimples(aviso.texto)}</p>
            </div>
          ))}
        </div>
      ) : null}

      {data.notes?.complete === false && data.notes.sections.length > 0 && (
        <p className="mb-4 text-sm text-muted-foreground">
          {t("This history starts at version")} {data.notes.sections.at(-1)?.version}{" "}
          {t("and may not reach the one you have installed")} ({versao}) —{" "}
          {t(
            "the last part may be cut off. The full text is in the project's CHANGELOG.md file.",
          )}
        </p>
      )}

      {/* O botão fica ANTES do changelog, não depois: com várias versões
          acumuladas ele descia para o fim de uma lista longa, e quem só
          queria clicar "Atualizar agora" precisava rolar por tudo. Os avisos
          que pesam na decisão (`off_release`, `requires_attention` e o de
          histórico incompleto) continuam antes DELE — só o "O que muda", que é
          consulta, não decisão, desceu para depois. O de histórico incompleto
          entra na lista porque, com `complete === false`, o "Requer atenção"
          só junta as versões presentes no texto: pode estar faltando aviso, e
          esse parágrafo é a única pista disso. */}
      <div className="mb-6">
        <BotaoAtualizar
          mutate={() => atualizar.mutate()}
          isPending={atualizar.isPending}
          erro={erro}
        />
      </div>

      {data.notes?.sections.length ? (
        <div className="mb-6">
          <p className="mb-2 text-sm font-medium">{t("What changes")}</p>
          {data.notes.sections.map((secao, i) => (
            <div key={secao.version} className="mb-3">
              {/* A versão-alvo fica aberta; as do meio ficam recolhidas, para a
                  lista não virar um muro de texto num salto de várias versões.
                  Só o CORPO é recolhido — o aviso delas já está lá em cima. */}
              {i === 0 ? (
                <pre className="font-sans text-sm whitespace-pre-wrap text-muted-foreground">
                  {markdownParaTextoSimples(secao.body)}
                </pre>
              ) : (
                <details>
                  <summary className="cursor-pointer text-sm font-medium">
                    {t("Version")} {secao.version}
                  </summary>
                  <pre className="mt-2 font-sans text-sm whitespace-pre-wrap text-muted-foreground">
                    {markdownParaTextoSimples(secao.body)}
                  </pre>
                </details>
              )}
            </div>
          ))}
        </div>
      ) : null}
    </Layout>
  );
}

/** A ESPERA, com nome e com relógio. */
function AguardandoOServidor({
  dispatchedAt,
  destino,
  semSmtp,
}: {
  dispatchedAt: string | undefined;
  destino: string;
  semSmtp?: boolean;
}) {
  const t = useT();
  // Um segundo, e não os 5s do poll: o poll traz dado do servidor, este tique
  // só faz o relógio andar. Sem ele o número saltaria de 5 em 5 segundos.
  const [agora, setAgora] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setAgora(Date.now()), 1_000);
    return () => clearInterval(id);
  }, []);

  const inicio = dispatchedAt ? Date.parse(dispatchedAt) : NaN;
  const segundos = Number.isNaN(inicio) ? null : Math.max(0, Math.floor((agora - inicio) / 1000));

  return (
    <Layout semSmtp={semSmtp} titulo={t("Request sent — waiting for the server to pick it up")}>
      <p className="text-sm">
        {t("I noted the request to update to version")} <strong>{destino}</strong>.{" "}
        {t(
          "The server checks for pending work every few minutes, so the update can take up to about five minutes to start.",
        )}
      </p>
      <p className="mt-3 text-sm">
        <strong>{t("It's normal for this screen to stay still during that time")}</strong>
        {t(" — it moves on its own as soon as the server starts.")}
      </p>
      {segundos !== null && (
        <p
          className="mt-3 text-sm text-muted-foreground tabular-nums"
          data-testid="espera-decorrida"
        >
          {t("Waiting for")} {formataEspera(segundos)}.
        </p>
      )}
      <p className="mt-3 text-sm text-muted-foreground">
        {t("You can close this page: the request is already recorded and won't be lost.")}
      </p>
    </Layout>
  );
}

/** "43 segundos" / "2 min 05 s" — sem biblioteca, e sem virar "0:5". */
function formataEspera(segundos: number): string {
  if (segundos < 60) return `${segundos} s`;
  const min = Math.floor(segundos / 60);
  return `${min} min ${String(segundos % 60).padStart(2, "0")} s`;
}

function BotaoAtualizar({
  mutate,
  isPending,
  erro,
}: {
  mutate: () => void;
  isPending: boolean;
  erro: string | null;
}) {
  const t = useT();
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={mutate} disabled={isPending}>
          {isPending ? t("Starting…") : t("Update now")}
        </Button>
        <span className="text-sm text-muted-foreground">
          {t(
            "The system goes offline for about 2 minutes and comes back on its own. I'll back up your data first.",
          )}
        </span>
      </div>
      {erro && <p className="mt-3 text-sm text-error-fg">{erro}</p>}
    </>
  );
}

/** A saída de um estado ruim — e ela nunca é só o botão. */
function Saida({
  botao,
  mutate,
  isPending,
  erro,
  texto,
  comando,
  voltar,
  forcar,
}: {
  botao: boolean;
  mutate: () => void;
  isPending: boolean;
  erro: string | null;
  texto: string;
  comando: string;
  /** O um-clique de voltar (#2757): só nos estados de falha, e só com alvo. */
  voltar?: {
    destino: string;
    mutate: () => void;
    isPending: boolean;
    erro: string | null;
  };
  /** O clique de força deste estado (#2756), ao lado do comando que ele executa. */
  forcar?: { mutate: () => void; isPending: boolean } | null;
}) {
  // O erro aparece UMA vez, e por quem estiver na tela: `BotaoAtualizar` e
  // `BotaoVoltar` já o renderizam dentro de si.
  const erroDoForca = botao || voltar ? null : erro;
  return (
    <div className="mt-6 border-t pt-4">
      {botao && (
        <div className="mb-4">
          <BotaoAtualizar mutate={mutate} isPending={isPending} erro={erro} />
        </div>
      )}
      {voltar && (
        <div className="mb-4">
          <BotaoVoltar {...voltar} />
        </div>
      )}
      <p className="text-sm text-muted-foreground">{texto}</p>
      {forcar && (
        <div className="mt-3">
          <BotaoForcar mutate={forcar.mutate} isPending={forcar.isPending} erro={erroDoForca} />
        </div>
      )}
      <Comando comando={comando} />
    </div>
  );
}

/** O atalho do comando que está logo abaixo (#2756). */
function BotaoForcar({
  mutate,
  isPending,
  erro,
}: {
  mutate: () => void;
  isPending: boolean;
  erro: string | null;
}) {
  const t = useT();
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={mutate} disabled={isPending}>
          {isPending ? t("Forcing…") : t("Force update")}
        </Button>
        <span className="text-sm text-muted-foreground">
          {t(
            "I'll run the command below for you, without you having to open the terminal. I'll make a backup of your data first.",
          )}
        </span>
      </div>
      {erro && <p className="mt-3 text-sm text-error-fg">{erro}</p>}
    </>
  );
}

/**
 * O log do update.sh, recolhido. Sem isto o dono de uma instalação que falhou
 * precisa de `psql`/SSH para saber o que houve — o terminal que esta tela …
 */
function DetalhesTecnicos({ texto }: { texto: string | undefined }) {
  const t = useT();
  if (!texto?.trim()) return null;
  return (
    <details className="mt-4 rounded-md border">
      <summary className="cursor-pointer px-3 py-2 text-sm text-muted-foreground">
        {t("Technical details (useful if you're going to ask for help)")}
      </summary>
      <pre className="max-h-72 overflow-auto px-3 pb-3 font-mono text-xs whitespace-pre-wrap text-muted-foreground">
        {texto}
      </pre>
    </details>
  );
}

/** O AVISO DE "SEM SMTP", no topo do painel e FORA do cartão de conteúdo. */
function AvisoDeSmtp() {
  const t = useT();
  return (
    <div
      data-testid="aviso-sem-smtp"
      className="rounded-md border border-warning bg-warning-bg p-3 text-sm text-warning-fg"
    >
      <p className="font-medium">⚠️ {t("No SMTP configured")}</p>
      <p className="mt-1">
        {t(
          'This installation\'s login service doesn\'t send email: "forgot password" and sign-up confirmation don\'t arrive. Set up the email server in /admin/email and, on the server, run bash hostgator-setup-kit/update.sh — that\'s what brings SMTP to the login service.',
        )}
      </p>
    </div>
  );
}

/**
 * `semSmtp` atravessa TODOS os estados desta tela — inclusive a espera e o
 * reinício. O aviso é da instalação, não do estado da atualização:
 */
function Layout({
  titulo,
  children,
  semSmtp,
}: {
  titulo?: string;
  children: React.ReactNode;
  semSmtp?: boolean;
}) {
  const t = useT();
  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">
          {titulo ?? t("System update")}
        </h1>
      </header>
      <InstalledVersion />
      {semSmtp ? <AvisoDeSmtp /> : null}
      <Card className="p-6">{children}</Card>
    </div>
  );
}

function Reiniciando({ semSmtp }: { semSmtp?: boolean }) {
  const t = useT();
  return (
    <Layout semSmtp={semSmtp} titulo={t("Restarting…")}>
      <p className="text-sm text-muted-foreground">
        {t("The system is coming back online. This page updates itself in a few moments.")}
      </p>
    </Layout>
  );
}

function AvisoVoltaAutomatica({
  anterior,
  alvo,
  finishedAt,
}: {
  anterior: string;
  alvo: string;
  finishedAt?: string | null;
}) {
  const t = useT();
  return (
    <p className="text-sm" data-testid="volta-automatica">
      {t("The system went back on its own to version")} <strong>{anterior}</strong>
      {finishedAt ? (
        <>
          {" "}
          {t("at")} <strong>{horaCurta(finishedAt)}</strong>
        </>
      ) : null}
      {t(", because the site didn't respond right after updating to version")}{" "}
      <strong>{alvo}</strong>.
    </p>
  );
}

function Comando({ comando }: { comando: string }) {
  const t = useT();
  const [copiado, setCopiado] = useState(false);
  return (
    <div className="mt-3 flex items-center gap-2">
      <code className="flex-1 overflow-x-auto rounded-md bg-muted px-3 py-2 text-xs">
        {comando}
      </code>
      <Button
        variant="outline"
        size="sm"
        onClick={async () => {
          await copyToClipboard(comando);
          setCopiado(true);
          setTimeout(() => setCopiado(false), 2000);
        }}
      >
        {copiado ? t("Copied") : t("Copy")}
      </Button>
    </div>
  );
}

/** Present in every branch: installed identity and update requests are separate. */
function InstalledVersion() {
  const t = useT();
  const { data } = useSystemVersion();
  if (!data) return null;
  const identity = data.identity;
  return (
    <section className="rounded-md border p-3 text-sm" aria-label={t("Installed version")}>
      <p className="font-medium">
        {t("Installed version")}: {semV(data.current_version) || t("Not confirmed yet")}
        {identity?.customized === true ? ` · ${t("Custom")}` : ""}
      </p>
      {identity && identity.status !== "confirmed" && (
        <p className="mt-1 text-muted-foreground">
          {t(
            identity.status === "divergent"
              ? "The services are running different revisions"
              : identity.status === "stale"
                ? "The server's confirmation expired"
                : "Execution not confirmed",
          )}
        </p>
      )}
      {data.is_owner && data.runtime_services && identity?.status !== "confirmed" && (
        <ul className="mt-2 space-y-1">
          {data.runtime_services.map((service) => (
            <li key={service.role} className="break-all">
              <code>{service.role}</code>: {service.base_version || "?"} ·{" "}
              {service.revision?.slice(0, 12) || "?"} ·{" "}
              {t(
                service.running && service.healthy && service.source_verified
                  ? "Confirmed"
                  : "Not confirmed",
              )}
            </li>
          ))}
        </ul>
      )}
      {data.is_owner && data.official_latest_version && (
        <p className="mt-1">
          {t("Latest official release")}: {semV(data.official_latest_version)}
        </p>
      )}
      {data.is_owner && identity?.revision && (
        <p className="mt-1 break-all">
          {t("Review")}: <code>{identity.revision}</code>
        </p>
      )}
      {data.is_owner && identity?.confirmed_at && (
        <p className="mt-1">
          {t("Last confirmation")}: {new Date(identity.confirmed_at).toLocaleString()}
        </p>
      )}
    </section>
  );
}
