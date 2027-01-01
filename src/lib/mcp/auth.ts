import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";

/** How Crosstalk gets into a server. Stored encrypted. */
export type McpAuth = {
  /** A key typed in by the user, sent as a bearer token. Used instead of signing in. */
  key?: string;
  /** The rest belongs to a sign-in through the browser. */
  redirectUrl?: string;
  state?: string;
  codeVerifier?: string;
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
};

export const MCP_CALLBACK_PATH = "/api/mcp-servers/callback";

/** Keeps a server's sign-in in `auth` and passes every change to `save`. */
export function createSignIn(
  auth: McpAuth,
  save: (auth: McpAuth) => Promise<void>,
): OAuthClientProvider & { authorizeUrl: string | null } {
  const change = async (patch: Partial<McpAuth>) => {
    Object.assign(auth, patch);
    await save(auth);
  };
  return {
    authorizeUrl: null,
    get redirectUrl() {
      return auth.redirectUrl;
    },
    get clientMetadata() {
      return {
        client_name: "Crosstalk",
        redirect_uris: auth.redirectUrl ? [auth.redirectUrl] : [],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      };
    },
    state: () => auth.state ?? "",
    clientInformation: () => auth.client,
    saveClientInformation: (client) => change({ client }),
    tokens: () => auth.tokens,
    saveTokens: (tokens) => change({ tokens }),
    redirectToAuthorization(url) {
      this.authorizeUrl = url.toString();
    },
    saveCodeVerifier: (codeVerifier) => change({ codeVerifier }),
    codeVerifier: () => auth.codeVerifier ?? "",
    async invalidateCredentials(scope) {
      if (scope === "all" || scope === "client") await change({ client: undefined });
      if (scope === "all" || scope === "tokens") await change({ tokens: undefined });
      if (scope === "all" || scope === "verifier") await change({ codeVerifier: undefined });
    },
  };
}
