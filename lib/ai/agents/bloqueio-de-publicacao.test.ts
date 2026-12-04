import { describe, expect, it } from "vitest";

import { bloqueioDePublicacao, type EntradaDoBloqueio } from "./bloqueio-de-publicacao";


function ready(over: Partial<EntradaDoBloqueio> = {}): EntradaDoBloqueio {
  return {
    temRascunhoVigente: true,
    formularioValido: true,
    alteracoesNaoSalvas: false,
    provedor: "anthropic",
    chave: {
      daInstalacao: true,
      instalacaoTemChaveDoProvedor: true,
      estadoDaCredencialDaOrg: null,
    },
    numero: { estado: "WORKING" },
    ...over,
  };
}

describe("bloqueioDePublicacao", () => {
  it("does not block when everything is in place", () => {
    expect(bloqueioDePublicacao(ready())).toBeNull();
  });

  it("PUBLISHES with the installation key without an org credential row", () => {
    const reason = bloqueioDePublicacao(
      ready({
        chave: {
          daInstalacao: true,
          instalacaoTemChaveDoProvedor: true,


          estadoDaCredencialDaOrg: null,
        },
      }),
    );
    expect(reason).toBeNull();
  });

  it("rejects the installation key when the provider key is absent from the environment", () => {
    const reason = bloqueioDePublicacao(
      ready({
        provedor: "openai",
        chave: {
          daInstalacao: true,
          instalacaoTemChaveDoProvedor: false,
          estadoDaCredencialDaOrg: null,
        },
      }),
    );
    expect(reason).toEqual({
      codigo: "instalacao_sem_chave_do_provedor",
      provedor: "openai",
    });
  });


  it("blocks publication, and only publication, when no number is selected", () => {
    expect(bloqueioDePublicacao(ready({ numero: { estado: null } }))).toEqual({
      codigo: "sem_numero",
    });
  });

  it("blocks a disconnected number and states its status", () => {
    expect(bloqueioDePublicacao(ready({ numero: { estado: "SCAN_QR_CODE" } }))).toEqual({
      codigo: "numero_desconectado",
      estado: "SCAN_QR_CODE",
    });
  });

  it("accepts lowercase channel status as the same status", () => {
    expect(bloqueioDePublicacao(ready({ numero: { estado: "working" } }))).toBeNull();
  });


  it("requires a choice when not using the installation key and no row matches", () => {
    expect(
      bloqueioDePublicacao(
        ready({
          chave: {
            daInstalacao: false,
            instalacaoTemChaveDoProvedor: true,
            estadoDaCredencialDaOrg: null,
          },
        }),
      ),
    ).toEqual({ codigo: "sem_chave", provedor: "anthropic" });
  });

  it.each(["validating", "unvalidated", "invalid", "inactive"] as const)(
    "rejects org credentials in status %s",
    (state) => {
      expect(
        bloqueioDePublicacao(
          ready({
            chave: {
              daInstalacao: false,
              instalacaoTemChaveDoProvedor: true,
              estadoDaCredencialDaOrg: state,
            },
          }),
        ),
      ).toEqual({ codigo: "chave_nao_utilizavel", provedor: "anthropic", estado: state });
    },
  );

  it("accepts validated org credentials", () => {
    expect(
      bloqueioDePublicacao(
        ready({
          chave: {
            daInstalacao: false,
            instalacaoTemChaveDoProvedor: false,
            estadoDaCredencialDaOrg: "validated",
          },
        }),
      ),
    ).toBeNull();
  });


  it("reports reasons from outside inward: draft before key and number", () => {
    const everythingWrong = ready({
      temRascunhoVigente: false,
      formularioValido: false,
      alteracoesNaoSalvas: true,
      chave: {
        daInstalacao: true,
        instalacaoTemChaveDoProvedor: false,
        estadoDaCredencialDaOrg: null,
      },
      numero: { estado: null },
    });
    expect(bloqueioDePublicacao(everythingWrong)).toEqual({ codigo: "sem_rascunho" });
    expect(bloqueioDePublicacao({ ...everythingWrong, temRascunhoVigente: true })).toEqual({
      codigo: "formulario_invalido",
    });
    expect(
      bloqueioDePublicacao({
        ...everythingWrong,
        temRascunhoVigente: true,
        formularioValido: true,
      }),
    ).toEqual({ codigo: "alteracoes_nao_salvas" });
  });
  it("allows publishing a router member without its own number when the router channel is WORKING", () => {
    expect(bloqueioDePublicacao(ready({
      numero: { estado: null },
      roteador: { estadoDoCanal: "WORKING" },
    }))).toBeNull();
  });

  it("does not release an ordinary agent without a number or router", () => {
    expect(bloqueioDePublicacao(ready({ numero: { estado: null }, roteador: null })))
      .toEqual({ codigo: "sem_numero" });
  });

  it("blocks a router member with a disconnected channel", () => {
    expect(bloqueioDePublicacao(ready({
      numero: { estado: null },
      roteador: { estadoDoCanal: "STOPPED" },
    }))).toEqual({ codigo: "numero_desconectado", estado: "STOPPED" });
  });

  it("does not ignore pending edits even with a connected router", () => {
    expect(bloqueioDePublicacao(ready({
      numero: { estado: null },
      roteador: { estadoDoCanal: "WORKING" },
      alteracoesNaoSalvas: true,
    }))).toEqual({ codigo: "alteracoes_nao_salvas" });
  });

});
