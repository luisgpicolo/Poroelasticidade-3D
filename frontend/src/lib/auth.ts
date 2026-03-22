/**
 * Keycloak OAuth2/OIDC integration with PKCE authorization code flow.
 *
 * Provides:
 * - PKCE authorization code flow (no client secret in browser)
 * - Token storage in httpOnly cookies (via backend proxy) or memory
 * - Silent refresh via hidden iframe
 * - Login / logout functions
 * - Auth context provider for React
 * - Protected route wrapper component
 */

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface KeycloakConfig {
  url: string;
  realm: string;
  clientId: string;
}

const defaultConfig: KeycloakConfig = {
  url: process.env.NEXT_PUBLIC_KEYCLOAK_URL || "http://localhost:8080",
  realm: process.env.NEXT_PUBLIC_KEYCLOAK_REALM || "poroelasticidade",
  clientId: process.env.NEXT_PUBLIC_KEYCLOAK_CLIENT_ID || "frontend-app",
};

function buildEndpoints(config: KeycloakConfig) {
  const base = `${config.url}/realms/${config.realm}/protocol/openid-connect`;
  return {
    authorization: `${base}/auth`,
    token: `${base}/token`,
    logout: `${base}/logout`,
    userinfo: `${base}/userinfo`,
    jwks: `${base}/certs`,
  };
}

// ---------------------------------------------------------------------------
// PKCE helpers
// ---------------------------------------------------------------------------

function generateRandomString(length: number): string {
  const array = new Uint8Array(length);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(36).padStart(2, "0"))
    .join("")
    .substring(0, length);
}

async function generateCodeChallenge(verifier: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// ---------------------------------------------------------------------------
// Token types
// ---------------------------------------------------------------------------

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  idToken: string | null;
  expiresIn: number;
  refreshExpiresIn: number;
  tokenType: string;
}

export interface UserInfo {
  sub: string;
  email: string;
  emailVerified: boolean;
  preferredUsername: string;
  name: string;
  givenName: string;
  familyName: string;
  roles: string[];
}

export type AuthRole = "Admin" | "Engineer" | "Viewer";

// ---------------------------------------------------------------------------
// Token parsing
// ---------------------------------------------------------------------------

function parseJwt(token: string): Record<string, unknown> {
  const base64Url = token.split(".")[1];
  if (!base64Url) throw new Error("Invalid JWT token");
  const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
  const jsonPayload = decodeURIComponent(
    atob(base64)
      .split("")
      .map((c) => "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2))
      .join("")
  );
  return JSON.parse(jsonPayload);
}

function extractRoles(claims: Record<string, unknown>): string[] {
  const realmAccess = claims.realm_access as
    | { roles?: string[] }
    | undefined;
  return realmAccess?.roles ?? [];
}

function isTokenExpired(token: string, bufferSeconds = 30): boolean {
  try {
    const claims = parseJwt(token);
    const exp = claims.exp as number;
    return Date.now() >= (exp - bufferSeconds) * 1000;
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------
// KeycloakAuth client
// ---------------------------------------------------------------------------

const STORAGE_PREFIX = "kc_auth_";
const CODE_VERIFIER_KEY = `${STORAGE_PREFIX}code_verifier`;
const STATE_KEY = `${STORAGE_PREFIX}state`;
const REDIRECT_KEY = `${STORAGE_PREFIX}redirect_uri`;

export class KeycloakAuth {
  private config: KeycloakConfig;
  private endpoints: ReturnType<typeof buildEndpoints>;
  private tokens: TokenSet | null = null;
  private userInfo: UserInfo | null = null;
  private refreshTimer: ReturnType<typeof setTimeout> | null = null;
  private onAuthChange: ((authenticated: boolean) => void) | null = null;

  constructor(config?: Partial<KeycloakConfig>) {
    this.config = { ...defaultConfig, ...config };
    this.endpoints = buildEndpoints(this.config);
  }

  // -----------------------------------------------------------------------
  // Public API
  // -----------------------------------------------------------------------

  /**
   * Register a callback invoked when authentication state changes.
   */
  setOnAuthChange(callback: (authenticated: boolean) => void): void {
    this.onAuthChange = callback;
  }

  /**
   * Initiate the PKCE authorization code flow by redirecting to Keycloak.
   */
  async login(redirectUri?: string): Promise<void> {
    const codeVerifier = generateRandomString(64);
    const codeChallenge = await generateCodeChallenge(codeVerifier);
    const state = generateRandomString(32);

    const finalRedirect = redirectUri || `${window.location.origin}/auth/callback`;

    // Persist PKCE state in sessionStorage (survives redirect).
    sessionStorage.setItem(CODE_VERIFIER_KEY, codeVerifier);
    sessionStorage.setItem(STATE_KEY, state);
    sessionStorage.setItem(REDIRECT_KEY, finalRedirect);

    const params = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId,
      redirect_uri: finalRedirect,
      scope: "openid profile email",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });

    window.location.href = `${this.endpoints.authorization}?${params}`;
  }

  /**
   * Handle the OAuth2 callback: exchange the authorization code for tokens.
   * Call this from your /auth/callback page.
   */
  async handleCallback(): Promise<TokenSet> {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    const error = params.get("error");

    if (error) {
      const errorDesc = params.get("error_description") || error;
      throw new Error(`OAuth2 error: ${errorDesc}`);
    }

    if (!code) {
      throw new Error("No authorization code in callback URL");
    }

    const savedState = sessionStorage.getItem(STATE_KEY);
    if (state !== savedState) {
      throw new Error("State mismatch: possible CSRF attack");
    }

    const codeVerifier = sessionStorage.getItem(CODE_VERIFIER_KEY);
    if (!codeVerifier) {
      throw new Error("Missing code verifier");
    }

    const redirectUri =
      sessionStorage.getItem(REDIRECT_KEY) ||
      `${window.location.origin}/auth/callback`;

    const body = new URLSearchParams({
      grant_type: "authorization_code",
      client_id: this.config.clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    });

    const response = await fetch(this.endpoints.token, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });

    if (!response.ok) {
      const errorBody = await response.text();
      throw new Error(`Token exchange failed: ${errorBody}`);
    }

    const data = await response.json();
    this.tokens = {
      accessToken: data.access_token,
      refreshToken: data.refresh_token || null,
      idToken: data.id_token || null,
      expiresIn: data.expires_in,
      refreshExpiresIn: data.refresh_expires_in || 0,
      tokenType: data.token_type,
    };

    // Clean up session storage.
    sessionStorage.removeItem(CODE_VERIFIER_KEY);
    sessionStorage.removeItem(STATE_KEY);
    sessionStorage.removeItem(REDIRECT_KEY);

    this.scheduleRefresh();
    this.onAuthChange?.(true);

    return this.tokens;
  }

  /**
   * Silently refresh the access token using the refresh token.
   */
  async refreshAccessToken(): Promise<TokenSet | null> {
    if (!this.tokens?.refreshToken) {
      this.onAuthChange?.(false);
      return null;
    }

    const body = new URLSearchParams({
      grant_type: "refresh_token",
      client_id: this.config.clientId,
      refresh_token: this.tokens.refreshToken,
    });

    try {
      const response = await fetch(this.endpoints.token, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });

      if (!response.ok) {
        this.tokens = null;
        this.onAuthChange?.(false);
        return null;
      }

      const data = await response.json();
      this.tokens = {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || this.tokens.refreshToken,
        idToken: data.id_token || this.tokens.idToken,
        expiresIn: data.expires_in,
        refreshExpiresIn: data.refresh_expires_in || 0,
        tokenType: data.token_type,
      };

      this.scheduleRefresh();
      return this.tokens;
    } catch {
      this.tokens = null;
      this.onAuthChange?.(false);
      return null;
    }
  }

  /**
   * Attempt silent refresh using a hidden iframe (SSO session).
   */
  async silentRefresh(): Promise<TokenSet | null> {
    // First try token refresh endpoint.
    const refreshed = await this.refreshAccessToken();
    if (refreshed) return refreshed;

    // Fallback: iframe-based silent auth (prompt=none).
    return new Promise((resolve) => {
      const iframe = document.createElement("iframe");
      iframe.style.display = "none";

      const state = generateRandomString(32);
      const redirectUri = `${window.location.origin}/auth/silent-callback`;

      const params = new URLSearchParams({
        response_type: "code",
        client_id: this.config.clientId,
        redirect_uri: redirectUri,
        scope: "openid",
        state,
        prompt: "none",
      });

      iframe.src = `${this.endpoints.authorization}?${params}`;

      const timeout = setTimeout(() => {
        document.body.removeChild(iframe);
        resolve(null);
      }, 10000);

      const handler = (event: MessageEvent) => {
        if (event.origin !== window.location.origin) return;
        if (event.data?.type === "silent-auth-callback") {
          clearTimeout(timeout);
          window.removeEventListener("message", handler);
          document.body.removeChild(iframe);
          if (event.data.tokens) {
            this.tokens = event.data.tokens;
            this.scheduleRefresh();
            this.onAuthChange?.(true);
            resolve(this.tokens);
          } else {
            resolve(null);
          }
        }
      };

      window.addEventListener("message", handler);
      document.body.appendChild(iframe);
    });
  }

  /**
   * Log the user out from both the app and Keycloak.
   */
  async logout(redirectUri?: string): Promise<void> {
    this.clearRefreshTimer();

    const logoutUrl = new URL(this.endpoints.logout);
    logoutUrl.searchParams.set("client_id", this.config.clientId);
    logoutUrl.searchParams.set(
      "post_logout_redirect_uri",
      redirectUri || window.location.origin
    );

    if (this.tokens?.idToken) {
      logoutUrl.searchParams.set("id_token_hint", this.tokens.idToken);
    }

    this.tokens = null;
    this.userInfo = null;
    this.onAuthChange?.(false);

    window.location.href = logoutUrl.toString();
  }

  /**
   * Fetch user info from the Keycloak userinfo endpoint.
   */
  async fetchUserInfo(): Promise<UserInfo | null> {
    if (!this.tokens?.accessToken) return null;

    try {
      const response = await fetch(this.endpoints.userinfo, {
        headers: { Authorization: `Bearer ${this.tokens.accessToken}` },
      });

      if (!response.ok) return null;

      const data = await response.json();
      const claims = parseJwt(this.tokens.accessToken);

      this.userInfo = {
        sub: data.sub,
        email: data.email || "",
        emailVerified: data.email_verified || false,
        preferredUsername: data.preferred_username || "",
        name: data.name || "",
        givenName: data.given_name || "",
        familyName: data.family_name || "",
        roles: extractRoles(claims),
      };

      return this.userInfo;
    } catch {
      return null;
    }
  }

  // -----------------------------------------------------------------------
  // Accessors
  // -----------------------------------------------------------------------

  get accessToken(): string | null {
    if (!this.tokens?.accessToken) return null;
    if (isTokenExpired(this.tokens.accessToken)) return null;
    return this.tokens.accessToken;
  }

  get isAuthenticated(): boolean {
    return this.accessToken !== null;
  }

  get currentUser(): UserInfo | null {
    return this.userInfo;
  }

  get currentRoles(): string[] {
    if (!this.tokens?.accessToken) return [];
    try {
      const claims = parseJwt(this.tokens.accessToken);
      return extractRoles(claims);
    } catch {
      return [];
    }
  }

  hasRole(role: AuthRole): boolean {
    return this.currentRoles.includes(role);
  }

  hasAnyRole(roles: AuthRole[]): boolean {
    const current = this.currentRoles;
    return roles.some((r) => current.includes(r));
  }

  /**
   * Return the Authorization header value, or null if not authenticated.
   */
  getAuthHeader(): string | null {
    const token = this.accessToken;
    return token ? `Bearer ${token}` : null;
  }

  // -----------------------------------------------------------------------
  // Private helpers
  // -----------------------------------------------------------------------

  private scheduleRefresh(): void {
    this.clearRefreshTimer();
    if (!this.tokens) return;

    // Refresh 30 seconds before expiry.
    const refreshIn = Math.max((this.tokens.expiresIn - 30) * 1000, 10000);
    this.refreshTimer = setTimeout(() => {
      this.refreshAccessToken().catch(console.error);
    }, refreshIn);
  }

  private clearRefreshTimer(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = null;
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton instance
// ---------------------------------------------------------------------------

let _instance: KeycloakAuth | null = null;

export function getKeycloakAuth(config?: Partial<KeycloakConfig>): KeycloakAuth {
  if (!_instance) {
    _instance = new KeycloakAuth(config);
  }
  return _instance;
}

// ---------------------------------------------------------------------------
// React integration (hooks + context)
// ---------------------------------------------------------------------------

// These are exported as plain functions/types so they work whether the
// consuming code uses React or not. The actual React context and hooks
// are below.

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

export interface AuthContextValue {
  isAuthenticated: boolean;
  isLoading: boolean;
  user: UserInfo | null;
  roles: string[];
  login: (redirectUri?: string) => Promise<void>;
  logout: (redirectUri?: string) => Promise<void>;
  getAccessToken: () => string | null;
  hasRole: (role: AuthRole) => boolean;
  hasAnyRole: (roles: AuthRole[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  config,
}: {
  children: ReactNode;
  config?: Partial<KeycloakConfig>;
}) {
  const auth = useMemo(() => getKeycloakAuth(config), [config]);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [user, setUser] = useState<UserInfo | null>(null);

  useEffect(() => {
    auth.setOnAuthChange((authenticated) => {
      setIsAuthenticated(authenticated);
      if (authenticated) {
        auth.fetchUserInfo().then(setUser);
      } else {
        setUser(null);
      }
    });

    // Try silent refresh on mount.
    auth
      .silentRefresh()
      .then((tokens) => {
        if (tokens) {
          setIsAuthenticated(true);
          return auth.fetchUserInfo().then(setUser);
        }
      })
      .finally(() => setIsLoading(false));
  }, [auth]);

  const login = useCallback(
    (redirectUri?: string) => auth.login(redirectUri),
    [auth]
  );

  const logout = useCallback(
    (redirectUri?: string) => auth.logout(redirectUri),
    [auth]
  );

  const getAccessToken = useCallback(() => auth.accessToken, [auth]);

  const hasRole = useCallback(
    (role: AuthRole) => auth.hasRole(role),
    [auth]
  );

  const hasAnyRole = useCallback(
    (roles: AuthRole[]) => auth.hasAnyRole(roles),
    [auth]
  );

  const roles = useMemo(() => auth.currentRoles, [auth, isAuthenticated]);

  const value: AuthContextValue = useMemo(
    () => ({
      isAuthenticated,
      isLoading,
      user,
      roles,
      login,
      logout,
      getAccessToken,
      hasRole,
      hasAnyRole,
    }),
    [isAuthenticated, isLoading, user, roles, login, logout, getAccessToken, hasRole, hasAnyRole]
  );

  return React.createElement(AuthContext.Provider, { value }, children);
}

/**
 * Hook to access the auth context.
 */
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return ctx;
}

// ---------------------------------------------------------------------------
// Protected route component
// ---------------------------------------------------------------------------

export interface ProtectedRouteProps {
  children: ReactNode;
  roles?: AuthRole[];
  fallback?: ReactNode;
  loginRedirect?: boolean;
}

/**
 * Wrapper component that only renders children if the user is authenticated
 * and (optionally) has the required role(s).
 */
export function ProtectedRoute({
  children,
  roles,
  fallback,
  loginRedirect = true,
}: ProtectedRouteProps) {
  const { isAuthenticated, isLoading, hasAnyRole, login } = useAuth();

  useEffect(() => {
    if (!isLoading && !isAuthenticated && loginRedirect) {
      login();
    }
  }, [isLoading, isAuthenticated, loginRedirect, login]);

  if (isLoading) {
    return fallback ?? React.createElement("div", null, "Loading...");
  }

  if (!isAuthenticated) {
    return (
      fallback ??
      React.createElement("div", null, "Redirecting to login...")
    );
  }

  if (roles && roles.length > 0 && !hasAnyRole(roles)) {
    return (
      fallback ??
      React.createElement(
        "div",
        null,
        "Access denied. You do not have the required permissions."
      )
    );
  }

  return React.createElement(React.Fragment, null, children);
}
