import { beforeEach, describe, expect, it, vi } from "vitest";

const { updateUserMock } = vi.hoisted(() => ({ updateUserMock: vi.fn() }));

vi.mock("@/lib/auth/server", () => ({ loadAuthUser: vi.fn() }));
vi.mock("@/lib/auth/cache-curto", () => ({ invalidarUsuario: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ supportWriteError: vi.fn(() => null) }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(async () => ({ auth: { updateUser: updateUserMock } })),
}));

import { definirCamadaDatasDosNegocios } from "@/app/actions/settings/definirCamadaDatasDosNegocios";
import { CHAVE_DA_CAMADA } from "@/lib/agenda/preferencia-da-camada";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { loadAuthUser } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";

const CHOICE = {
  ligada: true,
  funilId: "3f1c2a9e-7b1d-4a55-9c2f-6e8b0d1a2c34",
  campo: "data_inicio",
  campoFim: "data_fim",
};

beforeEach(() => {
  vi.clearAllMocks();
  updateUserMock.mockResolvedValue({ error: null });
  vi.mocked(loadAuthUser).mockResolvedValue({ id: "user-1", support: null } as never);
  vi.mocked(supportWriteError).mockReturnValue(null);
});

describe("defineCamadaDatasDosNegocios — the choice goes to the person’s metadata", () => {
  it("writes the ENTIRE choice under the layer key, and invalidates the session cache", async () => {
    const answer = await definirCamadaDatasDosNegocios(CHOICE);

    expect(answer).toEqual({ ok: true, escolha: CHOICE });

    expect(updateUserMock).toHaveBeenCalledTimes(1);
    expect(updateUserMock).toHaveBeenCalledWith({ data: { [CHAVE_DA_CAMADA]: CHOICE } });


    expect(invalidarUsuario).toHaveBeenCalledWith("user-1");
  });

  it("also records the OFF layer with the funnel and field — turning off does not forget the choice", async () => {
    const disabled = { ...CHOICE, ligada: false };

    expect(await definirCamadaDatasDosNegocios(disabled)).toEqual({ ok: true, escolha: disabled });
    expect(updateUserMock).toHaveBeenCalledWith({ data: { [CHAVE_DA_CAMADA]: disabled } });
  });

  it("DOES NOT record choice outside the query rule: id that is not uuid and invalid field key", async () => {
    const idTorto = { ...CHOICE, funilId: "p-viagens" };
    const keyTorta = { ...CHOICE, campo: "data inicio" };

    expect(await definirCamadaDatasDosNegocios(idTorto)).toEqual({
      ok: false,
      erro: "validacao",
    });
    expect(await definirCamadaDatasDosNegocios(keyTorta)).toEqual({
      ok: false,
      erro: "validacao",
    });
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("Without a session, it doesn't record", async () => {
    vi.mocked(loadAuthUser).mockResolvedValue(null);

    expect(await definirCamadaDatasDosNegocios(CHOICE)).toEqual({ ok: false, erro: "sessao" });
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("in read-only monitoring does not record", async () => {
    vi.mocked(supportWriteError).mockReturnValue("Este acompanhamento permite somente leitura.");

    expect(await definirCamadaDatasDosNegocios(CHOICE)).toEqual({
      ok: false,
      erro: "somente_leitura",
    });
    expect(updateUserMock).not.toHaveBeenCalled();
  });

  it("GoTrue failure becomes code, not exception: the layer cannot break the Agenda", async () => {
    updateUserMock.mockResolvedValue({ error: { message: "indisponível" } });

    await expect(definirCamadaDatasDosNegocios(CHOICE)).resolves.toEqual({
      ok: false,
      erro: "falha",
    });
  });
});
