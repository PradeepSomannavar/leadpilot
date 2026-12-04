import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ConversationTagsEditor } from "./ConversationTagsEditor";
import { apiClient } from "@/lib/api/client";

let roleLocal = "manager";
const mutateSpy = vi.fn();
const vocabularyRef: { current: string[] } = { current: [] };

vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { role: roleLocal } }),
}));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: mutateSpy, isPending: false }),
  useConversationTagVocabulary: () => ({ data: vocabularyRef.current }),
}));
vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn().mockResolvedValue({}),
    patch: vi.fn().mockResolvedValue({}),
    delete: vi.fn().mockResolvedValue({}),
  },
}));
vi.mock("sonner", () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

function renderEditor(tags: string[] = []) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ConversationTagsEditor conversationId="c1" orgId="o1" tags={tags} />
    </QueryClientProvider>,
  );
}

describe("ConversationTagsEditor — color during creation (#2718)", () => {
  beforeEach(() => {
    roleLocal = "manager";
    vi.clearAllMocks();
    vocabularyRef.current = [];
  });
  afterEach(() => cleanup());

  it("Without color, “+” only adds the tag without a vocabulary POST", async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.type(screen.getByLabelText("Add tag to conversation"), "vip");
    await user.click(screen.getByRole("button", { name: "Add tag" }));
    expect(mutateSpy).toHaveBeenCalledWith({ conversation_id: "c1", tags: ["vip"] });
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("With color, adds AND saves definir_cor with the canonical name", async () => {
    const user = userEvent.setup();
    renderEditor();
    await user.click(screen.getByRole("button", { name: "Tag color" }));
    await user.click(screen.getByRole("button", { name: "Purple" }));
    await user.type(screen.getByLabelText("Add tag to conversation"), "VIP");
    await user.click(screen.getByRole("button", { name: "Add tag" }));
    expect(mutateSpy).toHaveBeenCalledWith({ conversation_id: "c1", tags: ["vip"] });
    expect(apiClient.post).toHaveBeenCalledWith("/api/v1/tags/vocabulario", {
      acao: "definir_cor",
      tag: "vip",
      destino: null,
      cor: "#ab4aba",
    });
  });

  it("The color trigger does not exist for the agent role, which the route would reject", async () => {
    roleLocal = "agent";
    renderEditor();
    expect(
      screen.queryByRole("button", { name: "Tag color" }),
    ).not.toBeInTheDocument();
  });
});

describe("ConversationTagsEditor — suggestions filter by typed input (#3180)", () => {
  beforeEach(() => {
    roleLocal = "manager";
    vi.clearAllMocks();
    vocabularyRef.current = [];
  });
  afterEach(() => cleanup());

  const field = () => screen.getByLabelText("Add tag to conversation");
  const suggestion = (tag: string) => screen.queryByRole("button", { name: `+ ${tag}` });

  it("Typing “carteira” matches carteira-* while ignoring hyphens and accents", async () => {
    const user = userEvent.setup();
    vocabularyRef.current = ["carteira-andreia", "carteira-danilo", "carteira-joão", "origem-site"];
    renderEditor();

    await user.type(field(), "CARTEIRA");

    expect(suggestion("carteira-andreia")).not.toBeNull();
    expect(suggestion("carteira-danilo")).not.toBeNull();
    expect(suggestion("carteira-joão")).not.toBeNull();
    expect(suggestion("origem-site")).toBeNull();
  });

  it("Unaccented input matches accented tags", async () => {
    const user = userEvent.setup();
    vocabularyRef.current = ["carteira-andreia", "carteira-joão"];
    renderEditor();

    await user.type(field(), "joao");

    expect(suggestion("carteira-joão")).not.toBeNull();
    expect(suggestion("carteira-andreia")).toBeNull();
  });

  it("Matches the MIDDLE of a word, such as “teira” in “carteira”, not only the beginning", async () => {
    const user = userEvent.setup();
    vocabularyRef.current = ["carteira-andreia", "carteira-danilo", "origem-site"];
    renderEditor();

    await user.type(field(), "teira");

    expect(suggestion("carteira-andreia")).not.toBeNull();
    expect(suggestion("carteira-danilo")).not.toBeNull();
    expect(suggestion("origem-site")).toBeNull();
  });

  it("With an empty field, shows the most used instead of the first alphabetically", async () => {
    vocabularyRef.current = [
      "zebra-frequente",
      "yy-usada",
      "xx-media",
      "ww-media",
      "vv-pouco",
      "uu-pouco",
      "tt-rara",
      "ss-rara",
      "aa-primeira-do-alfabeto",
    ];
    renderEditor();

    expect(suggestion("zebra-frequente")).not.toBeNull();
    expect(suggestion("ss-rara")).not.toBeNull();
    expect(suggestion("aa-primeira-do-alfabeto")).toBeNull();
  });

  it("The filter takes precedence: suggests matches even outside the first eight", async () => {
    const user = userEvent.setup();
    vocabularyRef.current = [
      ...Array.from({ length: 9 }, (_, i) => `tag-${String(i).padStart(2, "0")}`),
      "carteira-alvo",
    ];
    renderEditor();

    await user.type(field(), "alvo");

    expect(suggestion("carteira-alvo")).not.toBeNull();
  });

  it("A tag already on the conversation remains excluded even in another case", async () => {
    vocabularyRef.current = ["carteira-andreia", "carteira-danilo"];
    renderEditor(["Carteira-Andréia"]);

    expect(suggestion("carteira-danilo")).not.toBeNull();
    expect(suggestion("carteira-andreia")).toBeNull();
  });
});

describe("ConversationTagsEditor — create only what does not exist (#3180)", () => {
  beforeEach(() => {
    roleLocal = "manager";
    vi.clearAllMocks();
    vocabularyRef.current = [];
  });
  afterEach(() => cleanup());

  const fieldLocal = () => screen.getByLabelText("Add tag to conversation");
  const suggestionLocal = (tag: string) => screen.queryByRole("button", { name: `+ ${tag}` });
  const optionOfCreate = () => screen.queryByRole("button", { name: /^Create «/ });
  const options = () =>
    screen
      .getAllByRole("button")
      .map((b) => (b.textContent ?? "").replace(/\s+/g, " ").trim())
      .filter((label) => label.startsWith("+ ") || label.startsWith("Create «"));

  it("Enter APPLIES the existing tag when text matches ignoring case and accents", async () => {
    const user = userEvent.setup();
    vocabularyRef.current = ["carteira-andreia", "carteira-danilo"];
    renderEditor();

    await user.type(fieldLocal(), "CARTEIRA-ANDRÉIA{Enter}");

    expect(mutateSpy).toHaveBeenCalledTimes(1);
    expect(mutateSpy).toHaveBeenCalledWith({
      conversation_id: "c1",
      tags: ["carteira-andreia"],
    });
  });

  it("The creation option appears LAST after matches", async () => {
    const user = userEvent.setup();
    vocabularyRef.current = ["carteira-andreia", "carteira-danilo"];
    renderEditor();

    await user.type(fieldLocal(), "carteira");

    expect(suggestionLocal("carteira-andreia")).not.toBeNull();
    expect(suggestionLocal("carteira-danilo")).not.toBeNull();
    expect(options()).toEqual([
      "+ carteira-andreia",
      "+ carteira-danilo",
      "Create «carteira»",
    ]);
  });

  it("With an exact match, the creation option does not appear", async () => {
    const user = userEvent.setup();
    vocabularyRef.current = ["carteira-andreia"];
    renderEditor();

    await user.type(fieldLocal(), "Carteira-Andreia");

    expect(suggestionLocal("carteira-andreia")).not.toBeNull();
    expect(optionOfCreate()).toBeNull();
  });

  it("Clicking create saves the new tag under database rules", async () => {
    const user = userEvent.setup();
    vocabularyRef.current = ["carteira-andreia"];
    renderEditor();

    await user.type(fieldLocal(), "Indicação de Parceiro");
    const create = optionOfCreate();
    expect(create).not.toBeNull();

    await user.click(create as HTMLElement);

    expect(mutateSpy).toHaveBeenCalledWith({
      conversation_id: "c1",
      tags: ["indicação de parceiro"],
    });
  });

  it("Does not offer to create a tag already on the conversation", async () => {
    const user = userEvent.setup();
    renderEditor(["vip"]);

    await user.type(fieldLocal(), "VIP");

    expect(optionOfCreate()).toBeNull();
  });
});
