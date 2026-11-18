"use client";

/**
 * A identidade da Meta nas vendas de clique-para-WhatsApp (#2098): ID da Página
 * e ID da conta do WhatsApp Business, em `organizations.settings.conversions`.
 *
 * ─── Por que é um card separado, e não um campo do formulário da conexão ────
 *
 * O formulário ao lado grava em `ad_platform_connections`, que não tem coluna
 * para isto sem migration. Estes ids são configuração da ORGANIZAÇÃO (cada
 * cliente de uma agência tem a sua Página) e moram no jsonb de `settings`, no
 * mesmo bolso de "Enviar vendas pelo canal da conversa".
 *
 * ─── Por que vazio pode ────────────────────────────────────────────────────
 *
 * Nem toda instalação reporta venda clique-para-WhatsApp, e gravar em branco
 * seria só ruído. Com os dois vazios o envio continua exatamente como antes —
 * e a recusa da Meta aparece na lista de pendências com a frase dela, que é o
 * estado atual do sistema para quem ainda não configurou.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { definirIdentidadeDaConversao } from "@/app/actions/settings/definirIdentidadeDaConversao";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

const ERRO: Record<string, string> = {
  validation_failed: "Check the fields: some value is not in the expected format.",
  unauthenticated: "Your session expired. Sign in again.",
  forbidden_tenant: "You're not in any active organization.",
  forbidden_role: "Only an organization admin can change this connection.",
  mfa_required: "Confirm your second factor to save this change.",
  erro_ao_gravar: "Couldn't save right now. Try again in a moment.",
};

export function IdentidadeDaConversao({
  pageId,
  whatsappBusinessAccountId,
  idioma,
}: {
  pageId: string | null;
  whatsappBusinessAccountId: string | null;
  idioma: Idioma;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  const router = useRouter();
  const [pagina, setPagina] = useState(pageId ?? "");
  const [waba, setWaba] = useState(whatsappBusinessAccountId ?? "");
  const [isPending, startTransition] = useTransition();

  function salvar(evento: React.FormEvent) {
    evento.preventDefault();
    startTransition(async () => {
      const r = await definirIdentidadeDaConversao({
        page_id: pagina.trim(),
        whatsapp_business_account_id: waba.trim(),
      });
      if (r.ok) {
        toast.success(t("Identity saved."));
        router.refresh();
        return;
      }
      toast.error(t(ERRO[r.error] ?? "I couldn't save right now."));
    });
  }

  return (
    <Card className="p-6">
      <form onSubmit={salvar} className="flex flex-col gap-5">
        <div className="flex flex-col gap-1">
          <h3 className="text-sm font-semibold">
            {t("Page and WhatsApp Business account for click-to-WhatsApp sales")}
          </h3>
          <p className="max-w-2xl text-xs text-muted-foreground">
            {t(
              "When the sale comes from a click-to-WhatsApp ad, Meta requires the Page ID or the WhatsApp Business account ID along with the event. Without either one, it rejects the sale and the reason appears in the pending list. Fill in whichever is linked to your dataset.",
            )}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="meta_page_id">{t("Page ID")}</Label>
          <Input
            id="meta_page_id"
            inputMode="numeric"
            value={pagina}
            onChange={(e) => setPagina(e.target.value)}
            placeholder="123456789012345"
          />
          <p className="text-xs text-muted-foreground">
            {t("Numbers only. It's the ID of the Facebook page that opens the ad's conversation.")}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="meta_waba_id">{t("WhatsApp Business account ID")}</Label>
          <Input
            id="meta_waba_id"
            inputMode="numeric"
            value={waba}
            onChange={(e) => setWaba(e.target.value)}
            placeholder="104987654321098"
          />
          <p className="text-xs text-muted-foreground">
            {t(
              "Numbers only. Use it when there's no page to provide: Meta accepts one or the other, not both together.",
            )}
          </p>
        </div>

        <div>
          <Button type="submit" disabled={isPending}>
            {isPending ? t("Saving…") : t("Save")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
