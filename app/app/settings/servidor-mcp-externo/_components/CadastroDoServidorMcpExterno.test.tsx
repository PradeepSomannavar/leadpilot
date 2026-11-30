import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/settings/definirServidorMcpExterno", () => ({
  definirServidorMcpExterno: vi.fn(),
}));
vi.mock("@/app/actions/settings/listarFerramentasMcpExternas", () => ({
  listarFerramentasMcpExternas: vi.fn(),
}));
// O dicionário de verdade fica de fora: o que se mede é o literal da tela, e a
// tradução tem guarda própria (`tests/unit/i18n-espanhol-cobre-a-tela.test.ts`).
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/lib/auth/ir-ao-desafio-de-mfa", () => ({ irAoDesafioDeMfa: vi.fn() }));

import { definirServidorMcpExterno } from "@/app/actions/settings/definirServidorMcpExterno";
import { listarFerramentasMcpExternas } from "@/app/actions/settings/listarFerramentasMcpExternas";
import { irAoDesafioDeMfa } from "@/lib/auth/ir-ao-desafio-de-mfa";

import { CadastroDoServidorMcpExterno } from "./CadastroDoServidorMcpExterno";

const ENDERECO = "https://erp.loja/mcp";
const CHAVE = "segredo-do-erp-abcd";
/** A lista de escrita liberada (#4445) da conexão compartilhada: vai no salvar. */
const LIBERADAS_CONEXAO = "criar_titulo";
/** O de sempre: o endereço de metadados da nuvem que o guard recusa. */
const ENDERECO_INSEGURO = "http://169.254.169.254/mcp";

const cadastro = () => vi.mocked(definirServidorMcpExterno);
const listagem = () => vi.mocked(listarFerramentasMcpExternas);

function abrir() {
  render(<CadastroDoServidorMcpExterno />);
}

function digitar(endpoint: string, chave = CHAVE) {
  fireEvent.change(screen.getByTestId("endpoint"), { target: { value: endpoint } });
  fireEvent.change(screen.getByTestId("chave"), { target: { value: chave } });
}

/** O campo da liberação de escrita (#4445), que entra no mesmo salvar. */
function digitarLiberacao(conexao: string) {
  fireEvent.change(screen.getByTestId("escritas-conexao"), { target: { value: conexao } });
}

const valorDoCampoDaChave = () => (screen.getByTestId("chave") as HTMLInputElement).value;

beforeEach(() => {
  cadastro().mockReset();
  cadastro().mockResolvedValue({ ok: true, chaveUltimos4: "abcd" });
  listagem().mockReset();
  listagem().mockResolvedValue({ ok: true, host: "erp.loja", ferramentas: [] });
  vi.mocked(irAoDesafioDeMfa).mockReset();
});

describe("registration: the key appears only during creation", () => {
  it("saving sends address and key to the action, reveals the last four characters and clears the field", async () => {
    abrir();
    // ANTES de salvar não existe bloco de chave nenhum: é esta metade que torna
    // a promessa "só na criação" verdadeira.
    expect(screen.queryByTestId("chave-criada")).toBeNull();

    digitar(ENDERECO);
    digitarLiberacao(LIBERADAS_CONEXAO);
    fireEvent.click(screen.getByTestId("salvar"));

    // O salvar leva TRÊS campos desde a #4445: endereço, chave e a lista de
    // escrita liberada, exatamente como foi digitada.
    await waitFor(() =>
      expect(cadastro()).toHaveBeenCalledWith({
        endpoint: ENDERECO,
        chave: CHAVE,
        escritasLiberadasConexao: LIBERADAS_CONEXAO,
      }),
    );
    await waitFor(() => expect(screen.getByTestId("chave-criada")).toBeInTheDocument());
    expect(screen.getByTestId("chave-criada").textContent).toContain("abcd");
    // A chave sai da tela junto com a revelação: deixá-la no campo faria o
    // segredo sobreviver sem ninguém ter pedido.
    expect(valorDoCampoDaChave()).toBe("");
    expect(screen.getByTestId("aviso").textContent).toContain("Configuration saved");
    expect(screen.queryByTestId("erro")).toBeNull();
  });
});

describe("the ALREADY SAVED write list opens prefilled (decision doc 347)", () => {
  it("changing only address and key saves the existing list without erasing it", async () => {
    // Antes, o campo abria em branco: salvar o endereço de novo mandava "" e a
    // action, que trata "" como revogar, apagava as liberações.
    render(<CadastroDoServidorMcpExterno liberadasIniciais="criar_titulo" />);
    expect((screen.getByTestId("escritas-conexao") as HTMLTextAreaElement).value).toBe("criar_titulo");

    digitar(ENDERECO);
    fireEvent.click(screen.getByTestId("salvar"));

    await waitFor(() =>
      expect(cadastro()).toHaveBeenCalledWith({
        endpoint: ENDERECO,
        chave: CHAVE,
        escritasLiberadasConexao: "criar_titulo",
      }),
    );
  });

  it("there is no field granting access to every company connection", () => {
    abrir();
    expect(screen.queryByTestId("escritas-organizacao")).toBeNull();
    expect(screen.queryByText("Para toda conexão MCP desta empresa")).toBeNull();
  });
});

describe("anti-SSRF rejection: the screen states the reason and nothing else", () => {
  it("an unsafe endpoint appears as a clear error without announcing a save or revealing a key", async () => {
    cadastro().mockResolvedValue({ ok: false, error: "endpoint_inseguro" });
    abrir();
    digitar(ENDERECO_INSEGURO);
    fireEvent.click(screen.getByTestId("salvar"));

    // O endereço vai como foi digitado: quem recusa é o guard da action, não
    // uma regra paralela escrita nesta tela.
    await waitFor(() =>
      expect(cadastro()).toHaveBeenCalledWith({
        endpoint: ENDERECO_INSEGURO,
        chave: CHAVE,
        // Nada digitado na lista de escrita: ela vai vazia, e quem recusa o
        // endereço inseguro é a action — a tela não inventa liberação.
        escritasLiberadasConexao: "",
      }),
    );
    await waitFor(() => expect(screen.getByTestId("erro")).toBeInTheDocument());
    expect(screen.getByRole("alert").textContent).toContain("Address rejected for security:");
    expect(screen.queryByTestId("aviso")).toBeNull();
    expect(screen.queryByTestId("chave-criada")).toBeNull();
  });
});

describe("test: the screen asks the saved server what it offers", () => {
  it("testing the connection calls the listing and counts the advertised tools", async () => {
    listagem().mockResolvedValue({
      ok: true,
      host: "erp.loja:8443",
      ferramentas: [
        {
          nome: "consultar_contrato",
          descricao: "Contrato do cliente",
          ids: ["mcp_externo:leitura:consultar_contrato"],
          declaradaLeitura: true,
        },
        {
          nome: "abrir_fatura",
          descricao: null,
          ids: ["mcp_externo:escrita:abrir_fatura"],
          declaradaLeitura: false,
        },
      ],
    });
    abrir();
    fireEvent.click(screen.getByTestId("testar"));

    await waitFor(() => expect(listagem()).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByTestId("ferramentas")).toBeInTheDocument());
    expect(screen.getByText(/The server responded with 2 tools\./)).toBeInTheDocument();
    expect(screen.getByTestId("ferramentas").textContent).toContain("consultar_contrato");
    expect(screen.getByText("erp.loja:8443")).toBeInTheDocument();
    expect(screen.queryByTestId("erro")).toBeNull();
  });

  it("an unresponsive server is a rejection with a dedicated sentence — neither silence nor success", async () => {
    listagem().mockResolvedValue({ ok: false, error: "sem_servidor" });
    abrir();
    fireEvent.click(screen.getByTestId("testar"));

    await waitFor(() => expect(screen.getByTestId("erro")).toBeInTheDocument());
    expect(screen.getByRole("alert").textContent).toContain("No external server responded.");
    expect(screen.queryByTestId("ferramentas")).toBeNull();
  });
});

describe("saving with an empty field does not become removal", () => {
  it.each([
    ["chave vazia", ENDERECO, ""],
    ["endereço vazio", "", CHAVE],
  ])("%s: does not call the action and says what is missing", async (_caso, endpoint, chave) => {
    abrir();
    digitar(endpoint, chave);
    fireEvent.click(screen.getByTestId("salvar"));

    await waitFor(() => expect(screen.getByTestId("erro")).toBeInTheDocument());
    expect(screen.getByRole("alert").textContent).toContain("To delete the record, use Remove.");
    expect(cadastro()).not.toHaveBeenCalled();
    expect(screen.queryByTestId("aviso")).toBeNull();
  });
});

describe("removal: the same action with the deletion contract", () => {
  it("removal sends empty address and key, reports the outcome and reveals no key", async () => {
    abrir();
    digitar(ENDERECO);
    fireEvent.click(screen.getByTestId("remover"));

    await waitFor(() => expect(cadastro()).toHaveBeenCalledWith({ endpoint: "", chave: "" }));
    await waitFor(() => expect(screen.getByTestId("aviso").textContent).toContain("External server removed."));
    // A revelação é da CRIAÇÃO: remover não tem chave nenhuma para mostrar.
    expect(screen.queryByTestId("chave-criada")).toBeNull();
    expect(valorDoCampoDaChave()).toBe("");
    expect(screen.queryByTestId("erro")).toBeNull();
  });
});

describe("rejection for a missing code: the screen leads to the challenge", () => {
  it("mfa_required when saving leads to the code (signing in again would not ask users who trusted the device)", async () => {
    cadastro().mockResolvedValue({ ok: false, error: "mfa_required" });
    abrir();
    digitar(ENDERECO);
    fireEvent.click(screen.getByTestId("salvar"));

    await waitFor(() => expect(irAoDesafioDeMfa).toHaveBeenCalledTimes(1));
  });

  it("CONTROL: another rejection shows the sentence and stays on screen", async () => {
    cadastro().mockResolvedValue({ ok: false, error: "endpoint_inseguro" });
    abrir();
    digitar(ENDERECO_INSEGURO);
    fireEvent.click(screen.getByTestId("salvar"));

    await waitFor(() => expect(screen.getByTestId("erro")).toBeInTheDocument());
    expect(irAoDesafioDeMfa).not.toHaveBeenCalled();
  });
});
