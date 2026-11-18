"use client";
/**
 * O painel do papel OPERADOR (spec 16 §3.2 e §6).
 *
 * A tela precisa fazer três coisas que a versão anterior não fazia, e as três
 * saíram da medição, não de gosto:
 *
 *   1. **Dizer onde cada configuração ATUA.** O defeito de 30% de vazamento
 *      nasceu de um único contexto servindo dois destinatários; a tela que
 *      configura isso não pode repetir a confusão apresentando tudo junto.
 *   2. **Dizer a CONSEQUÊNCIA de desligar**, não o nome do que se desliga.
 *      "Desabilitar agente operador" não informa nada a um dono de clínica.
 *   3. **Não mentir sobre o alcance.** O que está aqui é o que ESTE papel usa —
 *      lista própria (`operator_tool_ids`), nunca a do Conversador.
 */
import * as React from "react";

import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/hooks/i18n/useT";

import { useOperatorMetrics } from "@/hooks/ai/useOperatorMetrics";

import { ModelPicker } from "./ModelPicker";
import { ToolPicker } from "./ToolPicker";
import { FORA_DO_OPERADOR } from "@/lib/agent-engine/agent/entrega-de-capacidade";
import type { Provider } from "@/hooks/ai/useCredentials";

interface Props {
  enabled: boolean;
  onEnabledChange: (v: boolean) => void;
  /** "" = herda o modelo do Conversador. */
  model: string;
  onModelChange: (v: string) => void;
  provider: Provider;
  toolIds: string[];
  onToolIdsChange: (ids: string[]) => void;
  /** o modelo do Conversador, para dizer o que "herdar" significa na prática. */
  modeloDoConversador: string;
  /** O agente desta página. A medida do papel é DELE — ver `ComoOPapelEstaIndo`. */
  agentId: string | null;
  disabled?: boolean;
}

/**
 * O PAPEL FUNCIONANDO — as três medidas que a spec 16 §7 prometeu.
 *
 * O painel era 100% formulário: dizia o que o papel FARIA e nada sobre o que ele
 * fez. Um mecanismo que age no CRM a cada conversa e não tem nenhum retorno
 * visível é o invariante 7 aberto — "quando o sistema erra, o que muda nele?"
 * ficava sem resposta, e "se ele parar de agir, alguém vê" era falso.
 *
 * Cada número aqui responde "e daí?": a taxa de ação diz se o papel está
 * trabalhando; as promessas sem dono são a lista do que pode morrer; e
 * "quis agir e não pôde" é o único que aponta uma ação de configuração — por isso
 * vem com o caminho, não só com a contagem.
 */
function ComoOPapelEstaIndo({ agentId }: { agentId: string | null }) {
  const t = useT();
  const m = useOperatorMetrics(true, agentId);
  if (m.data === undefined) return null;
  const { turnos, agiu, promessas, quisAgirENaoPode, dias } = m.data;

  if (turnos === 0) {
    // Zero não é "0" cru: num papel recém-ligado isso é o estado esperado, e um
    // número solto pareceria falha.
    return (
      <Card className="p-4" data-testid="operador-como-esta-indo">
        <p className="text-xs text-muted-foreground">
          {t("No conversation has gone through here in the last")} {dias}{" "}
          {t("days. As soon as the assistant helps someone, whatever it organizes shows up in this area.")}
        </p>
      </Card>
    );
  }

  return (
    <Card className="space-y-2 p-4" data-testid="operador-como-esta-indo">
      <h4 className="text-sm font-medium">
        {t("How it's going (last")} {dias} {t("days)")}
      </h4>
      <p className="text-xs text-muted-foreground" data-testid="operador-metrica-acao">
        {t("Organized the system in")} <span className="font-medium text-foreground">{agiu}</span>{" "}
        {t("of")} {turnos} {t("conversations.")}
      </p>
      <p className="text-xs text-muted-foreground" data-testid="operador-metrica-promessas">
        {t("Of")} {promessas.declaradas} {t("promises made to the client,")}{" "}
        <span className="font-medium text-foreground">{promessas.assumidas}</span>{" "}
        {t("were assigned an owner")}
        {promessas.semDono > 0 ? (
          <>
            {t(" — and ")}
            <span className="font-medium text-foreground">{promessas.semDono}</span>
            {t(" didn't.")} {t("They show up in the Notification center, one per conversation.")}
          </>
        ) : (
          "."
        )}
      </p>
      {quisAgirENaoPode > 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="operador-metrica-sem-mao">
          {t("In")} <span className="font-medium text-foreground">{quisAgirENaoPode}</span>{" "}
          {t(
            "of them the assistant had something to record and no capability enabled for it — checking below what it can do fixes it.",
          )}
        </p>
      ) : null}
    </Card>
  );
}

export function PainelDoOperador(props: Props) {
  const t = useT();
  const desabilitado = props.disabled ?? false;

  return (
    <div className="space-y-4">
      {props.enabled ? <ComoOPapelEstaIndo agentId={props.agentId} /> : null}
      <Card className="space-y-3 p-4">
        <div className="flex items-start gap-3">
          <Switch
            id="operator_enabled"
            data-testid="operador-liga"
            checked={props.enabled}
            onCheckedChange={props.onEnabledChange}
            disabled={desabilitado}
          />
          <div className="space-y-1">
            <Label htmlFor="operator_enabled" className="text-sm font-medium">
              {t("Let the agent organize the system after each conversation")}
            </Label>
            <p className="text-xs text-muted-foreground">
              {t(
                "Talking with the client is one thing; keeping the system up to date is another. Separating the two keeps the assistant from telling the client what it's doing behind the scenes — and it's what makes it actually log things, instead of just responding well.",
              )}
            </p>
          </div>
        </div>

        {/*
          A consequência de DESLIGAR, dita antes de a pessoa desligar. Um switch
          que só diz o nome da feature transfere ao usuário a tarefa de adivinhar
          o que perde — e essa é a decisão que a spec 16 §2.1 fechou: desligar
          NÃO desliga o registro básico, desliga o julgamento.
        */}
        {!props.enabled ? (
          <div
            data-testid="operador-consequencia"
            className="rounded-md border border-dashed p-3 text-xs text-muted-foreground"
          >
            <p className="font-medium text-foreground">{t("With this off:")}</p>
            <p className="mt-1">
              {t(
                "the assistant keeps responding and the basics keep getting logged on their own — the client's stage, the follow-up it promised, and the conversation history.",
              )}
            </p>
            <p className="mt-1">
              {t("What it stops doing is")} <strong>{t("deciding on the operation")}</strong>
              {t(
                ": opening tickets, routing to the right person, organizing tags and stages. That becomes work for someone on the team.",
              )}
            </p>
          </div>
        ) : null}
      </Card>

      {props.enabled ? (
        <>
          <Card className="space-y-2 p-4">
            <h3 className="text-sm font-medium">{t("The intelligence it uses to organize")}</h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "It can be different from the one that talks. Organizing the system is a more mechanical task than helping a person — it usually works well with a cheaper model.",
              )}
            </p>
            <ModelPicker
              provider={props.provider}
              value={props.model}
              onChange={props.onModelChange}
              disabled={desabilitado}
              // O estado vazio é legítimo aqui e precisa ter NOME: chamá-lo de
              // "Selecione um modelo" faria parecer pendência o que é escolha.
              placeholder={
                props.modeloDoConversador === ""
                  ? t("The same one that talks")
                  : `${t("The same one that talks")} (${props.modeloDoConversador})`
              }
            />
            {/*
              O caminho de VOLTA. Um Select não consegue oferecer "nenhum" como
              item (valor vazio não é selecionável), então sem este botão a
              escolha seria de mão única: bastaria clicar uma vez para nunca mais
              conseguir voltar a herdar — e o usuário não teria como saber por quê.
            */}
            {props.model !== "" ? (
              <button
                type="button"
                data-testid="operador-modelo-herdar"
                className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                onClick={() => props.onModelChange("")}
                disabled={desabilitado}
              >
                {t("Use the same one that talks")}
              </button>
            ) : null}
          </Card>

          <Card className="space-y-2 p-4">
            <h3 className="text-sm font-medium">{t("What it can change in the system")}</h3>
            <p className="text-xs text-muted-foreground">
              {t(
                "This list only applies to this role — nothing here is used while it's talking with the client. Turn these on per shift.",
              )}
            </p>
            <div data-testid="operador-capacidades">
              <ToolPicker
                value={props.toolIds}
                onChange={props.onToolIdsChange}
                disabled={desabilitado}
                ocultar={FORA_DO_OPERADOR}
              />
            </div>
            <p data-testid="operador-sem-proposta" className="text-xs text-muted-foreground">
              {t(
                "Drafting a proposal stays with the chat assistant only: it follows your script and knows when the client has already explained what they want.",
              )}
            </p>
            {props.toolIds.length === 0 ? (
              // Estado legítimo, mas que precisa ser explicado: sem isto o
              // usuário liga o papel, não escolhe nada, e conclui que quebrou.
              <p data-testid="operador-sem-capacidade" className="text-xs text-muted-foreground">
                {t(
                  "With nothing checked, it still notifies you when the assistant promises something to a client and nobody follows through — but it can't resolve it on its own.",
                )}
              </p>
            ) : null}
          </Card>
        </>
      ) : null}
    </div>
  );
}
