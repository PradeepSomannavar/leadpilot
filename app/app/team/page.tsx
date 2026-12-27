import type { Metadata } from "next";
import Link from "next/link";

import { canCreateUserWithPassword } from "@/lib/auth/create-person-with-password";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { translate } from "@/lib/i18n/dicionario";
import { ROLE_RANK } from "@/lib/auth/types";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TeamMembersClient } from "./_components/TeamMembersClient";
import { TeamInvitesClient } from "./_components/TeamInvitesClient";
import { AttendantsClient } from "./_components/AttendantsClient";
import { SectorsClient } from "./_components/SectorsClient";
import { isUsableTimeZone } from "@/lib/time/time-zones";
import { isModuleEnabled } from "@/lib/installation/modules";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Team" };

/** As abas são endereçáveis, e isso não é conveniência. */
const ABAS: Record<string, string> = { membros: "members", atendimento: "attendants" };

export default async function TeamPage({
  searchParams,
}: {
  searchParams: Promise<{ aba?: string }>;
}) {
  const { aba } = await searchParams;
  const user = await requireAuth();
  // Setores são módulo opcional da instalação (doc 213): desligado, a aba, o
  // endereço `?aba=setores` e a coluna da aba Atendimento somem juntos.
  const setoresLigado = await isModuleEnabled(createAdminClient(), "setores");
  const abas = setoresLigado ? { ...ABAS, setores: "sectors" } : ABAS;
  // Valor desconhecido cai na aba padrão em vez de deixar as duas fechadas —
  // link velho ou digitado errado não pode devolver uma tela sem conteúdo.
  const abaInicial = abas[aba ?? ""] ?? "members";
  // `t` local em vez do hook: esta página é componente de SERVIDOR, e lá o
  // idioma vem resolvido em `user.idioma` (a cadeia pessoa → organização → …
  const t = (texto: string) => translate(texto, user.idioma);
  const activeOrg = await resolveActiveOrg(user);
  const isAdmin = !!activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.admin;
  const isManager = !!activeOrg && ROLE_RANK[activeOrg.role] >= ROLE_RANK.manager;
  // A porta de "criar com senha" só aparece onde a rota aceitaria (doc 310 A).
  const criaComSenha = isAdmin && (await canCreateUserWithPassword(user, createAdminClient()));

  return (
    <div className="flex h-full flex-col gap-6 md:p-6">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{t("Team")}</h1>
          <p className="text-sm text-muted-foreground">
            {t("Manage members, roles, and support for the tenant.")}
          </p>
        </div>
        {isAdmin ? (
          // DUAS portas para a mesma pergunta ("quem entra na equipe"), lado a
          // lado e com peso diferente: convidar é o caminho de sempre;
          <div className="flex shrink-0 flex-wrap gap-2">
            {criaComSenha ? (
              <Button asChild variant="outline">
                <Link href="/app/team/novo">{t("Create user with password")}</Link>
              </Button>
            ) : null}
            <Button asChild>
              <Link href="/app/team/invite">{t("Invite members")}</Link>
            </Button>
          </div>
        ) : null}
      </header>

      <Tabs defaultValue={abaInicial} className="flex flex-1 flex-col">
        <TabsList>
          <TabsTrigger value="members">{t("Members")}</TabsTrigger>
          <TabsTrigger value="attendants">{t("Support")}</TabsTrigger>
          {setoresLigado ? (
            <TabsTrigger value="sectors">{t("Sectors")}</TabsTrigger>
          ) : null}
        </TabsList>
        <TabsContent value="members" className="mt-4 flex flex-col gap-8">
          {/*
            Ler a equipe é de gerente em diante (spec 13 §4; `GET /api/v1/team` faz
            `requireRole("manager")`). A página é aberta a todos — setores e a aba de
            atendimento valem para qualquer membro —, então quem atende ou só lê
            caía aqui num "Erro ao carregar membros." em vermelho. A recusa diz o
            que fazer, como a da aba de atendimento.
          */}
          {isManager ? (
            <TeamMembersClient currentUserId={user.id} canManage={isAdmin} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {t(
                "The member list and roles are handled by managers and administrators. To change your role or invite someone to the team, talk to whoever manages the company.",
              )}
            </p>
          )}
          {/*
            Convites pendentes vivem AQUI, na mesma aba de quem já entrou —
            antes só apareciam numa lista efêmera dentro do modal "Convidar
            membros", que sumia ao fechar. Manager+ vê; só admin reenvia/revoga
            (as rotas são admin-only). Ver `docs/testing/user-journey-map.md`.
          */}
          {isManager ? <TeamInvitesClient canManage={isAdmin} /> : null}
        </TabsContent>
        <TabsContent value="attendants" className="mt-4">
          {isManager ? (
            <AttendantsClient
              canManage={isManager}
              organizationTimezone={isUsableTimeZone(activeOrg?.timezone)}
              setoresLigado={setoresLigado}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              {/*
                A recusa DIZ O QUE FAZER, e isso passou a importar porque a Agenda
                agora manda gente para cá: o aviso "você ainda não publicou seus
                horários" aponta para esta aba. Quem atende sem ser gerente chega
                aqui pelo link e, antes, só lia a regra — um beco novo, criado pelo
                próprio conserto do beco anterior.

                O buraco de VERDADE continua aberto e está escrito de propósito: a
                rota `PATCH /api/v1/attendants/availability/[user_id]` autoriza a
                pessoa a mudar a PRÓPRIA jornada (`isSelf`), e não há tela para
                isso. Enquanto não houver, pedir a um gerente é o caminho real.
              */}
              {t(
                "Only managers and admins can edit the team's business hours. To publish yours, ask a manager to open this tab and use the “Edit hours” button next to your name.",
              )}
            </p>
          )}
        </TabsContent>
        {setoresLigado ? (
          <TabsContent value="sectors" className="mt-4">
            {/* Qualquer membro lê os setores; só manager+ cadastra
                (as rotas de escrita exigem manager). */}
            <SectorsClient canManage={isManager} setoresLigado={setoresLigado} />
          </TabsContent>
        ) : null}
      </Tabs>
    </div>
  );
}
