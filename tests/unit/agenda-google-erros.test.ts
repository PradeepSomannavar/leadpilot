import { describe, expect, it } from "vitest";

import {
  type DesfechoDoGoogle,
  type OperacaoNoGoogle,
  classificarErroDoGoogle,
  deveTentarDeNovo,
  estadoDaConexaoApos,
} from "@/lib/agenda/google/erros";


function errorOfGoogle(status: number, reason?: string, extra: Record<string, unknown> = {}) {
  return {
    code: status,
    message: reason ?? "erro",
    errors: reason ? [{ reason, message: reason }] : [],
    ...extra,
  };
}


function errorOfFetch(status: number, reason?: string, headers?: Record<string, string>) {
  return {
    response: {
      status,
      headers,
      data: { error: { code: status, message: "erro", errors: reason ? [{ reason }] : [] } },
    },
  };
}

const outcome = (error: unknown, operation: OperacaoNoGoogle): DesfechoDoGoogle =>
  classificarErroDoGoogle(error, operation).desfecho;

describe("classifyGoogleError — the same 410, two opposite outcomes", () => {
  it("410 when erased is SUCCESS: the desired state is already valid", () => {


    expect(outcome(errorOfGoogle(410), "apagar")).toBe("ja_esta_feito");
    expect(outcome(errorOfGoogle(404), "apagar")).toBe("ja_esta_feito");
  });

  it("410 when synchronizing tells me to RESYNC, do not delete anything", () => {
    expect(outcome(errorOfGoogle(410), "sincronizar")).toBe("ressincronizar");
    expect(outcome(errorOfGoogle(410), "listar")).toBe("ressincronizar");
  });

  it("410 when updating is an event that has disappeared", () => {
    expect(outcome(errorOfGoogle(410), "atualizar")).toBe("evento_sumiu");
  });

  it("`fullSyncRequired` is worth more than the operation — it's Google naming the cause", () => {
    expect(outcome(errorOfGoogle(410, "fullSyncRequired"), "atualizar")).toBe("ressincronizar");
  });
});

describe("classifyGoogleError — the RAW body of Google, which is what `res.json()` returns", () => {
  const bodyRaw = (status: number, reason: string, statusText?: string) => ({
    error: {
      code: status,
      message: "erro",
      errors: [{ domain: "global", reason, message: reason }],
      ...(statusText ? { status: statusText } : {}),
    },
  });

  it("403 scope on the raw body gives the SAME outcome as wrapped", () => {
    const raw = classificarErroDoGoogle(bodyRaw(403, "insufficientPermissions", "PERMISSION_DENIED"), "criar");
    const embrulhado = classificarErroDoGoogle(errorOfFetch(403, "insufficientPermissions"), "criar");
    expect(raw.desfecho).toBe("sem_permissao");
    expect(raw.desfecho).toBe(embrulhado.desfecho);
    expect(raw.status).toBe(403);
    expect(deveTentarDeNovo(raw.desfecho)).toBe(false);
  });

  it("worst case: 410 fullSyncRequired on raw body can NOT turn 'try again'", () => {
    const c = classificarErroDoGoogle(bodyRaw(410, "fullSyncRequired"), "sincronizar");
    expect(c.desfecho).toBe("ressincronizar");
    expect(c.status).toBe(410);
    expect(c.motivo).toBe("fullsyncrequired");
  });

  it("410 fullSyncRequired in raw body, in WRITE operation, cannot delete line", () => {
    for (const operation of ["atualizar", "criar"] as const) {
      expect(outcome(bodyRaw(410, "fullSyncRequired"), operation)).toBe("ressincronizar");
    }


    expect(outcome(bodyRaw(410, "notFound"), "atualizar")).toBe("evento_sumiu");
  });

  it("401 on raw body asks for reconnection", () => {
    expect(outcome(bodyRaw(401, "authError"), "listar")).toBe("reautenticar");
  });

  it("recognizes `statusCode`, which is how other fetch wrappers name the status", () => {
    expect(outcome({ statusCode: 429 }, "criar")).toBe("recuar");
    expect(outcome({ statusCode: 503 }, "criar")).toBe("transitorio");
  });
});

describe("classifyErroDoGoogle — authorization", () => {
  it("401 asks for reconnection", () => {
    expect(outcome(errorOfGoogle(401), "listar")).toBe("reautenticar");
  });

  it("`invalid_grant` arrives as 400 on the token endpoint, and it is still reconnection", () => {


    expect(outcome({ error: "invalid_grant", error_description: "Token has been expired" }, "token")).toBe(
      "reautenticar",
    );
    expect(outcome(errorOfFetch(400, "invalid_grant"), "token")).toBe("reautenticar");

    expect(outcome({ message: "invalid_grant", code: 400, errors: [] }, "token")).toBe("reautenticar");
  });

  it("wrong OAuth app DOES NOT tell the owner to reconnect — reconnecting does not fix it", () => {


    expect(outcome({ error: "invalid_client" }, "token")).toBe("permanente");
    expect(outcome({ error: "unauthorized_client" }, "token")).toBe("permanente");
    expect(outcome({ error: "redirect_uri_mismatch" }, "token")).toBe("permanente");
  });

  it("403 without quota is a lack of permission, not a usage limit", () => {

    expect(outcome(errorOfGoogle(403, "forbiddenForNonOrganizer"), "criar")).toBe("sem_permissao");
    expect(outcome(errorOfGoogle(403), "criar")).toBe("sem_permissao");
  });
});

describe("classifyErroDoGoogle — usage limit", () => {
  it("429 and quota 403 order to retreat", () => {
    expect(outcome(errorOfGoogle(429), "criar")).toBe("recuar");
    expect(outcome(errorOfGoogle(403, "rateLimitExceeded"), "criar")).toBe("recuar");
    expect(outcome(errorOfGoogle(403, "userRateLimitExceeded"), "criar")).toBe("recuar");
    expect(outcome(errorOfGoogle(403, "quotaExceeded"), "disponibilidade")).toBe("recuar");
    expect(outcome(errorOfGoogle(403, "dailyLimitExceeded"), "disponibilidade")).toBe("recuar");
  });

  it("reads `Retry-After` when it comes, and doesn't invent it when it doesn't come", () => {
    expect(classificarErroDoGoogle(errorOfFetch(429, undefined, { "Retry-After": "30" }), "criar").esperarSegundos).toBe(
      30,
    );

    const withHeaders = { response: { status: 429, headers: new Headers({ "retry-after": "12" }) } };
    expect(classificarErroDoGoogle(withHeaders, "criar").esperarSegundos).toBe(12);

    const withDate = { response: { status: 429, headers: { "retry-after": "Wed, 26 Aug 2026 12:00:00 GMT" } } };
    expect(classificarErroDoGoogle(withDate, "criar").esperarSegundos).toBeNull();
    expect(classificarErroDoGoogle(errorOfGoogle(429), "criar").esperarSegundos).toBeNull();
  });
});

describe("classifyGoogleError — temporary and permanent", () => {
  it("5xx is fleeting", () => {
    for (const status of [500, 502, 503, 504]) {
      expect(outcome(errorOfGoogle(status), "criar")).toBe("transitorio");
    }
  });

  it("network failure is temporary: Google never responded", () => {
    expect(outcome({ code: "ECONNRESET", message: "socket hang up" }, "criar")).toBe("transitorio");
    expect(outcome(new Error("fetch failed"), "criar")).toBe("transitorio");
    expect(outcome({ code: "ETIMEDOUT" }, "sincronizar")).toBe("transitorio");
  });

  it("400 for no known reason is permanent — repeating only uses up quota", () => {
    expect(outcome(errorOfGoogle(400, "invalidParameter"), "criar")).toBe("permanente");
  });

  it("404 out of delete is an event that disappeared", () => {
    expect(outcome(errorOfGoogle(404, "notFound"), "atualizar")).toBe("evento_sumiu");
  });
});

describe("classifyErroDoGoogle — what the classification returns together", () => {
  it("carries status, reason and a sentence for those who operate to read", () => {
    const c = classificarErroDoGoogle(errorOfGoogle(403, "rateLimitExceeded"), "criar");
    expect(c.status).toBe(403);
    expect(c.motivo).toBe("ratelimitexceeded");
    expect(c.mensagem).toContain("HTTP 403");
    expect(c.mensagem).toContain("ratelimitexceeded");
  });

  it("no response from Google, the sentence says this instead of pretending to be a status", () => {
    const c = classificarErroDoGoogle({ code: "ECONNRESET" }, "criar");
    expect(c.status).toBeNull();
    expect(c.mensagem).toContain("without a reply");
  });

  it("never launches, not even with absurd entry", () => {
    for (const lixo of [null, undefined, "erro", 42, [], {}]) {
      expect(() => classificarErroDoGoogle(lixo, "criar")).not.toThrow();
    }


    expect(outcome(null, "criar")).toBe("transitorio");
  });
});

describe("stateOfConexaoAfter — what the outcome does to the CONNECTION", () => {
  it("each outcome tells you what to do with the CONNECTION, not just the call", () => {
    expect(estadoDaConexaoApos("reautenticar")).toBe("token_expired");
    expect(estadoDaConexaoApos("sem_permissao")).toBe("scope_missing");
    expect(estadoDaConexaoApos("permanente")).toBe("error");
    expect(estadoDaConexaoApos("ja_esta_feito")).toBe("healthy");
  });

  it("usage limit has OWN status in the bank, and is not `null`", () => {
    expect(estadoDaConexaoApos("recuar")).toBe("rate_limited");
  });

  it("outcome of an EVENT does not affect the connection state", () => {


    expect(estadoDaConexaoApos("evento_sumiu")).toBeNull();
    expect(estadoDaConexaoApos("transitorio")).toBeNull();
    expect(estadoDaConexaoApos("ressincronizar")).toBeNull();
  });

});

describe("deveTentarDeNovo", () => {
  it("only repeats what changes over time", () => {
    expect(deveTentarDeNovo("recuar")).toBe(true);
    expect(deveTentarDeNovo("transitorio")).toBe(true);
    expect(deveTentarDeNovo("ressincronizar")).toBe(true);


    expect(deveTentarDeNovo("reautenticar")).toBe(false);
    expect(deveTentarDeNovo("sem_permissao")).toBe(false);
    expect(deveTentarDeNovo("permanente")).toBe(false);
    expect(deveTentarDeNovo("ja_esta_feito")).toBe(false);
    expect(deveTentarDeNovo("evento_sumiu")).toBe(false);
  });
});
