"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";

/* ── Types ──────────────────────────────────────────────────────────── */

export type DeploymentMode = "local" | "tunnel" | "cloud";

/** Recusa de troca de modo: o modo pedido e o motivo — que diz o que fazer. */
export interface ModeRefusal {
  mode: DeploymentMode;
  reason: string;
}

interface DeploymentModeCtx {
  mode: DeploymentMode;
  /**
   * Pede a troca de modo. **Não troca às cegas**: sonda o `/api/v1/health` do
   * modo alvo e só aplica se ele responder. Devolve `void` de propósito — a
   * sonda corre fora do clique (a interface não trava), e quem quiser
   * acompanhar lê `probingMode` e `refusal`.
   */
  setMode: (m: DeploymentMode) => void;
  /** Modo sendo sondado agora — `null` quando não há sonda em voo. */
  probingMode: DeploymentMode | null;
  /** Última troca recusada; volta a `null` assim que alguma troca dá certo. */
  refusal: ModeRefusal | null;
  dismissRefusal: () => void;
  /** `true` enquanto a detecção automática da montagem não terminou. */
  detecting: boolean;
  backendUrl: string;
  solverLabel: string;
  routeLabel: string;
  /** Latência medida do último health check bem-sucedido (ms) — null se não houver medição para o modo atual. */
  healthLatencyMs: number | null;
}

const Ctx = createContext<DeploymentModeCtx>({
  mode: "cloud",
  setMode: () => {},
  probingMode: null,
  refusal: null,
  dismissRefusal: () => {},
  detecting: true,
  backendUrl: "",
  solverLabel: "Detectando...",
  routeLabel: "",
  healthLatencyMs: null,
});

export const useDeploymentMode = () => useContext(Ctx);

/* ── Storage key ────────────────────────────────────────────────────── */

const LS_KEY = "poro3d_deployment_mode";

/* ── Sonda de saúde ─────────────────────────────────────────────────── */

const LOCAL_URL = "http://localhost:8000";
const HEALTH_PATH = "/api/v1/health";

/** Orçamento por modo: o local é laço de volta, o túnel atravessa a internet. */
const PROBE_TIMEOUT_MS: Record<DeploymentMode, number> = {
  local: 2000,
  tunnel: 3000,
  cloud: 3000,
};

type ProbeResult = { ok: true; ms: number } | { ok: false; reason: string };

/** `AbortSignal.timeout` de verdade quando existe; senão, um equivalente. */
function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    return AbortSignal.timeout(ms);
  }
  const ac = new AbortController();
  setTimeout(() => ac.abort(new DOMException("TimeoutError", "TimeoutError")), ms);
  return ac.signal;
}

/** Estouro de prazo e queda de rede chegam como `Error` com nomes distintos. */
function isTimeout(err: unknown): boolean {
  return err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/**
 * Mensagem de recusa: **o que aconteceu e o que fazer**. "Falhou" sozinho
 * devolve o usuário ao mesmo clique que já não funcionou.
 */
function unreachableReason(mode: DeploymentMode, url: string, ms: number, timedOut: boolean): string {
  const prazo = timedOut ? `não respondeu em ${ms / 1000} s` : "não pôde ser alcançado";
  if (mode === "local") {
    return (
      `Docker não está conectado: ${LOCAL_URL} ${prazo}. ` +
      "Suba o backend com `docker compose up -d`, confirme que a porta 8000 está publicada " +
      "e tente de novo."
    );
  }
  if (mode === "tunnel") {
    return (
      `O túnel ${hostOf(url)} ${prazo}. ` +
      "Reinicie o ngrok e atualize NEXT_PUBLIC_BACKEND_URL com a URL nova — ela muda a cada reinício."
    );
  }
  return (
    `As rotas de API do Next ${prazo} em ${HEALTH_PATH}. ` +
    "Recarregue a página; se persistir, o deploy está fora do ar."
  );
}

function unhealthyReason(mode: DeploymentMode, url: string, status: number): string {
  if (mode === "local") {
    return (
      `O backend local respondeu HTTP ${status} em ${HEALTH_PATH}: o contêiner está de pé, ` +
      "mas o serviço não está saudável. Veja `docker compose logs -f` antes de tentar de novo."
    );
  }
  if (mode === "tunnel") {
    return (
      `O túnel ${hostOf(url)} respondeu HTTP ${status}. ` +
      "Em 404 o ngrok está no ar e o Docker por trás dele não; em 502 o ngrok não alcança a porta 8000. " +
      "Confira o contêiner antes de tentar de novo."
    );
  }
  return (
    `As rotas de API do Next responderam HTTP ${status} em ${HEALTH_PATH}. ` +
    "Recarregue a página; se persistir, o deploy está fora do ar."
  );
}

/**
 * Sonda um modo. É a única fonte da verdade sobre disponibilidade — a detecção
 * automática e a troca manual chamam esta mesma função, para que o clique
 * manual não possa contornar a checagem que a detecção faz.
 */
async function probeMode(mode: DeploymentMode, tunnelUrl: string): Promise<ProbeResult> {
  if (mode === "tunnel" && !tunnelUrl) {
    return {
      ok: false,
      reason:
        "Nenhum túnel configurado: defina NEXT_PUBLIC_BACKEND_URL com a URL pública do ngrok " +
        "no ambiente do frontend e recarregue a página.",
    };
  }

  const base = mode === "local" ? LOCAL_URL : mode === "tunnel" ? tunnelUrl : "";
  const url = `${base}${HEALTH_PATH}`;
  const budget = PROBE_TIMEOUT_MS[mode];

  try {
    const t0 = performance.now();
    const r = await fetch(url, {
      headers: mode === "tunnel" ? { "ngrok-skip-browser-warning": "true" } : undefined,
      signal: timeoutSignal(budget),
    });
    if (!r.ok) return { ok: false, reason: unhealthyReason(mode, url, r.status) };
    return { ok: true, ms: Math.round(performance.now() - t0) };
  } catch (err) {
    return { ok: false, reason: unreachableReason(mode, url, budget, isTimeout(err)) };
  }
}

/* ── Provider ───────────────────────────────────────────────────────── */

export function DeploymentModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<DeploymentMode>("cloud");
  const [detecting, setDetecting] = useState(true);
  const [probingMode, setProbingMode] = useState<DeploymentMode | null>(null);
  const [refusal, setRefusal] = useState<ModeRefusal | null>(null);
  const [healthLatencyMs, setHealthLatencyMs] = useState<number | null>(null);
  const measuredRef = useRef<{ mode: DeploymentMode; ms: number } | null>(null);
  const aliveRef = useRef(true);
  /** Só a sonda mais recente pode aplicar resultado — cliques rápidos e a
   *  detecção automática não podem se atropelar. */
  const probeTokenRef = useRef(0);

  const tunnelUrl = process.env.NEXT_PUBLIC_BACKEND_URL || "";

  const apply = useCallback((m: DeploymentMode, ms: number | null) => {
    if (ms !== null) measuredRef.current = { mode: m, ms };
    setModeState(m);
    setHealthLatencyMs(ms ?? (measuredRef.current?.mode === m ? measuredRef.current.ms : null));
    setRefusal(null);
    try {
      localStorage.setItem(LS_KEY, m);
    } catch {
      /* cota estourada ou modo privado: a preferência é conveniência, não dado */
    }
  }, []);

  // Detecção automática na montagem: localhost, depois túnel, e por fim nuvem
  // (que é o fallback declarado — por isso entra sem latência medida, e a
  // barra mostra "—" em vez de inventar um número).
  useEffect(() => {
    aliveRef.current = true;
    const token = ++probeTokenRef.current;

    async function detect() {
      for (const candidate of ["local", "tunnel"] as const) {
        const result = await probeMode(candidate, tunnelUrl);
        if (!aliveRef.current || probeTokenRef.current !== token) return;
        if (result.ok) {
          apply(candidate, result.ms);
          setDetecting(false);
          return;
        }
      }
      apply("cloud", null);
      setDetecting(false);
    }

    void detect();

    return () => {
      aliveRef.current = false;
    };
  }, [tunnelUrl, apply]);

  /**
   * Troca de modo **verificada**. Antes, `setMode` aplicava o modo pedido
   * direto: o clique manual contornava a detecção e a interface afirmava
   * "FEniCSx (Docker Local)" sem Docker nenhum do outro lado. Agora o modo só
   * muda se o alvo responder; a recusa mantém o modo atual (ninguém fica preso
   * sem solver) e diz o motivo e o conserto.
   */
  const setMode = useCallback(
    (m: DeploymentMode) => {
      const token = ++probeTokenRef.current;
      setProbingMode(m);
      setRefusal(null);

      void probeMode(m, tunnelUrl).then((result) => {
        if (!aliveRef.current || probeTokenRef.current !== token) return;
        setProbingMode(null);
        setDetecting(false);
        if (result.ok) apply(m, result.ms);
        else setRefusal({ mode: m, reason: result.reason });
      });
    },
    [tunnelUrl, apply],
  );

  const dismissRefusal = useCallback(() => setRefusal(null), []);

  const backendUrl =
    mode === "local" ? LOCAL_URL :
    mode === "tunnel" ? tunnelUrl :
    "";

  const solverLabel =
    mode === "local" ? "FEniCSx (Docker Local)" :
    mode === "tunnel" ? "FEniCSx (Docker via Tunnel)" :
    "Analítico (Terzaghi)";

  const routeLabel =
    mode === "local" ? "Browser -> localhost:8000 -> Celery -> Worker (DOLFINx)" :
    mode === "tunnel" ? `Browser -> Vercel -> ${tunnelUrl.replace("https://", "")} -> Docker -> Worker (DOLFINx)` :
    "Browser -> Vercel API Routes -> Terzaghi TypeScript";

  return (
    <Ctx.Provider
      value={{
        mode,
        setMode,
        probingMode,
        refusal,
        dismissRefusal,
        detecting,
        backendUrl,
        solverLabel,
        routeLabel,
        healthLatencyMs,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}

/* ── Banner ─────────────────────────────────────────────────────────── */

export function DeploymentModeBanner() {
  const { solverLabel } = useDeploymentMode();

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 12px",
        background: "rgba(34,197,94,0.08)",
        borderBottom: "1px solid rgba(34,197,94,0.2)",
        fontSize: 11,
        fontFamily: "var(--font-mono, monospace)",
        color: "var(--text-secondary, #a0a0b0)",
        flexShrink: 0,
      }}
    >
      <span style={{ fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em" }}>
        {solverLabel}
      </span>
    </div>
  );
}
