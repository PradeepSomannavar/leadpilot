"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { ContadorDaFila } from "@/components/shell/ContadorDaFila";
import { ContadorDeCasos } from "@/components/shell/ContadorDeCasos";
import { GavetaDeNavegacao } from "@/components/shell/MobileSidebar";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { sidebarGroups, type NavDestination } from "@/lib/navigation/registry";
import { usePecaDoRodape, type PecaDoRodape } from "@/lib/ui/rodape-ocupado";
import { usePrefetchPorIntencao } from "@/hooks/navigation/prefetchPorIntencao";
import { cn } from "@/lib/utils";

/**
 * O que a barra OCUPA no rodapé, para a casca descontar (contrato em
 * `lib/ui/rodape-ocupado.tsx`, issue #1305).
 */
export const BARRA_INFERIOR: PecaDoRodape = {
  dono: "components/shell/BarraInferior.tsx",
  distancia: 0,
  altura: 0,
};

/** A ordem de preferência das abas — e por que ela é uma lista, não um filtro. */
const PREFERIDAS = [
  "/app/inbox",
  "/app/kanban",
  "/app/agenda",
  "/app/metrics",
  "/app/contacts",
  "/app/ai/cases",
] as const;

const VAGAS = 4;

/** Barra de abas do rodapé no celular. */
export function BarraInferior() {
  // Mesma régua da barra lateral (#3170): as cinco abas não prefetcham sozinhas,
  // só quando o dedo/ponteiro chega nelas.
  const intencao = usePrefetchPorIntencao();
  const t = useT();
  const pathname = usePathname();
  const { user, activeOrg } = useAuth();
  const ancora = usePecaDoRodape(BARRA_INFERIOR);

  const visiveis = new Map<string, NavDestination>();
  for (const { items } of sidebarGroups(
    user.is_platform_admin && !user.support,
    activeOrg?.role ?? null,
    activeOrg?.interface_settings,
    activeOrg?.modulos_ligados ?? [],
    activeOrg?.capacidades_ligadas ?? [],
  )) {
    for (const item of items) visiveis.set(item.href, item);
  }

  const abas = PREFERIDAS.map((href) => visiveis.get(href))
    .filter((d): d is NavDestination => d !== undefined)
    .slice(0, VAGAS);

  // Sem nenhuma aba não há barra: um rodapé com só o "Mais" ocuparia altura da
  // tela para repetir o hambúrguer que já está na barra de cima.
  if (abas.length === 0) return null;

  return (
    <nav
      ref={ancora}
      aria-label={t("Quick navigation")}
      // Âncora de medição para `tests/e2e/celular-cabe-na-tela.spec.ts`, no
      // padrão `data-*` que o quadro do funil já usa (`data-quadro-do-funil` …
      data-barra-inferior
      // A distância até o fundo vem do contrato, não de um `bottom-0` escrito
      // aqui: é o mesmo número que a casca desconta (issue #1305).
      style={{ bottom: BARRA_INFERIOR.distancia }}
      /*
       * `pb-[env(safe-area-inset-bottom)]`: a barra encosta na borda de baixo, e
       * no iOS em tela cheia os últimos ~34px dali são do indicador de home.
       */
      className="ds-surge fixed inset-x-0 z-40 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur md:hidden"
    >
      <ul className="flex items-stretch justify-around py-1">
        {abas.map((aba) => {
          const Icone = aba.icon;
          // `startsWith` e não igualdade: em `/app/inbox/[id]` a aba Inbox
          // continua sendo onde a pessoa está.
          const aqui = pathname === aba.href || pathname.startsWith(`${aba.href}/`);
          return (
            <li key={aba.href} className="flex min-w-0 flex-1">
              <Link
                href={aba.href}
                {...intencao(aba.href)}
                aria-current={aqui ? "page" : undefined}
                className={cn(
                  "relative flex min-h-11 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-md px-1 py-1",
                  "transition-[color,background-color] duration-fast",
                  aqui ? "text-accent" : "text-muted-foreground",
                )}
              >
                <Icone size={22} weight={aqui ? "fill" : "regular"} aria-hidden />
                <span className="w-full truncate text-center text-[10px] leading-tight">
                  {t(aba.label)}
                </span>
                {/*
                  `compacto` desenha o contador como um PONTO de 8px absoluto, em
                  vez do número ao lado do rótulo. Numa aba de ~70px o número não
                  caberia junto do texto, e o ponto é o que um app nativo mostra:
                  "tem coisa aqui", sem pedir leitura. O rótulo acessível com a
                  contagem exata continua no `aria-label` do próprio contador.
                */}
                {aba.contador === "fila" && <ContadorDaFila compacto />}
                {aba.contador === "casos" && <ContadorDeCasos compacto />}
              </Link>
            </li>
          );
        })}
        {/*
          A quinta vaga é a gaveta com o inventário completo. O botão dela mora
          dentro da própria `GavetaDeNavegacao`, e não aqui: o gate
          `tests/unit/controle-decorativo.test.ts` só aceita botão sem `onClick`
          quando ele está IMEDIATAMENTE dentro de um gatilho `asChild` — e ele
          mede isso pelas duas linhas anteriores. Passar o botão por prop daqui
          o faria acusar um botão correto. O porquê está em `MobileSidebar.tsx`.
        */}
        <li className="flex min-w-0 flex-1">
          <GavetaDeNavegacao comoAba />
        </li>
      </ul>
    </nav>
  );
}
