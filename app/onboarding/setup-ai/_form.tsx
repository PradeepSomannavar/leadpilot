"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { useT } from "@/hooks/i18n/useT";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { createDefaultAgent, skipAi } from "@/app/actions/onboarding/createDefaultAgent";
import type { PromptTemplate } from "@/lib/schemas/onboarding";
import { cn } from "@/lib/utils";
import { PROVEDOR_POR_ID } from "@/lib/ai/pontos/provedores";

/**
 * O jeito de falar, não o "estilo de prompt".
 *
 * Os rótulos anteriores eram "Amigável (e-commerce)", "Profissional" e "Suporte
 * minimalista" — dois deles amarrados a loja virtual, num produto cuja maioria
 * de adopters roda em clínica, imobiliária e infoproduto. Os identificadores
 * continuam os mesmos porque já existem gravados; só a fala mudou.
 */
/** "openrouter" no meio de uma frase é identificador vazando para a tela. */
function provedorLegivel(id: string | null, t: (texto: string) => string): string {
  if (!id) return t("from the AI chosen for the installation");
  return `${t("from")} ${PROVEDOR_POR_ID.get(id)?.rotulo ?? id}`;
}

const JEITOS: { id: PromptTemplate; titulo: string; desc: string }[] = [
  {
    id: "ecommerce_friendly",
    titulo: "Close and warm",
    desc: "Talks like a person, starts conversations, reassures. Good for day-to-day sellers.",
  },
  {
    id: "ecommerce_professional",
    titulo: "Direct and cordial",
    desc: "Gets straight to the point without being blunt, and always points to the next step.",
  },
  {
    id: "support_minimal",
    titulo: "Short and practical",
    desc: "Short sentences, asks only what's essential, and brings in a person early.",
  },
];

interface Props {
  /** O que ele já sabe fazer, em linguagem de dono de negócio. */
  capacidades: string[];
  /** O que ele nunca faz — as conferências antes de cada mensagem sair. */
  conferencias: string[];
}

export function SetupAiForm({ capacidades, conferencias }: Props) {
  const t = useT();
  const [name, setName] = useState("Atendente IA");
  const [jeito, setJeito] = useState<PromptTemplate>("ecommerce_friendly");
  const [regras, setRegras] = useState("");
  const [naoPublicado, setNaoPublicado] = useState<string | null>(null);
  const [causa, setCausa] = useState<"canal" | "modelo" | "chave" | null>(null);
  const [provedor, setProvedor] = useState<string | null>(null);
  // Provedor cuja chave a pessoa JÁ colou e que o provedor ainda não confirmou.
  const [chaveEmVerificacao, setChaveEmVerificacao] = useState<string | null>(null);
  const [motivoDoModelo, setMotivoDoModelo] = useState<
    "catalogo_vazio" | "nenhum_com_ferramentas" | null
  >(null);
  const [regrasNaoSalvas, setRegrasNaoSalvas] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  return (
    <form
      className="space-y-6"
      action={(formData) => {
        startTransition(async () => {
          setNaoPublicado(null);
          setCausa(null);
          setProvedor(null);
          setChaveEmVerificacao(null);
          setMotivoDoModelo(null);
          setRegrasNaoSalvas(null);
          const res = await createDefaultAgent(formData);
          if (res && !res.ok) {
            toast.error(`${t("Failed to create agent:")} ${res.error}`);
            return;
          }
          if (res?.regras_nao_salvas) setRegrasNaoSalvas(res.regras_nao_salvas);
          // Sem chave utilizável não há o que publicar — e o conselho é outro:
          // não é esperar o catálogo nem trocar de provedor, é cadastrar a chave.
          if (res?.publish_blocked_by === "chave") {
            setCausa("chave");
            setProvedor(res.provider ?? null);
            // A chave colada (e ainda não confirmada) tem provedor PRÓPRIO: sem
            // isto a tela pediria de novo uma chave que a pessoa já colou.
            setChaveEmVerificacao(res.chave_em_verificacao ?? null);
            toast.warning(t("Agent created, but it's not online yet."));
            return;
          }
          if (res?.publish_blocked_by === "modelo") {
            setCausa("modelo");
            setProvedor(res.provider ?? null);
            setMotivoDoModelo(res.motivo_do_modelo ?? null);
            toast.warning(t("Agent created, but it's not online yet."));
            return;
          }
          if (res?.publish_error) {
            setNaoPublicado(res.publish_error);
            setCausa("canal");
            toast.warning(t("Agent created, but not published yet."));
          }
        });
      }}
    >
      <div className="space-y-5 rounded-lg border bg-background p-6">
        <div className="space-y-2">
          <Label htmlFor="name">{t("What it'll be called")}</Label>
          <Input
            id="name"
            name="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            minLength={2}
            maxLength={80}
            required
          />
          <p className="text-xs text-muted-foreground">
            {t("It's the name your team sees. The client only sees the conversation.")}
          </p>
        </div>

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("How it talks")}</legend>
          <div className="grid gap-2">
            {JEITOS.map((j) => (
              <label
                key={j.id}
                className={cn(
                  "flex cursor-pointer items-start gap-3 rounded-md border p-3 transition-colors",
                  jeito === j.id ? "border-primary bg-primary/5" : "hover:bg-muted/40",
                )}
              >
                <input
                  type="radio"
                  name="prompt_template"
                  value={j.id}
                  checked={jeito === j.id}
                  onChange={() => setJeito(j.id)}
                  className="mt-1"
                />
                <span>
                  <span className="block text-sm font-medium">{t(j.titulo)}</span>
                  <span className="block text-xs text-muted-foreground">{t(j.desc)}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="space-y-2">
          <Label htmlFor="regras_da_casa">{t("House rules (optional)")}</Label>
          <Textarea
            id="regras_da_casa"
            name="regras_da_casa"
            value={regras}
            onChange={(e) => setRegras(e.target.value)}
            rows={5}
            maxLength={20000}
            placeholder={
              `${t("Never promise a discount without confirming with a person.")}\n` +
              `${t("Support hours: 9 AM to 6 PM, Monday to Friday.")}\n` +
              t("Always call the client by their first name.")
            }
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "What applies to any conversation here. You can leave it blank for now and write it later — it learns from you over time.",
            )}
          </p>
        </div>
      </div>

      {/*
        Nada aqui pede configuração: é o que ele JÁ vem sabendo. O passo
        anterior entregava um funcionário sem dizer uma linha sobre o que ele
        é capaz de fazer — e a primeira pergunta de quem contrata alguém é
        exatamente essa.
      */}
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="rounded-lg border bg-background p-4">
          <h3 className="text-sm font-medium">{t("It already knows")}</h3>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {capacidades.map((c) => (
              <li key={c}>· {c}</li>
            ))}
          </ul>
        </section>
        <section className="rounded-lg border bg-background p-4">
          <h3 className="text-sm font-medium">{t("And will never do")}</h3>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {conferencias.map((c) => (
              <li key={c}>· {c}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">
            {t("These checks happen before every message goes out, and they can't be turned off.")}
          </p>
        </section>
      </div>

      {regrasNaoSalvas && (
        <div
          role="alert"
          className="space-y-2 rounded-md border border-amber-300/60 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-950/20"
        >
          <p className="text-sm font-medium">
            {t("The agent was created, but the")} <strong>{t("house rules")}</strong>{" "}
            {t("weren't saved. Copy what you wrote before leaving — and save it again in")}{" "}
            <strong>{t("AI › Memory")}</strong>.
          </p>
          <p className="text-xs text-muted-foreground">
            {t("Database error:")} <code className="break-all">{regrasNaoSalvas}</code>
          </p>
        </div>
      )}

      {causa === "chave" && (
        <div
          role="alert"
          className="space-y-3 rounded-md border border-amber-300/60 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-950/20"
        >
          <p className="text-sm font-medium">
            {t("Your agent was created, but it's stuck as")} <strong>{t("draft")}</strong>{" "}
            {t("— it still doesn't have anything to think with.")}
          </p>
          {chaveEmVerificacao ? (
            // A chave EXISTE, está gravada, e o que falta é o provedor confirmar.
            // Dizer "não achei chave" aqui é falso — e manda a pessoa colar de
            // novo o que ela acabou de colar (#1007).
            <p className="text-sm">
              {t("The key you pasted hasn't been confirmed by the provider yet.")}{" "}
              {t("Once it's confirmed, publish again — no need to paste another one.")}
            </p>
          ) : (
            <p className="text-sm">
              {t("Couldn't find a key")} {provedorLegivel(provedor, t)}{" "}
              {t("neither registered here nor provided by the installation. Paste the key in the field above (\"its brain\") and create the agent again — or register it in")}{" "}
              <strong>{t("AI › Credentials")}</strong>.
            </p>
          )}
          {/*
            ⚠️ SEM ESTA SAÍDA O PASSO É UM BECO. O aviso irmão (o de modelo) já
            oferecia seguir, e este nasceu sem — quem instala sem chave nenhuma
            (o caminho que o CI exercita) ficava preso na tela de treinar, com um
            diagnóstico correto e nenhum botão. O atendente EXISTE como rascunho;
            o que falta é o cérebro, e isso se resolve depois sem travar o resto
            do wizard.
          */}
          <div className="flex sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                window.location.href = "/onboarding";
              }}
              className="w-full sm:w-auto"
            >
              {t("Continue without publishing")}
            </Button>
          </div>
        </div>
      )}

      {causa === "modelo" && (
        <div
          role="alert"
          className="space-y-3 rounded-md border border-amber-300/60 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-950/20"
        >
          <p className="text-sm font-medium">
            {t("Your agent was created, but it's stuck as")} <strong>{t("draft")}</strong>{" "}
            {t("— and a draft doesn't reply to messages.")}
          </p>
          {/*
            As duas causas pedem conselhos OPOSTOS, e dar o errado custa caro:
            mandar esperar a sincronização diária quem já tem o catálogo
            completo é mandar esperar para sempre. Foi o que a tela fazia, e só
            apareceu percorrendo o wizard num ambiente com 400 modelos baixados.
          */}
          {motivoDoModelo === "nenhum_com_ferramentas" ? (
            <p className="text-sm">
              {t("The models")} {provedorLegivel(provedor, t)}{" "}
              {t(
                "that this installation knows about can't use tools — without that, it would chat fine but never create a client or move a deal in the pipeline. Choose another AI provider in",
              )}{" "}
              <strong>{t("AI › Providers")}</strong>.
            </p>
          ) : (
            <p className="text-sm">
              {t("This installation doesn't have the list of models yet")} {provedorLegivel(provedor, t)}.{" "}
              {t("It's downloaded automatically once a day; after that, publish in")}{" "}
              <strong>{t("AI › Agents")}</strong>.
            </p>
          )}
          <div className="flex sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                window.location.href = "/onboarding";
              }}
              className="w-full sm:w-auto"
            >
              {t("Continue without publishing")}
            </Button>
          </div>
        </div>
      )}

      {naoPublicado && (
        <div
          role="alert"
          className="space-y-3 rounded-md border border-amber-300/60 bg-amber-50 p-4 dark:border-amber-500/30 dark:bg-amber-950/20"
        >
          <p className="text-sm font-medium">
            {t("Your agent was created, but it's stuck as")} <strong>{t("draft")}</strong>:{" "}
            {t(
              "I couldn't read this installation's WhatsApp numbers, so I can't tell which number it would use — and a draft doesn't reply to messages.",
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {t("Database error:")} <code className="break-all">{naoPublicado}</code>
          </p>
          <p className="text-sm">
            {t("Try again with the button below (clicking again won't create a second agent) or move on now and publish later in")}{" "}
            <strong>{t("AI › Agents")}</strong>.
          </p>
          <div className="flex sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                window.location.href = "/onboarding";
              }}
              className="w-full sm:w-auto"
            >
              {t("Continue without publishing")}
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-between gap-2">
        <Button
          type="button"
          variant="ghost"
          disabled={pending}
          onClick={() => startTransition(() => void skipAi())}
        >
          {t("Skip")}
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? t("Creating...") : t("Create and continue")}
        </Button>
      </div>
    </form>
  );
}
