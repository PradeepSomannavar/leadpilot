import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import { Toaster } from "sonner";
import { coresDaBarraDoNavegador } from "@/lib/branding/barra-do-navegador";
import { MarcaDaInstalacaoProvider } from "@/lib/branding/contexto";
import { cssDaMarca } from "@/lib/branding/css";
import { iconeDaAba, sufixoDoIcone } from "@/lib/branding/icone";
import { folhaPersonalizadaDaInstalacao } from "@/lib/branding/folha-personalizada";
import { CABECALHO_SEM_CSS } from "@/lib/branding/sem-css-personalizado";
import {
  marcaDaInstalacao,
  motivoDoFallback,
  registrarEstadoDaMarca,
  type LinhaDaMarca,
} from "@/lib/branding/instalacao";
import { REGUA_DO_PRODUTO } from "@/lib/branding/regua-do-produto";
import {
  camadaDaInstalacao,
  camadaDoAmbiente,
  resolverMarca,
  type MarcaResolvida,
} from "@/lib/branding/resolve";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { ThemeProvider } from "@/lib/theme";
import { Providers } from "./providers";
import { PublicEnvScript } from "./public-env-script";
import { EstiloDoTemaDaPlataforma } from "./tema-da-plataforma";
import "./globals.css";

// Fontes versionadas em app/fonts/ (origem e licença no README de lá):
const atkinson = localFont({
  src: [
    {
      path: "./fonts/atkinson-hyperlegible-400-latin-latin-ext.woff2",
      weight: "400",
      style: "normal",
    },
    {
      path: "./fonts/atkinson-hyperlegible-700-latin-latin-ext.woff2",
      weight: "700",
      style: "normal",
    },
  ],
  display: "swap",
  variable: "--font-atkinson",
});

const plexMono = localFont({
  src: [
    { path: "./fonts/ibm-plex-mono-400-latin-latin-ext.woff2", weight: "400", style: "normal" },
    { path: "./fonts/ibm-plex-mono-500-latin-latin-ext.woff2", weight: "500", style: "normal" },
  ],
  display: "swap",
  variable: "--font-mono",
});

/** A pilha de camadas da marca da instalação: BANCO acima, `.env` embaixo. */
async function marcaResolvida(): Promise<{
  /** A linha crua — só `EstiloDaMarca` precisa dela, para gravar o estado. */
  readonly linha: LinhaDaMarca | null;
  readonly marca: MarcaResolvida;
}> {
  const linha = await marcaDaInstalacao();
  const marca = resolverMarca([camadaDaInstalacao(linha), camadaDoAmbiente(env)], REGUA_DO_PRODUTO);
  return { linha, marca };
}

/** Metadata dinâmica (não `export const metadata`) para a marca ser lida em RUNTIME. */
export async function generateMetadata(): Promise<Metadata> {
  const { linha, marca } = await marcaResolvida();
  const { name } = marca;
  return {
    title: {
      default: `${name} — WhatsApp support and sales with AI agents`,
      template: `%s · ${name}`,
    },
    description:
      "Bring WhatsApp support into a single pipeline. AI agents handle what can be handled and pass what matters to the human team — with everything recorded. Multi-tenant, privacy-first, built for real sales operations.",
    applicationName: name,
    authors: [{ name }],
    keywords: ["CRM", "atendimento", "WhatsApp", "IA conversacional", "LGPD", "multi-tenant"],
    robots: { index: false, follow: false },
    // Sem esta linha o navegador pede `/favicon.ico`, que não existe:
    icons: {
      icon: iconeDaAba(linha?.favicon_path),
      apple: `/app-icon/180${sufixoDoIcone(linha?.favicon_path)}`,
    },
    appleWebApp: { capable: true, title: name, statusBarStyle: "default" },
  };
}

/** A cor da barra do navegador sai da RÉGUA, não de dois hexes redigitados aqui. */
export const viewport: Viewport = {
  themeColor: coresDaBarraDoNavegador(REGUA_DO_PRODUTO),
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

// Inline FOUC-prevention. Conteúdo é string literal estática (zero input do usuário),
// portanto seguro. Lê localStorage + prefers-color-scheme antes do primeiro paint.
const THEME_INIT_SCRIPT = `(function(){try{var s=localStorage.getItem('deskcomm-theme');var d=window.matchMedia('(prefers-color-scheme: dark)').matches;var r=(s==='dark'||s==='light')?s:((s==='system'||!s)&&d?'dark':'light');document.documentElement.setAttribute('data-theme',r);}catch(e){document.documentElement.setAttribute('data-theme','light');}})();`;

/**
 * Motivos já registrados neste processo. `EstiloDaMarca` roda em TODA
 * requisição e os motivos são os mesmos até alguém mudar o `.env` — repetir o …
 */
const motivosRegistrados = new Set<string>();

/** A cor da instalação, injetada como CSS no `<head>`. */
async function EstiloDaMarca() {
  // `await headers()` força render dinâmico, pelo mesmo motivo do
  // `<PublicEnvScript/>`:
  await headers();
  const { linha, marca } = await marcaResolvida();
  const { css, motivos } = cssDaMarca(marca.cor);

  // O ESTADO da recusa vai para o banco, não só para o log. Sem isto, o degrade
  // ("o produto ficou com a cor dele") é indistinguível de "a feature nunca foi …
  void registrarEstadoDaMarca(linha, motivoDoFallback([...marca.motivos, ...motivos]));

  const avisos = [
    ...marca.motivos.map((m) => ({
      codigo: m.codigo,
      origem: m.origem,
      tema: m.tema,
      alvo: m.alvo,
      detalhe: m.detalhe,
    })),
    ...motivos.map((m) => ({
      codigo: m.codigo,
      origem: "css",
      tema: null,
      alvo: m.alvo,
      detalhe: m.detalhe,
    })),
  ];
  for (const aviso of avisos) {
    const chave = `${aviso.codigo}|${aviso.tema ?? ""}|${aviso.alvo ?? ""}`;
    if (motivosRegistrados.has(chave)) continue;
    motivosRegistrados.add(chave);
    logger.warn("marca da instalação: a cor configurada não foi aplicada como está", aviso);
  }

  // `null` sem motivo é o caso de fábrica (nenhuma cor configurada): não há o
  // que injetar, e o produto fica com a cor dele.
  if (!css) return null;
  // Conteúdo derivado do `.env` do servidor e já passado pela allowlist de forma
  // de `lib/branding/css.ts`, que recusa `<` e devolve `null` em vez de string …
  return <style id="marca-instalacao" dangerouslySetInnerHTML={{ __html: css }} />;
}

/**
 * CSS visual, escopado e validado do administrador da instalação. `?sem_css=1`
 * desliga a folha para quem pediu (ver `lib/branding/sem-css-personalizado.ts`).
 */
async function EstiloCssPersonalizado() {
  const desligada = (await headers()).get(CABECALHO_SEM_CSS) === "1";
  const css = await folhaPersonalizadaDaInstalacao(desligada);
  if (!css) return null;
  return <style id="marca-css-personalizado" dangerouslySetInnerHTML={{ __html: css }} />;
}

/** A marca que atravessa para o NAVEGADOR — a MESMA pilha da aba e do CSS. */
async function MarcaNoNavegador() {
  const { marca } = await marcaResolvida();
  return <PublicEnvScript marca={{ name: marca.name, logoUrl: marca.logoUrl }} />;
}

/** A marca que os CLIENT COMPONENTS leem — a MESMA pilha, entregue por prop. */
async function MarcaDosClientComponents({ children }: { children: React.ReactNode }) {
  const { marca } = await marcaResolvida();
  // Só os três campos de `Branding`: `marca` carrega junto `cor`, `origens` e
  // `motivos`, que são diagnóstico do servidor e não têm leitor no navegador …
  return (
    <MarcaDaInstalacaoProvider
      marca={{
        name: marca.name,
        logoUrl: marca.logoUrl,
        logoDarkUrl: marca.logoDarkUrl,
        initial: marca.initial,
      }}
    >
      {children}
    </MarcaDaInstalacaoProvider>
  );
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="pt-BR"
      data-theme="light"
      suppressHydrationWarning
      className={`${atkinson.variable} ${plexMono.variable}`}
    >
      <head>
        {/* Primeiro de tudo: a cor da instalação, antes do CSS e do script de tema. */}
        <EstiloDaMarca />
        {/* O tema da plataforma (#3790) entre a marca e o CSS personalizado: a
            marca dá a cor de ação, o tema as superfícies, e o CSS do operador
            fala por último. Ver `app/tema-da-plataforma.tsx`. */}
        <EstiloDoTemaDaPlataforma />
        <EstiloCssPersonalizado />
        {/* Config pública do Supabase + marca resolvida, em runtime (imagem
            genérica self-host). */}
        <MarcaNoNavegador />
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      {/*
        `min-h-dvh` e não `min-h-screen`: `100vh` é a janela com a barra de
        endereço do navegador móvel RECOLHIDA, e esse valor nunca é corrigido.
        Com a barra visível — o estado em que toda página abre — o `<body>` mede
        mais que a janela e o documento nasce rolável sem ter conteúdo para
        rolar: um puxão de ~60px que não leva a nada, na primeira interação de
        quem abre o produto no celular. Princípio 2 de
        `docs/design-system/screen-flow/07-responsive-strategy.md`.
      */}
      <body className="min-h-dvh bg-bg font-sans text-text antialiased">
        <Providers>
          <MarcaDosClientComponents>
            <ThemeProvider>{children}</ThemeProvider>
          </MarcaDosClientComponents>
          {/*
            O AVISO VAI PARA BAIXO, e isto foi medido na tela.

            Com `position="top-right"` o sonner usa largura CHEIA abaixo de
            600px (regra dele, não nossa) — então no celular o aviso virava uma
            faixa colada no topo, **cobrindo a barra de navegação inteira**:
            hambúrguer, organização, busca e sino sumiam atrás dele. Visto em
            360px na agenda, com um aviso de quatro linhas.

            `position` é prop, não CSS: não dá para torná-la responsiva sem
            decidir layout em JavaScript, que é o que a casa recusa (pisca na
            hidratação). E a estratégia responsiva já pedia baixo nos DOIS
            tamanhos — "Desktop: bottom-right; Mobile: bottom-center,
            full-width com `safe-area-inset-bottom`". O código é que discordava.

            ⚠️ Isto muda o desktop também: o aviso passa do canto superior
            direito para o inferior direito.

            `mobileOffset` sobe o aviso acima do que o rodapé já ocupa — a barra
            de abas do celular (`components/shell/BarraInferior.tsx`) mora
            exatamente onde o aviso cairia. O número vem do contrato
            (`--rodape-ocupado`), não de uma constante aqui: é a mesma variável
            que o `<main>` desconta, então os dois nunca discordam. Quando não
            há barra, o `max()` cai na área segura do iOS (ou nos 8px).
          */}
          <Toaster
            position="bottom-right"
            richColors
            closeButton
            duration={4000}
            mobileOffset={{
              bottom:
                "calc(0.5rem + max(0.5rem, env(safe-area-inset-bottom, 0px), var(--rodape-ocupado, 0px)))",
              left: "0.75rem",
              right: "0.75rem",
            }}
          />
        </Providers>
      </body>
    </html>
  );
}
