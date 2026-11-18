import Link from "next/link";

import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { requireAuth } from "@/lib/auth/server";
import { traduzir } from "@/lib/i18n/dicionario";
import { Card } from "@/components/ui/card";
import { vapidPronto } from "@/lib/notifications/vapid";
import { NotificationPrefsClient } from "./_client";
import { PushProntoNesteEndereco } from "./_push-neste-endereco";
import { TaskReminderPrefs } from "./_tarefas";
import { SonsDosAvisos } from "./_sons";
import { ConteudoNaTelaBloqueada } from "./_tela-bloqueada";

export const dynamic = "force-dynamic";

/**
 * A TELA PRECISA SABER O QUE ESTA INSTALAÇÃO CONSEGUE FAZER.
 *
 * O backend sempre soube: `GET /api/v1/notifications/push` devolve
 * `enabled: false` sem o par VAPID, e o `PUT` recusa com 503 «Web Push não
 * configurado nesta instalação». Quem não perguntava era esta página.
 *
 * O efeito, num primeiro deploy — que é o estado em que NENHUMA instalação tem
 * as chaves —, era o pior tipo de silêncio:
 *
 *  1. a página afirmava «Push (Chrome) já funcionam» de forma incondicional;
 *  2. a pessoa ligava o interruptor de Push e o navegador pedia permissão —
 *     um incômodo real, cobrado do usuário;
 *  3. ela concedia, e `syncPushSubscription()` fazia `return` em silêncio
 *     (`if (!cfg?.data?.enabled || !publicKey) return`);
 *  4. o interruptor ficava ligado, sem nada avisando que a metade que ela
 *     queria — ser avisada com a aba FECHADA — não ia acontecer.
 *
 * E não havia, em lugar nenhum do produto, como descobrir que faltavam duas
 * variáveis no `.env`. Informação que existe no servidor e não chega a quem
 * decide é o mesmo que informação ausente.
 *
 * ⚠️ O INTERRUPTOR CONTINUA LIGÁVEL DE PROPÓSITO, e isto não é descuido: sem
 * VAPID o aviso na bandeja AINDA funciona enquanto a aba está aberta — é
 * `lib/notifications/emit.ts` (pelo service worker ou por `new Notification()`),
 * que não depende de inscrição nenhuma. Desabilitar o controle tiraria capacidade que a
 * instalação tem. O que faltava era dizer a verdade sobre a metade que ela
 * não tem, e como consegui-la.
 *
 * Server component de propósito: `vapidPronto()` é lido no servidor, então a
 * primeira pintura já sai correta — sem fetch, sem estado intermediário em que
 * a tela promete o que não cumpre.
 */
export default async function NotificationsPage() {
  const user = await requireAuth();
  // `t` local em vez do hook: esta página é componente de SERVIDOR, e lá o
  // idioma vem resolvido em `user.idioma` (a cadeia pessoa → organização →
  // padrão vive em `lib/auth/server.ts`), sem reler o `locale` cru.
  const idioma = user.idioma;
  const t = (texto: string) => traduzir(texto, idioma);
  const pushPronto = vapidPronto();

  return (
    <div className="flex h-full flex-col gap-6 p-6">
      <CabecalhoDaSubTela titulo={t("Notifications")} idioma={idioma}>
        <p className="text-sm text-muted-foreground">{t("Channels and categories.")}</p>
        <Link
          href="/app/settings/aplicativo"
          data-testid="link-app-no-celular"
          className="inline-flex min-h-11 items-center text-sm font-medium text-accent underline-offset-4 hover:underline"
        >
          {t("Receive on your phone: install the app")}
        </Link>
      </CabecalhoDaSubTela>

      {pushPronto ? (
        // O par é a metade do servidor; a do navegador (https) só o cliente vê.
        <PushProntoNesteEndereco />
      ) : (
        <Card
          data-testid="push-status-faltando-chaves"
          className="border-amber-500/40 bg-amber-50/40 p-4 text-sm dark:bg-amber-900/10"
        >
          <p className="font-medium">
            {t("In this installation, notifications only appear with the site open.")}
          </p>
          <p className="mt-2 text-muted-foreground">
            {/* ⚠️ Sem o nome do produto aqui, e não por estilo: a instalação é
                white-label e `tests/unit/branding.test.ts` varre `app/` atrás de
                marca escrita à mão. «o site» diz a mesma coisa e serve a quem
                revende o sistema com a marca dele. */}
            {t(
              "Turning on Push below already makes the notification appear in the system tray while you have the site open in a tab. To also receive it with the tab closed, whoever administers the server needs to run the installation update: it creates the missing key pair by itself, only once, even when there is no new version:",
            )}
          </p>
          <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-2 text-xs">
            <code>bash hostgator-setup-kit/update.sh</code>
          </pre>
          <p className="mt-2 text-muted-foreground">
            {t("On a server set up without the installation kit, generate the pair once:")}
          </p>
          <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-2 text-xs">
            <code>npx web-push generate-vapid-keys</code>
          </pre>
          <p className="mt-2 text-muted-foreground">
            {t("The result goes in the file")} <code>.env</code>, {t("in")}{" "}
            <code>VAPID_PUBLIC_KEY</code> {t("and")} <code>VAPID_PRIVATE_KEY</code>.{" "}
            {t("Don't replace a pair that already exists: replacing it turns off notifications on every device already subscribed.")}{" "}
            {t("Email isn't available yet.")}
          </p>
        </Card>
      )}

      <ConteudoNaTelaBloqueada />

      <NotificationPrefsClient />

      {/* O card PRÓPRIO dos lembretes de tarefa (#2529), e não mais linhas na
          tabela acima: a tabela decide o que a aba ABERTA faz, e este aviso
          nasce num cron com o site fechado — a escolha mora no servidor, por
          pessoa, e misturar os dois na mesma tabela prometeria o que não
          cumpriria. */}
      <TaskReminderPrefs />

      <SonsDosAvisos />
    </div>
  );
}
