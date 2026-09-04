import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { navigateWithTransition } from "@/lib/view-transition";

/** Stub mínimo de `MediaQueryList` para os cenários de reduced-motion. */
function stubMatchMedia(matches: boolean) {
  return vi.fn().mockReturnValue({
    matches,
    media: "",
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  } as unknown as MediaQueryList);
}

describe("navigateWithTransition", () => {
  beforeEach(() => {
    // jsdom (26.x, o ambiente deste projeto) não implementa `matchMedia` — a
    // propriedade não existe em `window` (confirmado isoladamente antes de
    // escrever este teste). `vi.spyOn` exige que a propriedade já exista
    // para poder espioná-la, então garantimos aqui um stub padrão
    // (matches: false) antes de qualquer teste rodar; o terceiro teste
    // sobrescreve esse stub via `vi.spyOn` para simular reduced-motion.
    window.matchMedia = stubMatchMedia(false);
  });

  afterEach(() => {
    // @ts-expect-error limpeza do stub
    delete document.startViewTransition;
    vi.restoreAllMocks();
  });

  it("chama direto quando a API não existe", () => {
    const fn = vi.fn();
    navigateWithTransition(fn);
    expect(fn).toHaveBeenCalledOnce();
  });

  it("usa startViewTransition quando existe", () => {
    const fn = vi.fn();
    const svt = vi.fn((cb: () => void) => {
      cb();
      return { finished: Promise.resolve() };
    });
    // @ts-expect-error stub
    document.startViewTransition = svt;
    navigateWithTransition(fn);
    expect(svt).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledOnce();
  });

  it("ignora a transição sob prefers-reduced-motion", () => {
    const fn = vi.fn();
    const svt = vi.fn();
    // @ts-expect-error stub
    document.startViewTransition = svt;
    vi.spyOn(window, "matchMedia").mockReturnValue({
      matches: true,
      media: "",
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    } as unknown as MediaQueryList);
    navigateWithTransition(fn);
    expect(svt).not.toHaveBeenCalled();
    expect(fn).toHaveBeenCalledOnce();
  });
});
