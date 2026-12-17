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

describe("finger target primitives", () => {
  it("the switch gains an area of 44 px with just a thick pointer", () => {
    render(<Switch aria-label="Turn on" />);
    const c = classes(screen.getByRole("switch", { name: "Turn on" }));
    expect(c).toEqual(
      expect.arrayContaining([
        "relative",
        "pointer-coarse:before:absolute",
        "pointer-coarse:before:-inset-3.5",
        "pointer-coarse:before:content-['']",


        "pointer-coarse:my-3",
      ]),
    );

    expect(c).toContain("h-5");
  });

  it("every menu item grows to 44 px with your finger", () => {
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
    const items = [
      screen.getByRole("menuitem", { name: "Sair" }),
      screen.getByRole("menuitemcheckbox", { name: "Marcado" }),
      screen.getByRole("menuitemradio", { name: "Opção" }),
      screen.getByRole("menuitem", { name: "Mais" }),
    ];
    for (const item of items) expect(classes(item), item.textContent ?? "").toContain("pointer-coarse:min-h-11");
  });

  it("selector option grows to 44 px with finger", () => {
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

  it("the confirmation dialog scrolls inside instead of leaving the screen", () => {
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

  it("the tab queue grows with the tab below lg and becomes h-9 on the computer", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Membros</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    expect(classes(screen.getByRole("tablist"))).toEqual(expect.arrayContaining(["h-9", "max-lg:h-auto"]));
  });

  it("the queue that overflows starts with the first flap: it is only centralized when it fits", () => {
    render(
      <Tabs defaultValue="a">
        <TabsList>
          <TabsTrigger value="a">Configuração</TabsTrigger>
        </TabsList>
      </Tabs>,
    );


    const c = classes(screen.getByRole("tablist"));
    expect(c).toEqual(expect.arrayContaining(["overflow-x-auto", "justify-center-safe"]));
    expect(c).not.toContain("justify-center");
  });

  it("Those who already pass h-auto continue h-auto on the computer as well", () => {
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
