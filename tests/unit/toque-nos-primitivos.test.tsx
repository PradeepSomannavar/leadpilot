import { render, screen } from "@testing-library/react";
import { beforeAll, describe, expect, it } from "vitest";

import { AlertDialog, AlertDialogContent, AlertDialogTitle } from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";

beforeAll(() => {
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
});

function classes(el: Element): string[] {
  return (el.getAttribute("class") ?? "").split(/\s+/);
}

describe("primitivos com alvo de dedo", () => {
  it("o interruptor ganha uma área de 44 px só com ponteiro grosso", () => {
    render(<Switch aria-label="Turn on" />);
    const c = classes(screen.getByRole("switch", { name: "Turn on" }));
    expect(c).toEqual(
      expect.arrayContaining([
        "relative",
        "pointer-coarse:before:absolute",
        "pointer-coarse:before:-inset-3.5",
        "pointer-coarse:before:content-['']",
        // Passo de 44 px entre interruptores empilhados: sem a margem, o
        // `::before` do vizinho de baixo cobre a borda deste e ganha o toque.
        "pointer-coarse:my-3",
      ]),
    );
    // O desenho continua o mesmo: 20 px de altura.
    expect(c).toContain("h-5");
  });

  it("todo item de menu cresce para 44 px com o dedo", () => {
    render(
      <DropdownMenu open>
        <DropdownMenuTrigger>abrir</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem>Sair</DropdownMenuItem>
          <DropdownMenuCheckboxItem checked>Marcado</DropdownMenuCheckboxItem>
          <DropdownMenuRadioGroup value="a">
            <DropdownMenuRadioItem value="a">Opção</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Mais</DropdownMenuSubTrigger>
          </DropdownMenuSub>
        </DropdownMenuContent>
      </DropdownMenu>,
    );
    const itens = [
      screen.getByRole("menuitem", { name: "Sair" }),
      screen.getByRole("menuitemcheckbox", { name: "Marcado" }),
      screen.getByRole("menuitemradio", { name: "Opção" }),
      screen.getByRole("menuitem", { name: "Mais" }),
    ];
    for (const item of itens) expect(classes(item), item.textContent ?? "").toContain("pointer-coarse:min-h-11");
  });

  it("a opção do seletor cresce para 44 px com o dedo", () => {
    render(
      <Select open value="a">
        <SelectTrigger aria-label="Fuso">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="a">São Paulo</SelectItem>
        </SelectContent>
      </Select>,
    );
    expect(classes(screen.getByRole("option", { name: "São Paulo" }))).toContain("pointer-coarse:min-h-11");
  });

  it("o diálogo de confirmação rola por dentro em vez de sair da tela", () => {
    render(
      <AlertDialog open>
        <AlertDialogContent>
          <AlertDialogTitle>Excluir?</AlertDialogTitle>
        </AlertDialogContent>
      </AlertDialog>,
    );
    expect(classes(screen.getByRole("alertdialog"))).toEqual(
      expect.arrayContaining(["max-h-[calc(100dvh-2rem)]", "overflow-y-auto"]),
    );
  });

  it("a fila de abas cresce com a aba abaixo de lg e fica h-9 no computador", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Membros</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    expect(classes(screen.getByRole("tablist"))).toEqual(expect.arrayContaining(["h-9", "max-lg:h-auto"]));
  });

  it("a fila que transborda começa pela primeira aba: centraliza só quando cabe", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Configuração</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    // `justify-center` com `overflow-x-auto` joga a primeira aba para fora da
    // rolagem; a geometria é medida em tests/e2e/fotos-skills-e-peso-da-memoria-pela-tela.spec.ts.
    const c = classes(screen.getByRole("tablist"));
    expect(c).toEqual(expect.arrayContaining(["overflow-x-auto", "justify-center-safe"]));
    expect(c).not.toContain("justify-center");
  });

  it("quem já passa h-auto continua h-auto também no computador", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList className="h-auto flex-wrap">
          <TabsTrigger value="a">Membros</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const c = classes(screen.getByRole("tablist"));
    expect(c).toContain("h-auto");
    expect(c.filter((x) => /^lg:h-/.test(x))).toEqual([]);
  });
});
