import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { goToMfaChallenge } from "@/lib/auth/ir-ao-desafio-de-mfa";

import { UpdatePanel } from "./UpdatePanel";
import type { SystemVersion } from "@/hooks/system/useSystemVersion";

const dadosVersao = vi.hoisted(() => ({ atual: null as SystemVersion | null }));

vi.mock("@/hooks/system/useSystemVersion", () => ({
  useSystemVersion: () => ({ data: dadosVersao.atual, isError: false }),
}));
vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn(), get: vi.fn() } }));
vi.mock("@/lib/auth/ir-ao-desafio-de-mfa", () => ({ goToMfaChallenge: vi.fn() }));

function renderTela(dados: SystemVersion) {
  dadosVersao.atual = dados;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <UpdatePanel />
    </QueryClientProvider>,
  );
}

const CHANGELOG_LONGO: SystemVersion = {
  current_version: "1.0.0",
  is_owner: true,
  latest_version: "1.5.0",
  update_available: true,
  agent_online: true,
  notes: {
    requires_attention: [],
    complete: true,
    sections: Array.from({ length: 8 }, (_, i) => ({
      version: `1.${5 - i}.0`,
      body: `Corpo bem longo da versão 1.${5 - i}.0. `.repeat(20),
    })),
  },
  run: null,
};

describe("update screen — the button is not hidden behind the changelog", () => {
  it("'Atualizar agora' appears BEFORE 'O que muda', even with a long changelog", () => {
    renderTela(CHANGELOG_LONGO);

    const botao = screen.getByRole("button", { name: "Update now" });
    const changelog = screen.getByText("What changes");

    expect(
      Boolean(botao.compareDocumentPosition(changelog) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
  });

  it("the 'Requer atenção' warning stays BEFORE the button — it informs the decision to click", () => {
    renderTela({
      ...CHANGELOG_LONGO,
      notes: {
        ...CHANGELOG_LONGO.notes!,
        requires_attention: [{ version: "1.4.0", texto: "Rode o comando de migração antes." }],
      },
    });

    const aviso = screen.getByText("Requires attention", { exact: false });
    const botao = screen.getByRole("button", { name: "Update now" });

    expect(Boolean(aviso.compareDocumentPosition(botao) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true,
    );
  });

  it("the incomplete-history warning stays BEFORE the button — 'Requer atenção' may be missing items", () => {
    renderTela({
      ...CHANGELOG_LONGO,
      notes: { ...CHANGELOG_LONGO.notes!, complete: false },
    });

    const aviso = screen.getByText("This history starts at version", { exact: false });
    const botao = screen.getByRole("button", { name: "Update now" });

    expect(Boolean(aviso.compareDocumentPosition(botao) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true,
    );
  });
});

describe("update screen — the 'sem SMTP' warning", () => {
  const SEM_SMTP: SystemVersion = {
    current_version: "1.0.0",
    is_owner: true,
    latest_version: "1.0.0",
    update_available: false,
    agent_online: true,
    smtp_configured: false,
    notes: null,
    run: null,
  };

  it("⭐ without SMTP: the warning appears, explains what cannot be sent and where to configure it", () => {
    renderTela(SEM_SMTP);

    expect(screen.getByTestId("aviso-sem-smtp")).toBeInTheDocument();
    expect(screen.getByText("No SMTP configured", { exact: false })).toBeInTheDocument();
    expect(
      screen.getByText(/Set up the email server in \/admin\/email and, on the server, run bash hostgator-setup-kit\/update\.sh — that's what brings SMTP to the login service\./),
    ).toBeInTheDocument();
    // O SMTP de /admin/email só chega ao serviço de login pelo update.sh
    // (`sincronizar_smtp_do_gotrue`); sem o passo, o aviso some e o e-mail segue sem sair.
    expect(screen.getByTestId("aviso-sem-smtp").textContent).toMatch(/update\.sh/);
    // Sem SMTP, convite e LGPD ainda saem pela Resend (lib/email/roteador.ts):
    // o aviso fala do serviço de login, nunca de "nenhum e-mail".
    expect(screen.getByTestId("aviso-sem-smtp").textContent).not.toMatch(/e-mail nenhum/);
  });

  it("the warning comes BEFORE the content — it belongs to the installation, not the update state", () => {
    renderTela(SEM_SMTP);

    const aviso = screen.getByTestId("aviso-sem-smtp");
    const conteudo = screen.getByText("It's the latest. There's nothing to do.");

    expect(
      Boolean(aviso.compareDocumentPosition(conteudo) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
  });

  it("persists through waiting: the owner sees the warning even while an update is running", () => {
    renderTela({
      ...SEM_SMTP,
      latest_version: "1.5.0",
      update_available: true,
      run: {
        id: "66666666-6666-4666-8666-666666666666",
        status: "dispatched",
        last_step: null,
        from_version: "1.0.0",
        to_version: "1.5.0",
        log_tail: "",
        dispatched_at: new Date().toISOString(),
      },
    });

    expect(screen.getByText("Request sent — waiting for the server to pick it up")).toBeInTheDocument();
    expect(screen.getByTestId("aviso-sem-smtp")).toBeInTheDocument();
  });

  it("⭐ CONTROL — WITH SMTP configured: no warning", () => {
    renderTela({ ...SEM_SMTP, smtp_configured: true });

    expect(screen.queryByTestId("aviso-sem-smtp")).toBeNull();
  });

  it("field absent (not the owner or not single-server): the screen makes no assertion", () => {
    const semCampo: SystemVersion = { ...SEM_SMTP };
    delete semCampo.smtp_configured;

    renderTela(semCampo);

    expect(screen.queryByTestId("aviso-sem-smtp")).toBeNull();
  });
});

function rodada(overrides: Partial<NonNullable<SystemVersion["run"]>> = {}): SystemVersion {
  return {
    current_version: "1.0.0",
    is_owner: true,
    latest_version: "1.1.0",
    update_available: false,
    agent_online: true,
    just_updated: true,
    notes: null,
    run: {
      id: "55555555-5555-4555-8555-555555555555",
      status: "success",
      last_step: "app",
      from_version: "1.0.0",
      to_version: "1.1.0",
      log_tail: "",
      rodada_do_banco: { disputa: true, retentativas: 1, passada: 2 },
      ...overrides,
    },
  };
}

describe("update screen — the run reports database contention", () => {
  it("finished with contention: the screen shows the summary in plain Portuguese", () => {
    renderTela(rodada());

    // Não é log cru nem código: é frase. Os números vêm do estado persistido.
    expect(
      screen.getByText(
        /The database was in contention with the live system: it took two passes and one retry/,
      ),
    ).toBeInTheDocument();
  });

  it("also says WHERE the details are — .update.log, previously the only place that knew", () => {
    renderTela(rodada());

    const ponteiro = screen.getByText(/\.update\.log/);
    expect(ponteiro.textContent).toContain("The detail of each run is in the .update.log file, in the project folder on the server.");
  });

  it("summary and pointer appear TOGETHER — pointing to the log without a summary would hide the problem behind the screen", () => {
    renderTela(rodada());

    const resumo = screen.getByText(/two passes/);
    const ponteiro = screen.getByText(/\.update\.log/);
    expect(
      Boolean(resumo.compareDocumentPosition(ponteiro) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
  });

  it("run measured WITHOUT contention: reports a single attempt and points to no log", () => {
    // O controle do issue: aviso sem motivo vira ruído, e quem para de ler o
    // ruído para de ler o aviso. Endereço de log é linha só quando há o que ler.
    renderTela(rodada({ rodada_do_banco: { disputa: false, retentativas: 0, passada: 1 } }));

    expect(screen.getByText(/The database updated in one go, on the first pass, without contention with the live system\./)).toBeInTheDocument();
    expect(screen.queryByText(/\.update\.log/)).not.toBeInTheDocument();
  });

  it("nobody measured the run: the screen stays silent — no summary or pointer", () => {
    renderTela(rodada({ rodada_do_banco: null }));

    expect(screen.queryByText(/contention with the live system/)).not.toBeInTheDocument();
    expect(screen.queryByText(/\.update\.log/)).not.toBeInTheDocument();
  });

  it("also in the outcome where the server rolled back: the person who clicked has the right to know", () => {
    renderTela({
      ...rodada({
        status: "failed_rolled_back",
        rodada_do_banco: { disputa: true, retentativas: 2, passada: 3 },
      }),
      just_updated: false,
      update_available: true,
    });

    expect(screen.getByText(/3 passes and 2 retries/)).toBeInTheDocument();
    expect(screen.getByText(/\.update\.log/)).toBeInTheDocument();
  });
});

describe("update screen — automatic rollback warning (#2757)", () => {
  const QUANDO = "2026-10-16T17:10:00.000Z";

  function volta(overrides: Partial<NonNullable<SystemVersion["run"]>> = {}): SystemVersion {
    return {
      current_version: "1.4.2",
      is_owner: true,
      latest_version: "1.5.0",
      update_available: true,
      agent_online: true,
      notes: null,
      run: {
        id: "77777777-7777-4777-8777-777777777777",
        status: "failed_rolled_back",
        last_step: "app",
        from_version: "1.4.2",
        to_version: "1.5.0",
        log_tail: "o site não respondeu em 2 healthchecks seguidos logo depois da atualização",
        finished_at: QUANDO,
        volta_automatica: true,
        ...overrides,
      },
    };
  }

  it("⭐ reports the rollback destination, time and reason — in plain language", () => {
    renderTela(volta());

    const aviso = screen.getByTestId("volta-automatica");
    const texto = aviso.textContent ?? "";
    // A hora é a do navegador de quem lê; o teste calcula a mesma, sem fixar fuso.
    const d = new Date(QUANDO);
    const hora = `${String(d.getHours()).padStart(2, "0")}h${String(d.getMinutes()).padStart(2, "0")}`;

    expect(texto).toContain("The system went back on its own to version");
    expect(texto).toContain("1.4.2");
    expect(texto).toContain("1.5.0");
    expect(texto).toContain(hora);
    expect(texto).toMatch(/, because the site didn't respond right after updating to version/);
    // O que a tela NÃO pode fazer: despejar o jargão do log em quem só quer saber o que houve.
    expect(texto).not.toMatch(/healthcheck|update\.sh|exit|rc=/);
  });

  it("without a time (legacy run, no finished_at): the warning invents no timestamp", () => {
    renderTela(volta({ finished_at: null }));

    const texto = screen.getByTestId("volta-automatica").textContent ?? "";
    expect(texto).toMatch(/The system went back on its own to version/);
    expect(texto).not.toMatch(/\d{2}h\d{2}/);
  });

  it("CONTROL — rollback requested through the screen: no 'sozinho' warning", () => {
    renderTela(volta({ volta_automatica: false }));

    expect(screen.queryByTestId("volta-automatica")).toBeNull();
    expect(
      screen.getByText("I rolled the system back to version", { exact: false }),
    ).toBeInTheDocument();
  });

  it("⭐ COMPLETED rollback offers no rollback button — its target is already the running version", () => {
    renderTela(volta());

    expect(screen.queryByRole("button", { name: "Go back to the previous version" })).toBeNull();
    expect(screen.getByText(/which is the one now live, and your data is intact\./)).toBeInTheDocument();
  });

  it("⭐ INCOMPLETE rollback keeps the button and stops claiming the version is running", () => {
    renderTela(volta({ status: "failed" }));

    expect(
      screen.getByRole("button", { name: "Go back to the previous version" }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/que é a que está no ar agora/)).toBeNull();
    expect(screen.getByText(/the system may be running version/)).toBeInTheDocument();
  });
});

describe("update screen — stale host snapshot (#3488)", () => {
  const ULTIMA_BATIDA = "2026-10-26T14:45:02.000Z";

  /** O estado exato de produção durante a janela das 4h15 de silêncio. */
  const RETRATO_VELHO: SystemVersion = {
    current_version: "1.89.0",
    is_owner: true,
    latest_version: "",
    update_available: false,
    has_known_release: true,
    compare_failed: false,
    // A válvula antiga: menos de 24h, então o agente ainda conta como "online".
    agent_online: true,
    agent_stale: true,
    agent_last_seen_at: ULTIMA_BATIDA,
    notes: null,
    run: null,
  };

  it("⭐ (a) stale snapshot does NOT say 'é a mais recente' — says it does not know", () => {
    renderTela(RETRATO_VELHO);

    expect(screen.queryByText("It's the latest. There's nothing to do.")).toBeNull();
    expect(screen.queryByText(/You're on version/)).toBeNull();

    expect(screen.getByText("I don't know if there's a new version")).toBeInTheDocument();
    expect(screen.getByText(/It's the one that checks whether a new version is out — so I can't say this is the latest\./)).toBeInTheDocument();
    // A idade da informação é dita, não escondida: a hora é a da última batida
    // que o retrato registrou (renderizada no fuso de quem lê).
    const d = new Date(ULTIMA_BATIDA);
    const hora = `${String(d.getHours()).padStart(2, "0")}h${String(d.getMinutes()).padStart(2, "0")}`;
    expect(screen.getByText(hora)).toBeInTheDocument();
    // O retrato antigo orienta conferir a conexão; ainda não é agente offline.
    expect(screen.queryByText(/hostgator-setup-kit\/update\.sh/)).toBeNull();
    expect(screen.getByText(/If it takes a while, check the server's internet connection or ask whoever looks after it for help\./)).toBeInTheDocument();
  });

  it("offline agent preserves the manual path, even with a stale snapshot", () => {
    renderTela({ ...RETRATO_VELHO, agent_online: false });

    expect(screen.getByText("Automatic update unavailable")).toBeInTheDocument();
    expect(screen.getByText(/hostgator-setup-kit\/update\.sh/)).toBeInTheDocument();
    expect(screen.queryByText("I don't know if there's a new version")).toBeNull();
  });

  it("⭐ (b) CONTROL — fresh snapshot MAY say 'é a mais recente'", () => {
    renderTela({ ...RETRATO_VELHO, agent_stale: false });

    expect(screen.getByText("It's the latest. There's nothing to do.")).toBeInTheDocument();
    expect(screen.queryByText("I don't know if there's a new version")).toBeNull();
  });

  it("(c) CONTROL — stale snapshot with a newly announced version keeps the button", () => {
    renderTela({
      ...RETRATO_VELHO,
      latest_version: "1.90.0",
      update_available: true,
    });

    expect(screen.getByRole("button", { name: "Update now" })).toBeInTheDocument();
    expect(screen.queryByText("I don't know if there's a new version")).toBeNull();
  });

  it("a stale snapshot still reports the installed version — just does not claim it is the latest", () => {
    renderTela(RETRATO_VELHO);

    expect(screen.getByText(/Installed version:/)).toBeInTheDocument();
  });
});

describe("update screen — rejection for a missing code leads to the challenge", () => {
  const SEM_CODIGO = new ApiError(403, "mfa_required", undefined, "req-1", "Confirme o código.");

  const FALHOU: SystemVersion = {
    current_version: "1.4.2",
    is_owner: true,
    latest_version: "1.5.0",
    update_available: true,
    agent_online: true,
    notes: null,
    run: {
      id: "88888888-8888-4888-8888-888888888888",
      status: "failed_rolled_back",
      last_step: "app",
      from_version: "1.4.2",
      to_version: "1.5.0",
      log_tail: "",
      finished_at: null,
      volta_automatica: false,
    },
  };

  function recusar(erro: ApiError) {
    vi.mocked(goToMfaChallenge).mockReset();
    vi.mocked(apiClient.post).mockReset();
    vi.mocked(apiClient.post).mockRejectedValue(erro);
  }

  it("⭐ 'Atualizar agora' rejected with mfa_required leads to the code", async () => {
    recusar(SEM_CODIGO);
    renderTela(CHANGELOG_LONGO);
    fireEvent.click(screen.getByRole("button", { name: "Update now" }));

    await waitFor(() => expect(goToMfaChallenge).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Não consegui iniciar a atualização", { exact: false })).toBeNull();
  });

  it("⭐ 'Voltar para a versão anterior' rejected with mfa_required leads to the code", async () => {
    recusar(SEM_CODIGO);
    renderTela(FALHOU);
    fireEvent.click(screen.getByRole("button", { name: "Go back to the previous version" }));

    await waitFor(() => expect(goToMfaChallenge).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Não consegui pedir a volta", { exact: false })).toBeNull();
  });

  it("CONTROL: another failure shows the sentence and stays on screen", async () => {
    recusar(new ApiError(500, "internal_error", undefined, "req-2", "boom"));
    renderTela(CHANGELOG_LONGO);
    fireEvent.click(screen.getByRole("button", { name: "Update now" }));

    await screen.findByText("Couldn't start the update.", { exact: false });
    expect(goToMfaChallenge).not.toHaveBeenCalled();
  });
});

describe("update screen — force button (#2756)", () => {
  function falha(overrides: Partial<NonNullable<SystemVersion["run"]>> = {}): SystemVersion {
    return {
      current_version: "1.5.0",
      identity: {
        status: "confirmed",
        base_version: "1.5.0",
        revision: "a".repeat(40),
        customized: false,
        confirmed_at: new Date().toISOString(),
      },
      force_update_supported: true,
      is_owner: true,
      latest_version: "1.5.0",
      update_available: true,
      agent_online: true,
      notes: null,
      run: {
        id: "99999999-9999-4999-9999-999999999999",
        status: "failed",
        last_step: "app",
        from_version: "1.4.2",
        to_version: "1.5.0",
        log_tail: "",
        finished_at: null,
        volta_automatica: false,
        ...overrides,
      },
    };
  }

  function semMfa() {
    vi.mocked(goToMfaChallenge).mockReset();
    vi.mocked(apiClient.post).mockReset();
  }

  it("⭐ failure state: 'Forçar atualização' stays BESIDE the copyable command", () => {
    renderTela(falha());

    const botao = screen.getByRole("button", { name: "Force update" });
    const comando = screen.getByText("bash hostgator-setup-kit/update.sh --to v1.4.2 --force");

    // "Junto": o botão vem ANTES do `<code>` no mesmo bloco — é o clique daquela
    // linha, não um atalho solto em outro canto da tela.
    expect(Boolean(botao.compareDocumentPosition(comando) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(
      true,
    );
    // E o botão de ATUALIZAR continua DESLIGADO aqui: sem força ele é o falso
    // sucesso descrito no doc de `Saida`.
    expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
  });

  it("⭐ clicking sends ONLY { force: true } — no path comes from the client", async () => {
    semMfa();
    vi.mocked(apiClient.post).mockResolvedValue({});
    renderTela(falha());

    fireEvent.click(screen.getByRole("button", { name: "Force update" }));

    await waitFor(() =>
      expect(apiClient.post).toHaveBeenCalledWith("/api/v1/system/update", { force: true }),
    );
    // O `--to` não viaja: quem o deriva é o servidor, a partir do run.
    expect(vi.mocked(apiClient.post).mock.calls[0]?.[1]).toEqual({ force: true });
  });

  it("outside a release: the command is plain `--force` and the button remains — the case where rollback refuses", () => {
    renderTela(falha({ from_version: "dev-abc1234" }));

    expect(screen.getByRole("button", { name: "Force update" })).toBeInTheDocument();
    expect(screen.getByText("bash hostgator-setup-kit/update.sh --force")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Go back to the previous version" })).toBeNull();
  });

  it("COMPLETED rollback also gets the force action — the command is the clickable way forward", () => {
    renderTela(falha({ status: "failed_rolled_back", volta_automatica: true }));

    expect(screen.getByRole("button", { name: "Force update" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Go back to the previous version" })).toBeNull();
  });

  it("CONTROL — normal state: no 'Forçar', just the usual 'Atualizar agora'", () => {
    renderTela(CHANGELOG_LONGO);

    expect(screen.queryByRole("button", { name: "Force update" })).toBeNull();
    expect(screen.getByRole("button", { name: "Update now" })).toBeInTheDocument();
    expect(screen.queryByText("bash hostgator-setup-kit/update.sh --force")).toBeNull();
  });

  it("⭐ 'Forçar atualização' rejected with mfa_required leads to the code", async () => {
    semMfa();
    vi.mocked(apiClient.post).mockRejectedValue(
      new ApiError(403, "mfa_required", undefined, "req-3", "Confirme o código."),
    );
    renderTela(falha());

    fireEvent.click(screen.getByRole("button", { name: "Force update" }));

    await waitFor(() => expect(goToMfaChallenge).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Não consegui iniciar a atualização", { exact: false })).toBeNull();
  });

  it("another failure shows the sentence ONCE — force does not repeat what 'Voltar' already says", async () => {
    semMfa();
    vi.mocked(apiClient.post).mockRejectedValue(
      new ApiError(500, "internal_error", undefined, "req-4", "boom"),
    );
    renderTela(falha());

    fireEvent.click(screen.getByRole("button", { name: "Force update" }));

    await screen.findByText("Couldn't start the update.", { exact: false });
    expect(
      screen.getAllByText("Couldn't start the update.", { exact: false }),
    ).toHaveLength(1);
    expect(goToMfaChallenge).not.toHaveBeenCalled();
  });
  it("a legacy agent is not promised a force action through the screen", () => {
    renderTela({ ...falha(), identity: undefined, force_update_supported: undefined });
    expect(screen.queryByRole("button", { name: "Force update" })).toBeNull();
    expect(
      screen.getByText("bash hostgator-setup-kit/update.sh --to v1.4.2 --force"),
    ).toBeInTheDocument();
  });

  it("without a confirmed host announcement, offers no force action", () => {
    renderTela({ ...falha(), force_update_supported: false });
    expect(screen.queryByRole("button", { name: "Force update" })).toBeNull();
  });

  it("customization gets no force action even with the capability announced", () => {
    const dados = falha();
    renderTela({
      ...dados,
      identity: { ...dados.identity!, customized: true },
      manual_reconciliation_required: true,
    });
    expect(screen.queryByRole("button", { name: "Force update" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Go back to the previous version" })).toBeNull();
  });
  it("an origin with a suffix uses the untagged command and offers no rollback to a nonexistent image", () => {
    renderTela(falha({ from_version: "1.4.2-dev" }));
    expect(screen.getByText("bash hostgator-setup-kit/update.sh --force")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Go back to the previous version" })).toBeNull();
  });

  it("modern identity preserves the automatic rollback destination, time and reason", () => {
    const quando = "2026-10-20T12:13:00.000Z";
    renderTela(
      falha({ status: "failed_rolled_back", volta_automatica: true, finished_at: quando }),
    );
    const texto = screen.getByTestId("volta-automatica").textContent ?? "";
    const d = new Date(quando);
    expect(texto).toContain("The system went back on its own to version");
    expect(texto).toContain("1.4.2");
    expect(texto).toContain("1.5.0");
    expect(texto).toContain(
      `${String(d.getHours()).padStart(2, "0")}h${String(d.getMinutes()).padStart(2, "0")}`,
    );
    expect(texto).toContain(", because the site didn't respond right after updating to version");
  });
});
