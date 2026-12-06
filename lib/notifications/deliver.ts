import { toast } from "sonner";

import { translate } from "@/lib/i18n/dicionario";
import { currentLanguage } from "@/lib/i18n/IdiomaProvider";
import { noticeAddresses } from "@/lib/notifications/marca-do-aviso";
import { conteudoNaTelaBloqueadaWriteSchema, type ConteudoNaTelaBloqueada } from "@/lib/schemas/settings";
import { emitNotification } from "./emit";
import type { NotifyKind } from "./kinds";
import { isChannelEnabled, type NotifyCategory } from "./prefs";
import { redactForLockScreen } from "./tela-bloqueada";

export interface DeliverNoticeInput {
  category: NotifyCategory;
  kind: NotifyKind;
  title: string;
  body: string;
  /** Prévia de mensagem escrita pelo cliente: não é uma chave do dicionário. */
  corpoDoCliente?: boolean;
  tag?: string;
  href?: string;
  icon?: string;
  /** O que a bandeja mostra no modo `nome` no lugar de `body`; ausente = corpo vazio. */
  corpoSemPrevia?: string;
  /** A REDE de onde o aviso veio (`whatsapp`, `telegram`, …, ou `unknown`). */
  canal?: string;
  /** A opção da empresa, quando o produtor já a tem; senão é lida do servidor. */
  conteudo?: ConteudoNaTelaBloqueada;
}

/** A opção da empresa para a bandeja. Sem resposta válida, `oculto`. */
async function contentOfTray(): Promise<ConteudoNaTelaBloqueada> {
  try {
    const r = await fetch("/api/v1/notifications/push", { credentials: "include" });
    if (!r.ok) return "oculto";
    const json = (await r.json()) as { data?: { conteudo?: unknown } | null };
    const content = conteudoNaTelaBloqueadaWriteSchema.safeParse(json.data?.conteudo);
    return content.success ? content.data : "oculto";
  } catch {
    return "oculto";
  }
}

export function deliverNotice(input: DeliverNoticeInput): void {
  // Mesmo padrão de showApiError: a chave do dicionário é o PT; sem `t()` o
  // toast da esquina fica em português mesmo com idioma=es (e as chaves de CRM …
  const idioma = currentLanguage();
  const title = translate(input.title, idioma);
  const body = input.corpoDoCliente ? input.body : translate(input.body, idioma);
  const href = input.href;

  if (isChannelEnabled(input.category, "in_app")) {
    // O aviso já carrega o destino (`href`); sem ação, o toast dizia "nova
    // mensagem" e deixava a pessoa procurando a conversa na mão.
    toast(title, {
      description: body,
      action: href
        ? {
            label: translate("Open conversation", idioma),
            onClick: () => {
              window.location.assign(href);
            },
          }
        : undefined,
      ...(noticeAddresses(input.canal) ?? {}),
    });
  }
  if (isChannelEnabled(input.category, "push")) {
    // O toast fica dentro do app aberto; a bandeja aparece fora dele e segue a
    // opção da empresa, como o push do servidor (`./web_push.ts`).
    void (async () => {
      const content = input.conteudo ?? (await contentOfTray());
      const bandeja = redactForLockScreen(
        { title: input.title, body: input.body, corpoSemPrevia: input.corpoSemPrevia, icon: input.icon },
        content,
        idioma,
      );
      emitNotification({
        kind: input.kind,
        title: translate(bandeja.title, idioma),
        body: input.corpoDoCliente && content === "nome_e_previa"
          ? bandeja.body
          : translate(bandeja.body, idioma),
        tag: input.tag,
        href: input.href,
        icon: bandeja.icon,
        force: true,
      });
    })();
  }
}
