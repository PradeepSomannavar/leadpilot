import { toast } from "sonner";

import { translate } from "@/lib/i18n/dicionario";
import { currentLanguage } from "@/lib/i18n/LanguageProvider";
import { noticeAddresses } from "@/lib/notifications/notice-branding";
import { lockScreenContentWriteSchema, type LockScreenContent } from "@/lib/schemas/settings";
import { emitNotification } from "./emit";
import type { NotifyKind } from "./kinds";
import { isChannelEnabled, type NotifyCategory } from "./prefs";
import { redactForLockScreen } from "./lock-screen";

export interface DeliverNoticeInput {
  category: NotifyCategory;
  kind: NotifyKind;
  title: string;
  body: string;
  corpoDoCliente?: boolean;
  tag?: string;
  href?: string;
  icon?: string;
  /** O que a bandeja mostra no modo `nome` no lugar de `body`; ausente = corpo vazio. */
  corpoSemPrevia?: string;
  canal?: string;
  conteudo?: LockScreenContent;
}

async function contentOfTray(): Promise<LockScreenContent> {
  try {
    const r = await fetch("/api/v1/notifications/push", { credentials: "include" });
    if (!r.ok) return "oculto";
    const json = (await r.json()) as { data?: { conteudo?: unknown } | null };
    const content = lockScreenContentWriteSchema.safeParse(json.data?.conteudo);
    return content.success ? content.data : "oculto";
  } catch {
    return "oculto";
  }
}

export function deliverNotice(input: DeliverNoticeInput): void {
  const idioma = currentLanguage();
  const title = translate(input.title, idioma);
  const body = input.corpoDoCliente ? input.body : translate(input.body, idioma);
  const href = input.href;

  if (isChannelEnabled(input.category, "in_app")) {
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
