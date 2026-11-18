"use client";

/**
 * O formulário da marca por organização.
 *
 * ── Por que a prévia remonta a PILHA INTEIRA, e não só a cor digitada ────────
 *
 * A tela da instalação (`/admin/marca`) resolve só a camada dela, porque lá não
 * há nada acima nem abaixo que dispute. Aqui há: a organização fica no topo, a
 * instalação no meio e o arquivo de instalação embaixo, com precedência POR
 * CAMPO — quem define só a cor mantém o nome do revendedor. Uma prévia que
 * ignorasse as camadas de baixo acertaria o caso comum e erraria exatamente o
 * caso de borda, que é o que esta tela existe para mostrar.
 *
 * A mesma ordem de camadas é a que `app/app/layout.tsx` usa no render, por
 * `lib/branding/organizacao.ts`. Ela é montada aqui a partir do MESMO array
 * (`abaixo`), usado duas vezes: uma para saber o que aparece sem a organização
 * (o placeholder) e outra com a camada dela no topo. Dois arrays divergiriam.
 */

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { updateMarcaDaOrganizacao } from "@/app/actions/settings/updateMarcaDaOrganizacao";
import {
  conectarContaResendDaOrganizacao,
  desconectarContaResendDaOrganizacao,
} from "@/app/actions/settings/conectarContaResendDaOrganizacao";
import { CampoDeLogo } from "@/components/branding/CampoDeLogo";
import { TiraDeTons, type ItemDaLegenda } from "@/components/branding/TiraDeTons";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cssDaMarca, ESCOPO_DA_ORGANIZACAO } from "@/lib/branding/css";
import {
  avisosDaMarca,
  type Aviso,
  type DistanciaAteSuaCor,
  type Tom,
} from "@/lib/branding/linguagem";
import { ehHexValido, K, normalizarHex } from "@/lib/branding/rampa";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import {
  camadaDaInstalacao,
  camadaDaOrganizacao,
  camadaDoAmbiente,
  resolverMarca,
  type LinhaDaInstalacao,
} from "@/lib/branding/resolve";
import { marcaDaOrganizacaoSchema } from "@/lib/schemas/settings";
import { dicaDoRelatorio, type VocabularioDaEmpresa } from "@/lib/legal/dica-do-relatorio-de-dados";
import { useT } from "@/hooks/i18n/useT";

interface Props {
  /**
   * O que está gravado em `settings.branding` desta organização.
   *
   * `logo_path` entra aqui porque a PRÉVIA precisa saber se o logo é desta
   * camada ou herdado — e as duas frases que a tela escreve são diferentes. Ele
   * NÃO entra no `Salvar`: o arquivo tem rota própria e escritor próprio no
   * banco (`fn_definir_logo_da_organizacao`), justamente porque a função da
   * marca substitui o objeto `branding` inteiro.
   */
  readonly gravada: {
    readonly app_name: string | null;
    readonly accent_hex: string | null;
    /** A cor do TEMA ESCURO (#2482) — o par; `null` = só a cor acima pinta. */
    readonly accent_dark_hex: string | null;
    readonly logo_path: string | null;
    readonly logo_dark_path: string | null;
    /**
     * O remetente do e-mail de AUTOMAÇÃO (#3287, fatia 1) — nome de exibição e
     * "responder para". `null` = a organização não configurou, e o e-mail sai
     * com o remetente da plataforma.
     */
    readonly email_from_name: string | null;
    readonly email_reply_to: string | null;
  };
  /**
   * A conta Resend conectada (#3287, fatia da conta própria) — só o que a tela
   * PODE ver: o endereço de remetente e os 4 últimos da chave. A chave em claro
   * e o ciphertext não saem do servidor (critério D).
   */
  readonly contaResend: {
    readonly from_email: string | null;
    readonly last4: string | null;
    readonly indisponivel?: boolean;
  };
  /** A linha da marca da INSTALAÇÃO — a camada logo abaixo desta. */
  readonly instalacao: LinhaDaInstalacao;
  /** O arquivo de instalação do servidor — o fundo da pilha. */
  readonly ambiente: {
    readonly APP_NAME?: string;
    readonly APP_LOGO_URL?: string;
    readonly APP_ACCENT_HEX?: string;
  };
  /**
   * O vocabulário da EMPRESA no país da organização (#2503): o rótulo do nome
   * legal e o nome da lei, resolvidos do perfil (`lib/legal/perfil-do-pais`).
   *
   * Vem de fora porque é propriedade do PAÍS, não do componente — a mesma
   * régua do #1946. Sem ele, a dica do relatório mandava a organização
   * portuguesa conferir um campo com outro nome.
   */
  readonly vocabulario: VocabularioDaEmpresa;
}

/** Mensagem por código de recusa da server action. */
const ERRO_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Some field is not in the expected format.",
  unauthenticated: "Your session expired. Sign in again to save.",
  forbidden_tenant: "Couldn't identify your company. Reload the page.",
  forbidden_role: "Only someone who administers this company can change the brand.",
  // A sessão está com um fator cadastrado mas não confirmado AGORA. Sem esta
  // linha o toast mostraria o código cru — a action passou a cobrar o segundo
  // fator, e o gate de MFA das telas não alcança Server Action.
  mfa_required: "Confirm the code from your two-step verification app and try again.",
  // NUNCA "salvo com uma ressalva": este código existe justamente porque a
  // gravação não casou nenhuma linha, e a tela dizer "salvo" quando nada foi
  // gravado é a forma exata do defeito que a função SQL veio fechar.
  nao_gravou: "The change didn't reach the database — nothing was changed. Try again.",
};

/**
 * Mensagem por código de recusa ao CONECTAR a conta Resend (#3287).
 *
 * `dominio_nao_verificado` ganha frase PRÓPRIA com o domínio — é o critério
 * (E): a pessoa lê "verifique este domínio na Resend", não um erro cru da API
 * em inglês no meio de uma automação.
 */
const ERRO_DA_CONTA_EM_PORTUGUES: Record<string, string> = {
  validation_failed: "Check the key and the email address.",
  unauthenticated: "Your session expired. Sign in again to connect.",
  forbidden_tenant: "Couldn't identify your company. Reload the page.",
  forbidden_role: "Only whoever manages this company can connect an email account.",
  mfa_required: "Confirm the code from your two-step verification app and try again.",
  chave_recusada: "Resend didn't accept this key. Check that you copied its API key.",
  permissao_insuficiente: "This key doesn't allow querying domains. Create a Full Access key in Resend and try again.",
  consulta_indisponivel: "I couldn't query Resend right now. Try again in a moment.",
  envio_desabilitado: "Sending is disabled for this domain in Resend. Enable it in the Resend dashboard and try again.",
  sem_endereco: "Use an email address like contact@yourcompany.com",
  cifra_indisponivel: "I couldn't store this key securely. Talk to whoever installed the system.",
  nao_gravou: "The account didn't reach the database — nothing was connected. Try again.",
  db_error: "I couldn't connect the account right now. Try again.",
};

const CLASSE_DO_TOM: Record<Tom, string> = {
  informativo: "text-text-muted",
  atencao: "text-warning-fg",
  problema: "text-error-fg",
};

/** Cinza médio para o seletor visual quando o campo ainda não tem cor válida. */
const COR_NEUTRA_DO_SELETOR = "#808080";

/**
 * De onde veio o campo, na língua de quem administra UMA empresa.
 *
 * Três estados e não dois: para este leitor, "quem instalou o sistema escolheu"
 * e "ninguém escolheu, é o padrão" levam a ações diferentes — no primeiro caso
 * ele pede ao fornecedor, no segundo ele mesmo resolve aqui. A distinção interna
 * entre a tabela da instalação e o arquivo do servidor, essa sim, não muda nada
 * para ele e some.
 */
function origemEmPortugues(
  origem: string,
  t: (texto: string) => string = (texto) => texto,
): string {
  if (origem === "organizacao") return t("you set this here");
  if (origem === "padrao") return t("is the system default");
  return t("came from whoever installed the system");
}

function LinhaDeOrigem({ campo, valor }: { campo: string; valor: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-border py-2 last:border-b-0">
      <span className="text-sm text-text">{campo}</span>
      <span className="text-sm text-text-muted">{valor}</span>
    </div>
  );
}

export function FormularioDaMarcaDaOrganizacao({ gravada, contaResend, instalacao, ambiente, vocabulario }: Props) {
  const t = useT();
  const router = useRouter();
  const [nome, setNome] = useState(gravada.app_name ?? "");
  const [hex, setHex] = useState(gravada.accent_hex ?? "");
  const [hexEscuro, setHexEscuro] = useState(gravada.accent_dark_hex ?? "");
  // O remetente do e-mail de AUTOMAÇÃO (#3287, fatia 1). Fora da pilha de marca
  // de propósito: ele não pinta tela nenhuma, então não entra no `resolverMarca`
  // nem na prévia — só no `Salvar`.
  const [remetenteNome, setRemetenteNome] = useState(gravada.email_from_name ?? "");
  const [responderPara, setResponderPara] = useState(gravada.email_reply_to ?? "");
  // A conta Resend da organização (#3287, fatia da conta própria). Estado
  // SEPARADO do `Salvar` da marca: conectar chama a action própria (que vai à
  // API da Resend conferir o domínio e cifra a chave), então não pode esperar o
  // submit do formulário de cor/nome.
  const [contaConectada, setContaConectada] = useState(contaResend.from_email);
  const [chaveResend, setChaveResend] = useState("");
  const [emailRemetenteResend, setEmailRemetenteResend] = useState(contaResend.from_email ?? "");
  const [erroConta, setErroConta] = useState<string | null>(null);
  const [salvandoConta, setSalvandoConta] = useState(false);
  const [erroTecnico, setErroTecnico] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const nomeLimpo = nome.trim();
  const hexLimpo = hex.trim();
  const hexValido = hexLimpo.length === 0 || ehHexValido(hexLimpo);
  const hexEscuroLimpo = hexEscuro.trim();
  const hexEscuroValido = hexEscuroLimpo.length === 0 || ehHexValido(hexEscuroLimpo);
  const remetenteNomeLimpo = remetenteNome.trim();
  const responderParaLimpo = responderPara.trim();
  // Mesmo piso do schema (`marcaDaOrganizacaoSchema`) — a tela avisa antes de
  // salvar em vez de deixar a ação devolver `validation_failed` genérico.
  const responderParaValido =
    responderParaLimpo.length === 0 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(responderParaLimpo);

  // As duas camadas de baixo, montadas uma vez. `abaixo` sozinho responde "o que
  // aparece se eu não definir nada"; com a camada da organização na frente,
  // responde "o que vai aparecer se eu salvar isto".
  const abaixo = useMemo(
    () => [camadaDaInstalacao(instalacao), camadaDoAmbiente(ambiente)],
    [instalacao, ambiente],
  );

  /** O que a empresa mostraria com os campos vazios — vira placeholder, nunca texto fixo. */
  const semAOrganizacao = useMemo(() => resolverMarca(abaixo, REGUA_DO_PRODUTO), [abaixo]);

  const resolvida = useMemo(
    () =>
      resolverMarca(
        [
          camadaDaOrganizacao({
            app_name: nomeLimpo.length > 0 ? nomeLimpo : null,
            accent_hex: hexLimpo.length > 0 ? hexLimpo : null,
            // O par (#2482): mesma camada, mesma precedência por campo —
            // organização sem cor do escuro não herda a do revendedor, assim
            // como não herda o logo dele quando define o próprio.
            accent_dark_hex: hexEscuroLimpo.length > 0 ? hexEscuroLimpo : null,
            // GRAVADO, não digitado: o logo não é campo deste formulário — ele
            // já está no banco quando esta tela renderiza. Entra na prévia para
            // que o bloco "de onde vem cada coisa" possa responder sobre ele.
            logo_path: gravada.logo_path,
            logo_dark_path: gravada.logo_dark_path,
          }),
          ...abaixo,
        ],
        REGUA_DO_PRODUTO,
      ),
    [nomeLimpo, hexLimpo, hexEscuroLimpo, gravada.logo_path, gravada.logo_dark_path, abaixo],
  );

  // A MESMA serialização, com o MESMO escopo, que o layout de `/app` roda no
  // servidor — inclusive o seletor. É o que permite a tela dizer "esta cor não
  // seria aplicada" ANTES de salvar, em vez de a pessoa descobrir pela tela
  // continuar igual depois.
  const serializacao = useMemo(
    () => cssDaMarca(resolvida.cor, ESCOPO_DA_ORGANIZACAO),
    [resolvida.cor],
  );

  const derivada = resolvida.cor?.derivada ?? null;
  /**
   * A derivação do TEMA ESCURO (#2482): com a segunda cor, é OUTRA — e a
   * prévia tem de marcar o tom que o escuro vai usar, não o da primeira.
   */
  const derivadaEscura = resolvida.cor?.corEscura?.derivada ?? derivada;

  /**
   * Em que degrau da escada cada papel pousou. O clamp não é zelo: com
   * deslocamento grande o índice aritmético sai do array, e o motor prende nas
   * pontas (`stop()`). A tira tem de marcar o degrau que de fato pinta.
   */
  const degraus = useMemo(() => {
    // Os DOIS têm de ser não-nulos: `derivadaEscura` é `?? derivada`, então a
    // guarda de cima estreita a variável errada e o TS não infere o par.
    if (!derivada || !derivadaEscura) return null;
    const preso = (indice: number) => Math.max(0, Math.min(10, indice));
    return {
      suaCor: derivada.origemDaRampa === "semente" ? K : null,
      claro: preso(REGUA_DO_PRODUTO.claro.indices.accent + derivada.claro.deslocamento),
      escuro: preso(REGUA_DO_PRODUTO.escuro.indices.accent + derivadaEscura.escuro.deslocamento),
    };
  }, [derivada, derivadaEscura]);

  // A distância é medida a partir da COR DA PESSOA, que é a referência de quem
  // lê. Ver `DistanciaAteSuaCor` em `lib/branding/linguagem.ts`.
  const distancia = useMemo<DistanciaAteSuaCor>(() => {
    if (!degraus || degraus.suaCor === null) return { claro: null, escuro: null };
    const suaCor = degraus.suaCor;
    return { claro: degraus.claro - suaCor, escuro: degraus.escuro - suaCor };
  }, [degraus]);

  const avisos = useMemo<Aviso[]>(
    () => avisosDaMarca([...resolvida.motivos, ...serializacao.motivos], distancia),
    [resolvida.motivos, serializacao.motivos, distancia],
  );

  const legenda = useMemo<ItemDaLegenda[]>(() => {
    if (!derivada || !derivadaEscura || !degraus) return [];
    return [
      {
        rotulo: t("Your color"),
        hex: derivada.marca,
        indice: degraus.suaCor,
        nota: degraus.suaCor === null ? t("outside the scale — only used in the logo") : undefined,
      },
      { rotulo: t("Buttons in light mode"), hex: derivada.claro.accent, indice: degraus.claro },
      {
        rotulo: t("Buttons in dark mode"),
        // #2482: o escuro deriva da SEGUNDA semente quando ela existe.
        hex: derivadaEscura.escuro.accent,
        indice: degraus.escuro,
      },
    ];
  }, [derivada, derivadaEscura, degraus, t]);

  function handleSubmit(evento: React.FormEvent) {
    evento.preventDefault();
    setErroTecnico(null);

    // Os campos vazios = "volte ao que vem do sistema". A action traduz esse
    // par de `null` em apagar a chave inteira, e não em gravar um envelope vazio.
    const lido = marcaDaOrganizacaoSchema.safeParse({
      app_name: nomeLimpo.length > 0 ? nomeLimpo : null,
      accent_hex: hexLimpo.length > 0 ? hexLimpo : null,
      accent_dark_hex: hexEscuroLimpo.length > 0 ? hexEscuroLimpo : null,
      // O remetente da automação (#3287, fatia 1). Vão SEMPRE, mesmo quando a
      // pessoa só mexeu na cor: o `Save` da marca substitui o objeto `branding`
      // inteiro (só o `logo_path` é preservado no banco), então omitir um campo
      // aqui o APAGARIA em silêncio no próximo salvamento de qualquer outro.
      email_from_name: remetenteNomeLimpo.length > 0 ? remetenteNomeLimpo : null,
      email_reply_to: responderParaLimpo.length > 0 ? responderParaLimpo : null,
    });
    if (!lido.success) {
      toast.error(t("Check the fields: some value is not in the expected format."));
      return;
    }

    startTransition(async () => {
      const resultado = await updateMarcaDaOrganizacao(lido.data);
      if (resultado.ok) {
        toast.success(t("Brand saved."));
        // O bloco de cor e o nome no menu são emitidos pelo LAYOUT de `/app`, e a
        // action já revalidou `/app` como layout. O refresh é o que traz esse
        // render novo para esta aba — sem ele a pessoa salvaria, veria "ok" e
        // continuaria navegando com a cor velha até recarregar na mão.
        router.refresh();
        return;
      }
      toast.error(t(ERRO_EM_PORTUGUES[resultado.error] ?? "Couldn't save the brand right now."));
      // Recusa que esta tela não sabe nomear não pode virar só um toast genérico:
      // o texto cru é o que torna o problema diagnosticável para quem tem acesso
      // ao servidor. Falhar fechado na ação, aberto na informação.
      if (!ERRO_EM_PORTUGUES[resultado.error]) setErroTecnico(resultado.error);
    });
  }

  /**
   * Conecta a conta Resend (#3287). A action confere o DOMÍNIO pela API da
   * Resend e CIFRA a chave antes de gravar; aqui só se traduz o desfecho. O
   * campo da chave é esvaziado no sucesso — a chave já está cifrada no banco, e
   * deixá-la no estado do navegador seria mantê-la viva na tela sem motivo.
   */
  async function handleConectarResend() {
    setErroConta(null);
    setSalvandoConta(true);
    try {
      const resultado = await conectarContaResendDaOrganizacao({
        api_key: chaveResend.trim(),
        from_email: emailRemetenteResend.trim(),
      });
      if (resultado.ok) {
        setContaConectada(emailRemetenteResend.trim());
        setChaveResend("");
        toast.success(t("Resend account connected. Automation emails go out through it now."));
        router.refresh();
        return;
      }
      setErroConta(
        resultado.error === "dominio_nao_verificado" && typeof resultado.details === "string"
          ? // Literal com PLACEHOLDER: `t()` tem de receber a frase escrita, não
            // a montada em runtime — quem escolhe espanhol senão recebe português
            // (o gate de i18n cobre 100% das chamadas). O domínio entra depois.
            t(
              "The domain {dominio} isn't verified in your Resend account yet. Check its records in the Resend dashboard and try again.",
            ).replace("{dominio}", resultado.details)
          : t(ERRO_DA_CONTA_EM_PORTUGUES[resultado.error] ?? "I couldn't connect the account right now."),
      );
    } finally {
      setSalvandoConta(false);
    }
  }

  /** Desconecta: apaga a linha, e o envio volta para o remetente da plataforma. */
  async function handleDesconectarResend() {
    setErroConta(null);
    setSalvandoConta(true);
    try {
      const resultado = await desconectarContaResendDaOrganizacao();
      if (resultado.ok) {
        setContaConectada(null);
        setEmailRemetenteResend("");
        toast.success(t("Resend account disconnected. Emails go back to the system sender."));
        router.refresh();
        return;
      }
      setErroConta(t(ERRO_DA_CONTA_EM_PORTUGUES[resultado.error] ?? "I couldn't disconnect right now."));
    } finally {
      setSalvandoConta(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="max-w-3xl space-y-6">
      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold tracking-tight text-text">
          {t("How your company appears")}
        </h2>

        <div className="space-y-2">
          <Label htmlFor="org_app_name">{t("Your company's name")}</Label>
          <Input
            id="org_app_name"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            // O placeholder é o nome EM VIGOR sem esta camada, e não um texto
            // fixo: é assim que o campo vazio responde "e se eu não preencher?".
            placeholder={semAOrganizacao.name}
            maxLength={120}
            autoComplete="off"
          />
          <p className="text-xs text-text-muted">
            {t("Appears in the sidebar menu, for people working here. Leave blank to use")}{" "}
            {semAOrganizacao.name}.
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="org_accent_hex">{t("Your brand color")}</Label>
          <div className="flex items-center gap-3">
            {/* Atalho, nunca o controle principal: o seletor do navegador escolhe
                UM pixel e não mostra o que o sistema faz com ele. Quem ensina é a
                escala abaixo. */}
            <label
              className="relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-sm border border-border"
              style={{
                backgroundColor: ehHexValido(hexLimpo)
                  ? normalizarHex(hexLimpo)
                  : COR_NEUTRA_DO_SELETOR,
              }}
            >
              <span className="sr-only">{t("Choose the color visually")}</span>
              <input
                type="color"
                value={ehHexValido(hexLimpo) ? normalizarHex(hexLimpo) : COR_NEUTRA_DO_SELETOR}
                onChange={(e) => setHex(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <Input
              id="org_accent_hex"
              value={hex}
              onChange={(e) => setHex(e.target.value)}
              placeholder="#7a5cd6"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={!hexValido}
              aria-describedby="ajuda-da-cor-da-organizacao"
              className="w-36 font-mono"
            />
            {hexLimpo.length > 0 && !hexValido ? (
              <span className="text-sm text-error-fg">
                {t("Use a color code like #7a5cd6.")}
              </span>
            ) : null}
          </div>
          <p id="ajuda-da-cor-da-organizacao" className="text-xs text-text-muted">
            {t("Leave blank to go back to the color the system already uses.")}
          </p>
        </div>

        {/*
          O PAR da cor (#2482), mesmo desenho do campo de cima e do par de
          logo: só muda para qual tema a semente vale.
        */}
        <div className="space-y-2">
          <Label htmlFor="org_accent_dark_hex">
            {t("Your brand color in dark theme (optional)")}
          </Label>
          <div className="flex items-center gap-3">
            <label
              className="relative h-10 w-10 shrink-0 cursor-pointer overflow-hidden rounded-sm border border-border"
              style={{
                backgroundColor: ehHexValido(hexEscuroLimpo)
                  ? normalizarHex(hexEscuroLimpo)
                  : COR_NEUTRA_DO_SELETOR,
              }}
            >
              <span className="sr-only">{t("Choose the color visually")}</span>
              <input
                type="color"
                value={
                  ehHexValido(hexEscuroLimpo)
                    ? normalizarHex(hexEscuroLimpo)
                    : COR_NEUTRA_DO_SELETOR
                }
                onChange={(e) => setHexEscuro(e.target.value)}
                className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              />
            </label>
            <Input
              id="org_accent_dark_hex"
              value={hexEscuro}
              onChange={(e) => setHexEscuro(e.target.value)}
              placeholder="#7a5cd6"
              spellCheck={false}
              autoComplete="off"
              aria-invalid={!hexEscuroValido}
              aria-describedby="ajuda-da-cor-escura-da-organizacao"
              className="w-36 font-mono"
            />
            {hexEscuroLimpo.length > 0 && !hexEscuroValido ? (
              <span className="text-sm text-error-fg">
                {t("Use a color code like #7a5cd6.")}
              </span>
            ) : null}
          </div>
          <p id="ajuda-da-cor-escura-da-organizacao" className="text-xs text-text-muted">
            {t("Leave blank so both modes use the color above.")}
          </p>
        </div>

        {derivada ? (
          <div className="space-y-2">
            <p className="text-sm text-text-muted">
              {t(
                "From your color, the system builds this scale and picks, from it, the shade that goes on the buttons:",
              )}
            </p>
            <TiraDeTons tons={derivada.rampa} legenda={legenda} />
            {/* Fato de desenho do produto, não diagnóstico desta cor: o modo
                escuro parte de um tom mais claro da escala por construção. Sem
                esta linha, ver dois tons marcados na escala parece incoerência. */}
            <p className="text-xs text-text-muted">
              {t(
                "In dark mode the system naturally uses a lighter shade from the scale, so the color doesn't get lost on the dark background.",
              )}
            </p>
          </div>
        ) : null}

        {/*
          O logo fica na MESMA prancheta que o nome e a cor porque, para quem
          administra a empresa, é a mesma pergunta ("como minha empresa
          aparece"). O que o separa é o mecanismo — ele sobe na hora, sem passar
          pelo Salvar —, e isso a própria caixa explica.
        */}
        <CampoDeLogo
          escopo="organizacao"
          // Literal, nunca memoizado: a identidade deste objeto é o que diz ao
          // campo que houve render NOVO do servidor. Ver os Props de CampoDeLogo.
          logoDaCamada={{
            url: resolvida.origens.logoUrl === "organizacao" ? resolvida.logoUrl : null,
            escuraUrl:
              resolvida.origens.logoDarkUrl === "organizacao" ? resolvida.logoDarkUrl : null,
          }}
          logoHerdado={semAOrganizacao.logoUrl}
          logoEscuroHerdado={semAOrganizacao.logoDarkUrl}
          // Texto-fonte cru, não traduzido aqui: CampoDeLogo já chama t()
          // internamente sobre esta prop (ver componente compartilhado).
          origemDoHerdado="de quem instalou o sistema"
          nomeEmVigor={resolvida.name}
        />
      </Card>

      {/*
        O remetente do e-mail de AUTOMAÇÃO (#3287, fatia 1). Fica na MESMA tela
        da marca porque, para quem administra a empresa, é a mesma pergunta
        ("como a minha empresa aparece"); o que o separa é o ALCANCE — estes dois
        campos só tocam o e-mail que as regras mandam ao cliente final, e o
        endereço de ENVIO (o domínio) continua sendo o do sistema. O SMTP próprio
        da organização é a fatia 2 e ainda não aparece aqui.
      */}
      <Card className="space-y-4 p-6">
        <h2 className="text-base font-semibold tracking-tight text-text">
          {t("How your emails go out")}
        </h2>
        <p className="text-sm text-text-muted">
          {t(
            "Applies to the emails the automations send to your customer. The sending address is still the system's — what changes is the name shown and where replies go.",
          )}
        </p>

        <div className="space-y-2">
          <Label htmlFor="org_email_from_name">{t("Display name")}</Label>
          <Input
            id="org_email_from_name"
            value={remetenteNome}
            onChange={(e) => setRemetenteNome(e.target.value)}
            // O placeholder é o nome EM VIGOR sem esta camada, igual ao campo de
            // cima: é assim que o campo vazio responde "e se eu não preencher?".
            placeholder={semAOrganizacao.name}
            maxLength={120}
            autoComplete="off"
          />
          <p className="text-xs text-text-muted">
            {t("It's what the customer reads as the sender. Leave blank to use the system's.")}
          </p>
        </div>

        <div className="space-y-2">
          <Label htmlFor="org_email_reply_to">{t("Reply to")}</Label>
          <Input
            id="org_email_reply_to"
            value={responderPara}
            onChange={(e) => setResponderPara(e.target.value)}
            placeholder="contato@suaempresa.com"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={!responderParaValido}
          />
          {!responderParaValido ? (
            <span className="text-sm text-error-fg">
              {t("Use an email address like contact@yourcompany.com")}
            </span>
          ) : null}
          <p className="text-xs text-text-muted">
            {t("Where the customer's reply goes. Leave blank to use the system's address.")}
          </p>
        </div>

        {/*
          A CONTA RESEND DA ORGANIZAÇÃO (#3287, fatia da conta própria), no
          MESMO bloco "Como seus e-mails saem" — como o mantidor pediu na issue.
          Com a conta conectada, o e-mail da AUTOMAÇÃO sai pelo domínio DELA (e
          os eventos de entrega caem na conta dela). Sem conta, é o remetente do
          sistema de sempre. A chave é cifrada no banco e NUNCA aparece aqui — a
          tela só vê o endereço e os 4 últimos.
        */}
        <div className="space-y-3 border-t border-border pt-4">
          <p className="text-sm font-medium text-text">
            {t("Your company's Resend account (optional)")}
          </p>
          <p className="text-xs text-text-muted">
            {t(
              "If you connect your own Resend account, automation emails go out from YOUR domain and the delivery records stay in your account. System emails (invitations, password recovery, LGPD) keep using the system sender.",
            )}
          </p>

          {contaResend.indisponivel ? (
            <p className="text-sm text-error-fg" role="alert">
              {t("We couldn't read the company's email account. Check the connection in Settings › Brand and try again.")}
            </p>
          ) : contaConectada ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2">
              <span className="text-sm text-text">
                {t("Connected")}:{" "}
                <span className="font-mono">{contaConectada}</span>
                {contaResend.last4 ? (
                  <span className="text-text-muted font-mono">{` (…${contaResend.last4})`}</span>
                ) : null}
              </span>
              <Button
                type="button"
                variant="outline"
                disabled={salvandoConta}
                onClick={handleDesconectarResend}
              >
                {t("Disconnect")}
              </Button>
            </div>
          ) : (
            <p className="text-xs text-text-muted">{t("No Resend account connected.")}</p>
          )}

          <div className="space-y-2">
            <Label htmlFor="org_resend_api_key">{t("Resend API key")}</Label>
            <Input
              id="org_resend_api_key"
              type="password"
              value={chaveResend}
              onChange={(e) => setChaveResend(e.target.value)}
              placeholder="re_..."
              spellCheck={false}
              autoComplete="off"
            />
            <p className="text-xs text-text-muted">
              {t("Use a Full Access key to check the account's domain. The key is encrypted and doesn't come back to the screen.")}
            </p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="org_resend_from_email">{t("Sending email on your domain")}</Label>
            <Input
              id="org_resend_from_email"
              value={emailRemetenteResend}
              onChange={(e) => setEmailRemetenteResend(e.target.value)}
              placeholder="contato@suaempresa.com"
              spellCheck={false}
              autoComplete="off"
            />
            <p className="text-xs text-text-muted">
              {t(
                "This address's domain must be verified in your Resend account. I'll check when connecting.",
              )}
            </p>
          </div>
          {erroConta ? <p className="text-sm text-error-fg">{erroConta}</p> : null}
          <div className="flex justify-end">
            <Button
              type="button"
              disabled={salvandoConta || chaveResend.trim().length < 10 || emailRemetenteResend.trim().length === 0}
              onClick={handleConectarResend}
            >
              {salvandoConta ? t("Connecting…") : t("Connect Resend account")}
            </Button>
          </div>
        </div>
      </Card>

      {/*
        O LAÇO DE RETORNO desta feature (invariante 7 do Sistema Vivo).

        Sem este bloco, a pessoa que colasse um amarelo e visse outro tom nos
        botões concluiria que o produto está quebrado — e a única resposta
        disponível seria abrir um chamado. Aqui o sistema conta o que fez com a
        cor dela, e de onde vem cada campo, com os motivos que o próprio motor
        emitiu (nunca uma conclusão que a tela tirou por conta).
      */}
      <Card className="space-y-3 p-6">
        <div>
          <h2 className="text-base font-semibold tracking-tight text-text">
            {t("Where each thing comes from")}
          </h2>
          <p className="text-sm text-text-muted">
            {t("Based on what's in the fields above.")}
          </p>
        </div>

        <div>
          <LinhaDeOrigem campo={t("Name")} valor={origemEmPortugues(resolvida.origens.nome, t)} />
          <LinhaDeOrigem campo={t("Color")} valor={origemEmPortugues(resolvida.origens.cor, t)} />
          <LinhaDeOrigem
            campo={t("Logo")}
            valor={origemEmPortugues(resolvida.origens.logoUrl, t)}
          />
        </div>

        {avisos.length > 0 ? (
          <ul className="space-y-1.5">
            {avisos.map((aviso) => (
              <li key={aviso.texto} className={`text-sm ${CLASSE_DO_TOM[aviso.tom]}`}>
                {t(aviso.texto)}
              </li>
            ))}
          </ul>
        ) : null}

        {!serializacao.css && resolvida.cor ? (
          <p className="text-sm text-error-fg">
            {t(
              "As it stands, this color wouldn't reach the screen: the system would keep the color it already uses.",
            )}
          </p>
        ) : null}
      </Card>

      {/*
        O bloco honesto. Sem ele, a pessoa troca a cor, encontra o nome antigo em
        algum canto do produto e conclui que não funcionou — e "não funcionou" é
        o que ela vai repetir para o fornecedor dela.
      */}
      <Card className="space-y-2 p-6">
        <h2 className="text-base font-semibold tracking-tight text-text">
          {t("What this doesn't change yet")}
        </h2>
        <ul className="list-disc space-y-1 pl-5 text-sm text-text-muted">
          <li>
            {t(
              "The browser tab title still shows the system's name, not your company's.",
            )}
          </li>
          <li>
            {t(
              "The login screen is always the system's: when someone types their password, there's still no way to know which company they belong to.",
            )}
          </li>
          {/*
            Este item dizia "os e-mails, o PDF de LGPD e o autenticador também
            usam o nome do sistema", e a Fase 4 tornou as duas primeiras partes
            falsas: `marcaDaSaida(organizationId)` resolve a organização
            primeiro, e o relatório de LGPD passou a nomear o CONTROLADOR
            (razão social) de propósito — nomear a marca ali inverteria os
            papéis num documento com peso legal.
          */}
          <li>
            {t(
              "The emails this system sends (team invitations, LGPD requests) already go out with your company's name.",
            )}
          </li>
          <li>
            {t(
              "Without a connected Resend account, sending still goes through the system's email server — the sender address (the domain) doesn't change. System emails (invitations, password recovery, LGPD) keep using the system sender even with the account connected.",
            )}
          </li>
          <li>
            {/*
              O campo e a lei são do PAÍS da organização, não do idioma da tela
              (#2503): em Portugal a dica tem de dizer "Denominação social" e
              RGPD — o mesmo vocabulário que Configurações → Organização mostra
              desde o #2502. Ver `dicaDoRelatorio`.
            */}
            {dicaDoRelatorio(t, vocabulario)}
          </li>
          <li>
            {t(
              "The two-step verification app still registers under the system's name: the setup happens before knowing which company the person belongs to.",
            )}
          </li>
          {/*
            Esta linha dizia "o logo continua sendo o de quem instalou o
            sistema". Deixou de ser verdade no instante em que o campo de logo
            acima passou a existir — e frase honesta que envelheceu é pior que
            frase ausente, porque quem a lê para de procurar o campo.
          */}
          <li>
            {t(
              "The logo you upload here appears in the sidebar menu, for people working in this company. The login screen keeps the logo of whoever installed the system: there's still no way to know which company the person belongs to there.",
            )}
          </li>
        </ul>
      </Card>

      <div className="flex items-center justify-end gap-3">
        {erroTecnico ? (
          <span className="font-mono text-xs text-text-muted">{erroTecnico}</span>
        ) : null}
        <Button type="submit" disabled={isPending || !hexValido || !hexEscuroValido || !responderParaValido}>
          {isPending ? t("Saving…") : t("Save")}
        </Button>
      </div>
    </form>
  );
}
