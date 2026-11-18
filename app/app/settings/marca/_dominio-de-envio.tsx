"use client";

/** Card da conta conectada: estado oficial da Resend e observação DNS separados.
 * O servidor resolve o From da organização ativa; a tela não escolhe domínio.
 */
import { useState, useTransition } from "react";

import {
  conferirDominioDeEnvio,
  type ResultadoDaConferenciaDoDominio,
} from "@/app/actions/settings/conferirDominioDeEnvio";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type {
  DiagnosticoDoDominioDeEnvio,
  EstadoDoRegistro,
  TipoDeRegistro,
} from "@/lib/email/dominio-de-envio";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/** As recusas usam códigos próprios; mensagem bruta do provedor não vira texto da tela. */
/** O que o `t()` recebe quando o código não está no mapa — nunca uma chave vazia. */
const ERRO_DESCONHECIDO = "We couldn't check right now. Try again in a moment.";

/**
 * O marcador do carimbo de hora. Fica em constante de MÓDULO porque a frase é um
 * literal do dicionário com um buraco: montar a chave por interpolação
 * (`t(`Conferido em ${x}`)`) sairia em português para quem escolheu espanhol.
 */
const MARCA_DE_QUANDO = "{quando}";

const ERRO_EM_PORTUGUES: Record<string, string> = {
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You don't have any active organization. Accept an invite or contact the admin.",
  forbidden_role: "Only an organization administrator can check the domain.",
  mfa_required: "Confirm the second factor in this session and try again.",
  dominio_invalido: "The domain reported by the account couldn't be checked.",
  conta_nao_conectada: "Connect the company's Resend account to check the sending domain.",
  conta_indisponivel:
    "We couldn't read the company's email account. Check the connection in Settings › Brand and try again.",
  chave_recusada: "Resend didn't accept this key. Check that you copied its API key.",
  permissao_insuficiente:
    "This key doesn't allow querying domains. Create a Full Access key in Resend and try again.",
  consulta_indisponivel: "I couldn't query Resend right now. Try again in a moment.",
  dominio_nao_verificado:
    "The account's domain wasn't found in Resend. Check the company's connection.",
  sem_endereco: "Use an email address like contact@yourcompany.com",
  envio_desabilitado:
    "Sending is disabled for this domain in Resend. Enable it in the Resend dashboard and try again.",
};

const ROTULO_DO_TIPO: Record<TipoDeRegistro, string> = {
  spf: "SPF: who can deliver",
  dkim: "DKIM: message signature",
  mx: "Return MX: bounces",
  dmarc: "DMARC: what to do on failure",
};

const ROTULO_DO_ESTADO: Record<EstadoDoRegistro, string> = {
  ok: "Matches Resend",
  atencao: "Warning",
  ausente: "Missing",
  conflitante: "Different from expected",
  indisponivel: "Lookup unavailable",
};

/** A cor do selo por estado — `ausente` e `conflitante` são a mesma parede. */
const CLASSE_DO_ESTADO: Record<EstadoDoRegistro, string> = {
  ok: "border-emerald-600/40 text-emerald-700 dark:text-emerald-400",
  atencao: "border-amber-600/40 text-amber-700 dark:text-amber-400",
  ausente: "border-destructive/40 text-destructive",
  conflitante: "border-destructive/40 text-destructive",
  indisponivel: "border-amber-600/40 text-amber-700 dark:text-amber-400",
};

export function DominioDeEnvio({
  dominioInicial,
  idioma,
  contaIndisponivel = false,
}: {
  /** Derivado do From da conta; Reply-To pode pertencer a outro domínio. */
  readonly dominioInicial: string | null;
  readonly idioma: Idioma;
  readonly contaIndisponivel?: boolean;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  // Só as mensagens próprias conhecidas são traduzidas; DNS e dados livres ficam literais.
  const mensagensDoDiagnostico: Readonly<Record<string, string>> = {
    "Não foi possível consultar este registro. Tente de novo antes de alterar o DNS.": t(
      "We couldn't look up this record. Try again before changing DNS.",
    ),
    "Nenhum registro encontrado neste nome.": t("No record found at this name."),
    "O valor publicado difere do informado pela Resend. Confira no painel antes de alterar.": t(
      "The published value differs from what Resend reports. Check the dashboard before changing it.",
    ),
    "Nenhum DMARC encontrado neste nome. Confira também a política do domínio principal.": t(
      "No DMARC found at this name. Also check the main domain's policy.",
    ),
    "Há mais de um registro DMARC neste nome.": t("There's more than one DMARC record at this name."),
    "O registro DMARC não tem p=none, p=quarantine ou p=reject válido.": t(
      "The DMARC record doesn't have a valid p=none, p=quarantine or p=reject.",
    ),
    "O DMARC consultado declara pct abaixo de 100. Confira o valor publicado.": t(
      "The queried DMARC declares pct below 100. Check the published value.",
    ),
    "O DMARC publicado usa p=none: monitora, sem pedir rejeição das mensagens.": t(
      "The published DMARC uses p=none: it monitors, without asking for messages to be rejected.",
    ),
    "O DMARC consultado não informa rua= para relatórios.": t(
      "The queried DMARC doesn't provide rua= for reports.",
    ),
    "O DMARC consultado declara alinhamento estrito (adkim=s ou aspf=s).": t(
      "The queried DMARC declares strict alignment (adkim=s or aspf=s).",
    ),
    "A Resend não informou registros de envio para este domínio. Confira o painel da conta.": t(
      "Resend didn't report sending records for this domain. Check the account dashboard.",
    ),
  };
  const [diagnostico, setDiagnostico] = useState<DiagnosticoDoDominioDeEnvio | null>(null);
  // Guarda só o código; a frase da interface vem do mesmo dicionário.
  const [erro, setErro] = useState<string | null>(null);
  const [pendente, iniciar] = useTransition();

  function conferir(evento: React.FormEvent) {
    evento.preventDefault();
    iniciar(async () => {
      const resultado: ResultadoDaConferenciaDoDominio = await conferirDominioDeEnvio();
      if (!resultado.ok) {
        setDiagnostico(null);
        setErro(resultado.error);
        return;
      }
      setErro(null);
      setDiagnostico(resultado.diagnostico);
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("Sending domain")}</CardTitle>
        <CardDescription>
          {t(
            "The expected records come from the connected Resend account. The check compares DNS and doesn't guarantee inbox delivery.",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <form className="flex flex-wrap items-end gap-2" onSubmit={conferir}>
          <p className="min-w-64 flex-1 font-mono text-sm">
            {dominioInicial ??
              (contaIndisponivel
                ? t(
                    "We couldn't read the company's email account. Check the connection in Settings › Brand and try again.",
                  )
                : t("Connect the company's Resend account to check the sending domain."))}
          </p>
          <Button type="submit" disabled={pendente || (!dominioInicial && !contaIndisponivel)}>
            {pendente ? t("Checking…") : t("Check")}
          </Button>
        </form>

        {erro ? (
          <p className="text-sm text-destructive" role="alert">
            {t(ERRO_EM_PORTUGUES[erro] ?? ERRO_DESCONHECIDO)}
          </p>
        ) : null}

        {diagnostico ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant="outline"
                className={
                  diagnostico.estadoNaResend === "verified" && diagnostico.envioHabilitado
                    ? CLASSE_DO_ESTADO.ok
                    : CLASSE_DO_ESTADO.conflitante
                }
              >
                {diagnostico.estadoNaResend === "verified" && diagnostico.envioHabilitado
                  ? t("Domain verified in Resend")
                  : t("Verification needs attention in Resend")}
              </Badge>
              <span className="font-mono text-xs text-muted-foreground">{diagnostico.dominio}</span>
              <span className="text-xs text-muted-foreground">
                {t("Checked {quando}").replace(
                  MARCA_DE_QUANDO,
                  new Date(diagnostico.conferidoEm).toLocaleString(idioma),
                )}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr>
                    <th className="py-1 pr-3 font-medium">{t("Record")}</th>
                    <th className="py-1 pr-3 font-medium">{t("Name")}</th>
                    <th className="py-1 pr-3 font-medium">{t("Status")}</th>
                    <th className="py-1 font-medium">{t("Found")}</th>
                  </tr>
                </thead>
                <tbody>
                  {diagnostico.registros.map((registro) => (
                    <tr
                      key={`${registro.tipo}:${registro.tipoDns}:${registro.nome}`}
                      className="border-t align-top"
                    >
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {t(ROTULO_DO_TIPO[registro.tipo])}
                      </td>
                      <td className="py-2 pr-3 font-mono text-xs break-all">
                        {registro.tipoDns}: {registro.nome}
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <Badge variant="outline" className={CLASSE_DO_ESTADO[registro.estado]}>
                          {t(ROTULO_DO_ESTADO[registro.estado])}
                        </Badge>
                      </td>
                      <td className="py-2 font-mono text-xs break-all">
                        <p>{registro.encontrado ?? t("Missing")}</p>
                        <p className="text-muted-foreground">
                          {t("Expected")}:{" "}
                          {registro.tipo === "dmarc"
                            ? t("DMARC policy set by whoever manages the domain")
                            : registro.esperado}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {diagnostico.bloqueios.length > 0 ? (
              <section className="flex flex-col gap-1">
                <h3 className="text-sm font-medium">{t("DNS issues")}</h3>
                <ul className="list-disc pl-5 text-sm text-muted-foreground">
                  {diagnostico.bloqueios.map((pendencia, index) => (
                    <li key={`${pendencia.nome}:${index}`}>
                      <span className="font-mono">{pendencia.nome}</span>:{" "}
                      {mensagensDoDiagnostico[pendencia.mensagem] ?? pendencia.mensagem}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {diagnostico.avisos.length > 0 ? (
              <section className="flex flex-col gap-1">
                <h3 className="text-sm font-medium">{t("Warnings")}</h3>
                <ul className="list-disc pl-5 text-sm text-muted-foreground">
                  {diagnostico.avisos.map((frase) => (
                    <li key={frase}>{mensagensDoDiagnostico[frase] ?? frase}</li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
