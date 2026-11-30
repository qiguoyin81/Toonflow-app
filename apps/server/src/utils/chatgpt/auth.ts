import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import { z } from "zod";
import { requestNetwork } from "@/utils/network/transport";
import { readChatgptRecord, withChatgptStorage, writeChatgptRecord } from "./storage";

const issuer = "https://auth.openai.com";
const resource = "https://api.openai.com/v1";
const scope = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const credentialSchema = z.object({
  clientId: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/), subject: z.string().min(1),
  email: z.string().optional(), idToken: z.string().min(1), accessToken: z.string().min(1),
  refreshToken: z.string().min(1), expiresAt: z.number().finite(), earliestRefreshAt: z.number().finite().optional(), scopes: z.array(z.string()),
});
const stateSchema = z.object({
  hostId: z.string().regex(/^urn:uuid:[a-f0-9-]{36}$/),
  credential: credentialSchema.optional(), pendingClientId: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/).optional(),
  pendingRefresh: z.unknown().optional(),
});
type Credential = z.infer<typeof credentialSchema>;
type SavedState = z.infer<typeof stateSchema>;
type Discovery = { authorization_endpoint: string; token_endpoint: string; jwks_uri: string };
let discovery: Promise<Discovery> | undefined;
let signingIn = false;
let signInError = "";
let authorizationUrl = "";

function randomValue() { return randomBytes(32).toString("base64url"); }

async function readState(): Promise<SavedState> {
  const saved = await readChatgptRecord();
  return saved === undefined ? { hostId: `urn:uuid:${randomUUID()}` } : stateSchema.parse(saved);
}

async function getDiscovery(): Promise<Discovery> {
  discovery ??= (async () => {
    const response = await requestNetwork(`${issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(15000), redirect: "error" });
    if (!response.ok) throw new Error("无法读取 ChatGPT 授权配置");
    const value = z.object({ issuer: z.literal(issuer), authorization_endpoint: z.url(), token_endpoint: z.url(), jwks_uri: z.url() }).parse(await response.json());
    for (const url of [value.authorization_endpoint, value.token_endpoint, value.jwks_uri]) {
      if (new URL(url).origin !== issuer) throw new Error("ChatGPT 授权配置无效");
    }
    return value;
  })().catch(error => { discovery = undefined; throw error; });
  return discovery;
}

async function verifyIdentity(idToken: string, clientId: string, nonce?: string, receivedAt?: number) {
  const config = await getDiscovery();
  const keys = createRemoteJWKSet(new URL(config.jwks_uri), {
    timeoutDuration: 15000,
    [customFetch]: (url, options) => requestNetwork(url, { ...options, redirect: "error" }) as Promise<Response>,
  });
  const { payload } = await jwtVerify(idToken, keys, {
    issuer, audience: clientId, algorithms: ["RS256"], requiredClaims: ["iss", "aud", "exp", "iat", "sub"], clockTolerance: 5,
    ...(receivedAt === undefined ? {} : { currentDate: new Date(receivedAt) }),
  });
  if (!payload.sub || (nonce !== undefined && payload.nonce !== nonce) ||
    (payload.azp !== undefined && payload.azp !== clientId) ||
    (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId)) throw new Error("ChatGPT 身份验证失败");
  return { subject: payload.sub, ...(typeof payload.email === "string" ? { email: payload.email } : {}) };
}

const tokenSchema = z.object({
  access_token: z.string().min(1), refresh_token: z.string().min(1), id_token: z.string().min(1),
  token_type: z.string().refine(value => value.toLowerCase() === "bearer"), expires_in: z.number().positive().finite(), scope: z.string(),
  earliest_refresh_at: z.union([z.number().finite(), z.string()]).optional(),
});

async function exchange(body: URLSearchParams, onResponse?: (response: unknown, receivedAt: number) => Promise<void>) {
  const config = await getDiscovery();
  const response = await requestNetwork(config.token_endpoint, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body,
    signal: AbortSignal.timeout(30000), redirect: "error",
  });
  if (!response.ok) {
    if (body.get("grant_type") === "refresh_token") {
      const rejection = z.object({ error: z.string() }).safeParse(await response.json().catch(() => null));
      if (response.status === 401 || (rejection.success && rejection.data.error === "invalid_grant")) {
        throw Object.assign(new Error("ChatGPT 授权已过期，请重新连接"), { status: 401 });
      }
      if (response.status === 403) throw Object.assign(new Error("ChatGPT 授权被拒绝，请检查账号权限"), { status: 403 });
    }
    throw new Error("ChatGPT 授权或令牌刷新失败，请检查账号状态后重试");
  }
  const value: unknown = await response.json();
  const receivedAt = Date.now();
  await onResponse?.(value, receivedAt);
  return { token: tokenSchema.parse(value), receivedAt };
}

function toCredential(clientId: string, token: z.infer<typeof tokenSchema>, identity: Awaited<ReturnType<typeof verifyIdentity>>, receivedAt: number): Credential {
  const scopes = token.scope.split(/\s+/).filter(Boolean);
  if (!scopes.includes("chatgpt.tokens.use.direct")) throw new Error("未获得 ChatGPT 套餐使用授权");
  const earliest = typeof token.earliest_refresh_at === "number" ? token.earliest_refresh_at * 1000
    : token.earliest_refresh_at === undefined ? undefined : Date.parse(token.earliest_refresh_at);
  if (earliest !== undefined && !Number.isFinite(earliest)) throw new Error("ChatGPT 令牌刷新时间无效");
  return credentialSchema.parse({ clientId, ...identity, idToken: token.id_token, accessToken: token.access_token,
    refreshToken: token.refresh_token, expiresAt: receivedAt + token.expires_in * 1000, earliestRefreshAt: earliest, scopes });
}

export async function getChatgptStatus() {
  return withChatgptStorage(async () => {
    const saved = await readChatgptRecord();
    const state = saved === undefined ? undefined : stateSchema.parse(saved);
    const credential = state?.credential;
    return { connected: !!credential, connecting: signingIn, email: credential?.email ?? "", error: signInError };
  });
}

export async function getChatgptAccessToken(): Promise<string> {
  return withChatgptStorage(async () => {
    if (signingIn) throw new Error("ChatGPT 正在连接，请稍后重试");
    const saved = await readChatgptRecord();
    if (saved === undefined) throw new Error("请先连接 ChatGPT 账号");
    const state = stateSchema.parse(saved);
    let credential = state.credential;
    if (!credential) throw new Error("请先连接 ChatGPT 账号");
    if (state.pendingRefresh !== undefined) {
      const checkpoint = z.object({ response: z.unknown(), receivedAt: z.number().finite().nonnegative() }).safeParse(state.pendingRefresh);
      // ACT: 旧版本检查点没有接收时间，按已过期处理，避免延长令牌实际有效期。
      const response = checkpoint.success ? checkpoint.data.response : state.pendingRefresh;
      const receivedAt = checkpoint.success ? checkpoint.data.receivedAt : 0;
      const token = tokenSchema.parse(response);
      const identity = await verifyIdentity(token.id_token, credential.clientId, undefined, checkpoint.success ? receivedAt : undefined);
      if (identity.subject !== credential.subject) throw new Error("ChatGPT 账号身份不匹配，已保留凭据");
      credential = toCredential(credential.clientId, token, identity, receivedAt);
      await writeChatgptRecord({ hostId: state.hostId, credential });
    }
    if (credential.expiresAt > Date.now() + 60000) return credential.accessToken;
    if (credential.earliestRefreshAt && credential.earliestRefreshAt > Date.now()) {
      if (credential.expiresAt > Date.now()) return credential.accessToken;
      throw new Error("ChatGPT 令牌尚未到可刷新时间，请稍后重试");
    }
    // 成功响应可能已轮换令牌，先加密保存原始结果，再校验字段和身份；异常时禁止使用旧令牌。
    const { token, receivedAt } = await exchange(new URLSearchParams({ grant_type: "refresh_token", client_id: credential.clientId,
      refresh_token: credential.refreshToken, resource }), async (response, receivedAt) => writeChatgptRecord({ hostId: state.hostId, credential, pendingRefresh: { response, receivedAt } }));
    const identity = await verifyIdentity(token.id_token, credential.clientId);
    if (identity.subject !== credential.subject) throw new Error("ChatGPT 账号身份不匹配，已保留凭据");
    const next = toCredential(credential.clientId, token, identity, receivedAt);
    await writeChatgptRecord({ hostId: state.hostId, credential: next });
    return next.accessToken;
  });
}

export async function startChatgptSignIn() {
  if (signingIn) {
    if (authorizationUrl) return { url: authorizationUrl };
    throw new Error("ChatGPT 授权正在准备，请稍后重试");
  }
  signingIn = true;
  signInError = "";
  try {
    const config = await getDiscovery();
    const saved = await withChatgptStorage(async () => {
      const state = await readState();
      await writeChatgptRecord(state);
      return state;
    });
    const stateValue = randomValue();
    const nonce = randomValue();
    const verifier = randomValue();
    const clientId = saved.credential?.clientId ?? saved.pendingClientId;
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const server = createServer((req, res) => {
      let url: URL;
      try { url = new URL(req.url ?? "/", "http://127.0.0.1"); }
      catch { return void res.writeHead(400).end(); }
      if (settled || req.method !== "GET" || url.pathname !== "/auth/callback" || req.headers.host !== `127.0.0.1:${port}`) return void res.writeHead(404).end();
      const returned = url.searchParams.getAll("state");
      const actual = Buffer.from(returned[0] ?? "");
      const expected = Buffer.from(stateValue);
      if (returned.length !== 1 || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return void res.writeHead(400).end("Invalid state");
      settled = true;
      authorizationUrl = "";
      const script = 'history.replaceState(null,"","/auth/complete")';
      const scriptHash = createHash("sha256").update(script).digest("base64");
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Content-Security-Policy", `default-src 'none'; script-src 'sha256-${scriptHash}'; frame-ancestors 'none'; base-uri 'none'`);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(`<!doctype html><title>Toonflow</title><p>请返回 Toonflow 查看连接结果。</p><script>${script}</script>`);
      server.close();
      clearTimeout(timer);
      void (async () => {
        const ids = url.searchParams.getAll("client_id");
        const codes = url.searchParams.getAll("code");
        const issued = ids[0] ?? clientId;
        if (url.searchParams.has("error") || codes.length !== 1 || ids.length > 1 || !issued ||
          !/^[a-zA-Z0-9_-]{1,200}$/.test(issued) || issued === "dynamic_agent_client" || (clientId && issued !== clientId)) throw new Error("ChatGPT 授权未完成");
        await withChatgptStorage(async () => { const current = await readState(); await writeChatgptRecord({ ...current, pendingClientId: issued }); });
        const { token, receivedAt } = await exchange(new URLSearchParams({ grant_type: "authorization_code", client_id: issued, code: codes[0]!,
          code_verifier: verifier, redirect_uri: redirectUri, resource }));
        const identity = await verifyIdentity(token.id_token, issued, nonce);
        if (saved.credential && saved.credential.subject !== identity.subject) throw new Error("ChatGPT 账号身份不匹配");
        const credential = toCredential(issued, token, identity, receivedAt);
        await withChatgptStorage(async () => { const current = await readState(); await writeChatgptRecord({ hostId: current.hostId, credential }); });
      })().catch(() => { signInError = "ChatGPT 授权失败，请重新连接"; }).finally(() => { signingIn = false; });
    });
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", () => resolve()); });
    const address = server.address();
    if (!address || typeof address === "string") { server.close(); throw new Error("无法启动本机授权回调"); }
    const port = address.port;
    const redirectUri = `http://127.0.0.1:${port}/auth/callback`;
    timer = setTimeout(() => { settled = true; server.close(); authorizationUrl = ""; signInError = "ChatGPT 授权超时，请重试"; signingIn = false; }, 10 * 60 * 1000);
    timer.unref();
    const url = new URL(config.authorization_endpoint);
    url.search = new URLSearchParams({ client_id: clientId ?? "dynamic_agent_client", response_type: "code", redirect_uri: redirectUri,
      scope, resource, state: stateValue, nonce, code_challenge_method: "S256", code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      ext_agent_host_id: saved.hostId, ...(!clientId ? { agent_name_hint: "Toonflow" } : {}) }).toString();
    authorizationUrl = url.href;
    return { url: authorizationUrl };
  } catch (error) { signingIn = false; throw error; }
}
