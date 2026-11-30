import { createReadStream, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { mkdtemp, mkdir, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { randomBytes, createHash, createHmac, timingSafeEqual, createCipheriv, createDecipheriv } from "node:crypto";
import { dirname, extname, join, normalize, relative, resolve, sep } from "node:path";
import yauzl from "yauzl";

const root = join(process.cwd(), "dist");
const dataDir = process.env.DATA_DIR || "/data";
const accessFile = join(dataDir, "authorized-users.json");
const port = Number(process.env.PORT || 3000);
const sessionTtl = 12 * 60 * 60;
const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
};

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function cookieOptions(maxAge) {
  return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${process.env.NODE_ENV === "production" ? "; Secure" : ""}`;
}

function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map(part => {
    const index = part.indexOf("=");
    return index < 0 ? ["", ""] : [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

function sign(value) {
  return createHmac("sha256", required("SESSION_SECRET")).update(value).digest("base64url");
}

function safeEqual(left, right) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function createSession(user) {
  const payload = Buffer.from(JSON.stringify({
    id: user.id,
    username: user.username,
    exp: Math.floor(Date.now() / 1000) + sessionTtl,
  })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function readSession(request) {
  const token = parseCookies(request.headers.cookie).railwaymk_session;
  if (!token) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra || !safeEqual(signature, sign(payload))) return null;
  try {
    const user = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!/^\d{17,20}$/.test(user.id) || !Number.isInteger(user.exp) || user.exp <= Date.now() / 1000) return null;
    return user;
  } catch {
    return null;
  }
}

function readAccessList() {
  mkdirSync(dataDir, { recursive: true });
  if (!existsSync(accessFile)) writeFileSync(accessFile, "[]\n", { mode: 0o600 });
  const value = JSON.parse(readFileSync(accessFile, "utf8"));
  if (!Array.isArray(value) || value.some(id => typeof id !== "string" || !/^\d{17,20}$/.test(id))) {
    throw new Error("Authorized user store is invalid");
  }
  return [...new Set(value)];
}

function writeAccessList(users) {
  mkdirSync(dataDir, { recursive: true });
  const temporary = `${accessFile}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, `${JSON.stringify([...new Set(users)].sort())}\n`, { mode: 0o600 });
  renameSync(temporary, accessFile);
}

function sendJson(response, status, data, extraHeaders = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  response.end(JSON.stringify(data));
}

async function readBody(request, maxBytes = 8192) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) throw new Error("Request body too large");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}


const platformFile = join(dataDir, "platform-state.json");
let mutationQueue = Promise.resolve();

function readPlatformStore() {
  mkdirSync(dataDir, { recursive: true });
  if (!existsSync(platformFile)) writeFileSync(platformFile, JSON.stringify({ services: [] }) + "\n", { mode: 0o600 });
  const value = JSON.parse(readFileSync(platformFile, "utf8"));
  if (!value || !Array.isArray(value.services)) throw new Error("Platform store is invalid");
  if (!value.monitoring || typeof value.monitoring !== "object") value.monitoring = {};
  if (!Array.isArray(value.alerts)) value.alerts = [];
  return value;
}

function writePlatformStore(value) {
  const temporary = `${platformFile}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, JSON.stringify(value) + "\n", { mode: 0o600 });
  renameSync(temporary, platformFile);
}

function serializeMutation(operation) {
  const next = mutationQueue.then(operation, operation);
  mutationQueue = next.catch(() => {});
  return next;
}

async function railwayGraphql(query, variables = {}) {
  const token = process.env.RAILWAY_PROJECT_TOKEN || process.env.RAILWAY_API_TOKEN;
  if (!token) {
    const error = new Error("Railway API token is not configured");
    error.status = 503;
    throw error;
  }
  const projectToken = Boolean(process.env.RAILWAY_PROJECT_TOKEN);
  const response = await fetch("https://backboard.railway.com/graphql/v2", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      [projectToken ? "Project-Access-Token" : "Authorization"]: projectToken ? token : `Bearer ${token}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const result = await response.json();
  if (!response.ok || result.errors?.length) {
    const error = new Error(result.errors?.[0]?.message || `Railway API returned HTTP ${response.status}`);
    error.status = response.status === 429 ? 429 : 502;
    throw error;
  }
  return result.data;
}

function serviceConfig() {
  const projectId = process.env.RAILWAY_PROJECT_ID;
  const environmentId = process.env.RAILWAY_ENVIRONMENT_ID;
  if (!projectId || !environmentId) {
    const error = new Error("Shared Railway project is not configured");
    error.status = 503;
    throw error;
  }
  return { projectId, environmentId };
}

async function handleServicesApi(request, response, user) {
  if (request.method === "GET") {
    const store = readPlatformStore();
    const services = store.services.filter(item => item.ownerId === user.id && item.id !== process.env.RAILWAY_SERVICE_ID);
    const summaries = await Promise.all(services.map(async service => {
      const [deploymentResult, metricsResult] = await Promise.allSettled([
        latestDeployments(service.id, 1),
        serviceMetrics(service.id),
      ]);
      const deployment = deploymentResult.status === "fulfilled" ? deploymentResult.value[0] || null : null;
      const metrics = metricsResult.status === "fulfilled" ? metricsResult.value : null;
      let status = "Unknown";
      if (deploymentResult.status === "fulfilled") {
        if (!deployment) status = "Not deployed";
        else if (deployment.status === "SUCCESS") status = "Online";
        else if (["STOPPED", "SLEEPING", "REMOVED"].includes(deployment.status)) status = "Stopped";
        else if (["BUILDING", "DEPLOYING", "INITIALIZING", "QUEUED", "WAITING", "NEEDS_APPROVAL"].includes(deployment.status)) status = "Deploying";
        else if (["FAILED", "CRASHED"].includes(deployment.status)) status = "Warning";
      }
      return {
        id: service.id,
        name: service.name,
        type: service.type,
        createdAt: service.createdAt,
        status,
        deploymentStatus: deployment?.status || null,
        cpu: metrics?.cpuPercentOfLimit ?? null,
        cpuCores: metrics?.cpuCores ?? null,
        memory: metrics?.memoryMB ?? null,
      };
    }));
    sendJson(response, 200, {
      services: summaries,
      quota: {
        website: services.filter(item => item.type === "Website").length,
        bot: services.filter(item => item.type === "Discord Bot").length,
        websiteLimit: 2,
        botLimit: 2,
        totalLimit: 4,
      },
    });
    return;
  }

  if (request.method !== "POST" && request.method !== "DELETE") {
    response.writeHead(405, { Allow: "GET, POST, DELETE" }).end();
    return;
  }

  await serializeMutation(async () => {
    const body = JSON.parse(await readBody(request));
    if (request.method === "DELETE") {
      const id = typeof body.serviceId === "string" ? body.serviceId : "";
      const store = readPlatformStore();
      const owned = store.services.find(item => item.id === id && item.ownerId === user.id && item.id !== process.env.RAILWAY_SERVICE_ID);
      if (!owned) {
        sendJson(response, 404, { error: "サービスが見つかりません。" });
        return;
      }
      await railwayGraphql("mutation deleteService($id: String!) { serviceDelete(id: $id) }", { id });
      store.services = store.services.filter(item => item.id !== id);
      writePlatformStore(store);
      sendJson(response, 200, { deleted: id });
      return;
    }
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const type = body.type;
    if (!name || name.length > 48 || /[\r\n\0]/.test(name)) {
      sendJson(response, 400, { error: "サービス名は1〜48文字で指定してください。" });
      return;
    }
    if (type !== "Website" && type !== "Discord Bot") {
      sendJson(response, 400, { error: "サービス種別が不正です。" });
      return;
    }

    const store = readPlatformStore();
    const owned = store.services.filter(item => item.ownerId === user.id);
    const websiteCount = owned.filter(item => item.type === "Website").length;
    const botCount = owned.filter(item => item.type === "Discord Bot").length;
    if (owned.length >= 4 || (type === "Website" && websiteCount >= 2) || (type === "Discord Bot" && botCount >= 2)) {
      sendJson(response, 409, {
        error: "サービス作成上限に達しています。",
        quota: { website: websiteCount, bot: botCount, websiteLimit: 2, botLimit: 2, totalLimit: 4 },
      });
      return;
    }

    const { projectId } = serviceConfig();
    const suffix = user.id.slice(-6);
    const safeName = name.normalize("NFKD").replace(/[^a-zA-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "service";
    const railwayName = `u${suffix}-${safeName}`.slice(0, 48);
    const data = await railwayGraphql(
      "mutation createService($input: ServiceCreateInput!) { serviceCreate(input: $input) { id name } }",
      { input: { projectId, environmentId: process.env.RAILWAY_ENVIRONMENT_ID, name: railwayName } },
    );
    const created = data.serviceCreate;
    if (!created?.id) throw new Error("Railway did not return a service ID");

    store.services.push({
      id: created.id,
      name,
      railwayName: created.name,
      type,
      ownerId: user.id,
      createdAt: new Date().toISOString(),
    });
    writePlatformStore(store);
    sendJson(response, 201, {
      service: { id: created.id, name, type, createdAt: new Date().toISOString(), status: "Not deployed", cpu: null, memory: null },
      quota: { website: websiteCount + (type === "Website" ? 1 : 0), bot: botCount + (type === "Discord Bot" ? 1 : 0), websiteLimit: 2, botLimit: 2, totalLimit: 4 },
    });
  });
}


const githubConnectionsFile = join(dataDir, "github-connections.json");

function githubEncryptionKey() {
  const key = Buffer.from(required("GITHUB_TOKEN_ENCRYPTION_KEY"), "base64");
  if (key.length !== 32) throw new Error("GITHUB_TOKEN_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
  return key;
}

function encryptGitHubToken(token) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", githubEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: encrypted.toString("base64") };
}

function decryptGitHubToken(value) {
  const decipher = createDecipheriv("aes-256-gcm", githubEncryptionKey(), Buffer.from(value.iv, "base64"));
  decipher.setAuthTag(Buffer.from(value.tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(value.data, "base64")), decipher.final()]).toString("utf8");
}

function readGitHubConnections() {
  if (!existsSync(githubConnectionsFile)) return {};
  const value = JSON.parse(readFileSync(githubConnectionsFile, "utf8"));
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("GitHub connection store is invalid");
  return value;
}

function writeGitHubConnections(value) {
  const temporary = `${githubConnectionsFile}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, JSON.stringify(value) + "\n", { mode: 0o600 });
  renameSync(temporary, githubConnectionsFile);
}

function githubAuthorizedUser(request) {
  const user = readSession(request);
  return user && readAccessList().includes(user.id) ? user : null;
}
async function githubAccessToken(userId) {
  const connections = readGitHubConnections();
  const connection = connections[userId];
  if (!connection) return null;
  if (!connection.expiresAt || Date.parse(connection.expiresAt) > Date.now() + 60000) {
    return decryptGitHubToken(connection.token);
  }
  if (!connection.refreshToken) throw new Error("GitHub access token expired; reconnect GitHub");
  const response = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { "Accept": "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: required("GITHUB_APP_CLIENT_ID"),
      client_secret: required("GITHUB_APP_CLIENT_SECRET"),
      grant_type: "refresh_token",
      refresh_token: decryptGitHubToken(connection.refreshToken),
    }),
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error("GitHub access token refresh failed");
  connection.token = encryptGitHubToken(data.access_token);
  connection.refreshToken = data.refresh_token ? encryptGitHubToken(data.refresh_token) : connection.refreshToken;
  connection.expiresAt = data.expires_in ? new Date(Date.now() + data.expires_in * 1000).toISOString() : null;
  connection.refreshTokenExpiresAt = data.refresh_token_expires_in
    ? new Date(Date.now() + data.refresh_token_expires_in * 1000).toISOString()
    : connection.refreshTokenExpiresAt || null;
  connections[userId] = connection;
  writeGitHubConnections(connections);
  return data.access_token;
}


async function handleGitHubCallback(url, request, response) {
  const cookies = parseCookies(request.headers.cookie);
  const state = url.searchParams.get("state") || "";
  if (!state || !cookies.railwaymk_github_state || !safeEqual(state, cookies.railwaymk_github_state) || !cookies.railwaymk_github_verifier) {
    response.writeHead(400, { "Set-Cookie": [`railwaymk_github_state=; ${cookieOptions(0)}`, `railwaymk_github_verifier=; ${cookieOptions(0)}`] }).end("Invalid GitHub OAuth state");
    return;
  }
  const user = githubAuthorizedUser(request);
  const code = url.searchParams.get("code") || "";
  if (!user || !code) {
    response.writeHead(302, { Location: "/?github=failed", "Set-Cookie": [`railwaymk_github_state=; ${cookieOptions(0)}`, `railwaymk_github_verifier=; ${cookieOptions(0)}`] }).end();
    return;
  }
  const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { "Accept": "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: required("GITHUB_APP_CLIENT_ID"),
      client_secret: required("GITHUB_APP_CLIENT_SECRET"),
      code,
      redirect_uri: required("GITHUB_REDIRECT_URI"),
      code_verifier: cookies.railwaymk_github_verifier,
    }),
  });
  const tokenData = await tokenResponse.json();
  if (!tokenResponse.ok || !tokenData.access_token) throw new Error("GitHub OAuth token exchange failed");
  const profileResponse = await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${tokenData.access_token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "RailWayMK-Server" },
  });
  if (!profileResponse.ok) throw new Error("GitHub profile lookup failed");
  const profile = await profileResponse.json();
  const connections = readGitHubConnections();
  connections[user.id] = {
    githubLogin: profile.login,
    token: encryptGitHubToken(tokenData.access_token),
    refreshToken: tokenData.refresh_token ? encryptGitHubToken(tokenData.refresh_token) : null,
    expiresAt: tokenData.expires_in ? new Date(Date.now() + tokenData.expires_in * 1000).toISOString() : null,
    refreshTokenExpiresAt: tokenData.refresh_token_expires_in ? new Date(Date.now() + tokenData.refresh_token_expires_in * 1000).toISOString() : null,
    connectedAt: new Date().toISOString(),
  };
  writeGitHubConnections(connections);
  auditAction(user.id, null, "github.connect", { githubLogin: profile.login });
  response.writeHead(302, {
    Location: "/?github=connected",
    "Cache-Control": "no-store",
    "Set-Cookie": [`railwaymk_github_state=; ${cookieOptions(0)}`, `railwaymk_github_verifier=; ${cookieOptions(0)}`],
  }).end();
}

async function handleGitHubApi(request, response, user, url) {
  const connections = readGitHubConnections();
  const connection = connections[user.id];
  if (request.method === "GET" && url.pathname === "/api/github/status") {
    sendJson(response, 200, { connected: Boolean(connection), githubLogin: connection?.githubLogin || null, connectedAt: connection?.connectedAt || null });
    return;
  }
  if (request.method === "GET" && url.pathname === "/api/github/repos") {
    if (!connection) { sendJson(response, 409, { error: "GitHubアカウントを先に接続してください。" }); return; }
    const token = await githubAccessToken(user.id);
    const repoResponse = await fetch("https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member", {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "RailWayMK-Server" },
    });
    if (!repoResponse.ok) throw new Error("GitHub repository list failed");
    const repositories = await repoResponse.json();
    sendJson(response, 200, { repositories: repositories.map(repo => ({
      fullName: repo.full_name, defaultBranch: repo.default_branch, private: repo.private, htmlUrl: repo.html_url,
    })) });
    return;
  }
  if (request.method === "GET" && ["/api/github/tree", "/api/github/file"].includes(url.pathname)) {
    if (!connection) { sendJson(response, 409, { error: "GitHubアカウントを先に接続してください。" }); return; }
    const repo = url.searchParams.get("repo") || "";
    const path = url.searchParams.get("path") || "";
    const ref = url.searchParams.get("ref") || "";
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.length > 200
      || path.length > 1024 || path.startsWith("/") || path.split("/").some(part => part === "." || part === "..")
      || /[\\\\\0]/.test(path) || ref.length > 255 || /[\r\n\0]/.test(ref)) {
      sendJson(response, 400, { error: "リポジトリ、パス、またはブランチの指定が不正です。" });
      return;
    }
    const token = await githubAccessToken(user.id);
    const apiPath = path ? path.split("/").map(encodeURIComponent).join("/") : "";
    const endpoint = `https://api.github.com/repos/${repo}/contents${apiPath ? `/${apiPath}` : ""}`;
    const apiUrl = new URL(endpoint);
    if (ref) apiUrl.searchParams.set("ref", ref);
    const githubResponse = await fetch(apiUrl, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "RailWayMK-Server" },
    });
    if (!githubResponse.ok) {
      const status = githubResponse.status === 404 ? 404 : githubResponse.status === 403 || githubResponse.status === 429 ? 403 : 502;
      sendJson(response, status, { error: githubResponse.status === 404 ? "指定したパスまたはブランチが見つかりません。" : githubResponse.status === 403 || githubResponse.status === 429 ? "GitHub APIの利用制限、またはリポジトリ権限を確認してください。" : "GitHubからファイル情報を取得できませんでした。" });
      return;
    }
    const content = await githubResponse.json();
    if (url.pathname === "/api/github/tree") {
      if (!Array.isArray(content)) {
        sendJson(response, 400, { error: "指定したパスはフォルダではありません。" });
        return;
      }
      sendJson(response, 200, { entries: content.filter(item => item.type === "dir" || item.type === "file").map(item => ({
        name: item.name, path: item.path, type: item.type, size: item.size,
      })) });
      return;
    }
    if (Array.isArray(content) || content.type !== "file" || content.encoding !== "base64" || typeof content.content !== "string") {
      sendJson(response, 415, { error: "このファイル形式またはサイズはブラウザ表示に対応していません。テキストファイル（1 MB以下）を選択してください。" });
      return;
    }
    const decoded = Buffer.from(content.content.replace(/\s/g, ""), "base64");
    if (decoded.length > 1024 * 1024 || decoded.includes(0)) {
      sendJson(response, 415, { error: "このファイルはテキスト表示に対応していません（1 MB以下のテキストファイルのみ）。" });
      return;
    }
    sendJson(response, 200, { name: content.name, path: content.path, size: decoded.length, content: decoded.toString("utf8"), htmlUrl: content.html_url });
    return;
  }
  if (request.method === "DELETE" && url.pathname === "/api/github/connection") {
    delete connections[user.id];
    writeGitHubConnections(connections);
    auditAction(user.id, null, "github.disconnect");
    sendJson(response, 200, { disconnected: true });
    return;
  }
  sendJson(response, 404, { error: "API endpoint not found" });
}

function adminAuthorized(request) {
  const token = process.env.OPS_API_TOKEN;
  if (!token) return false;
  const header = request.headers.authorization || "";
  return header.startsWith("Bearer ") && safeEqual(header.slice(7), token);
}

function loginPage(message = "") {
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RailWayMK Login</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#111;color:#eee;font:15px system-ui}main{width:min(380px,calc(100% - 40px));padding:32px;background:#202020;border:1px solid #383838;border-radius:12px;text-align:center}p{color:#999;line-height:1.7}a{display:block;margin-top:24px;padding:12px;background:#eee;color:#111;border-radius:7px;text-decoration:none;font-weight:600}.error{color:#bbb;font-size:13px}</style><main><h1>RailWayMK</h1><p>許可されたDiscordアカウントでログインしてください。</p>${message ? `<p class="error">${message}</p>` : ""}<a href="/auth/login">Discordでログイン</a></main></html>`;
}

function sendLogin(response, message = "") {
  response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  response.end(loginPage(message));
}

async function handleOAuthCallback(url, request, response) {
  const state = url.searchParams.get("state") || "";
  const cookies = parseCookies(request.headers.cookie);
  if (!state || !cookies.railwaymk_oauth_state || !safeEqual(state, cookies.railwaymk_oauth_state)) {
    response.writeHead(400, { "Set-Cookie": `railwaymk_oauth_state=; ${cookieOptions(0)}` });
    response.end("Invalid OAuth state");
    return;
  }
  const code = url.searchParams.get("code");
  if (!code) {
    sendLogin(response, "Discord認証がキャンセルされました。");
    return;
  }
  const clientId = required("DISCORD_CLIENT_ID");
  const clientSecret = required("DISCORD_CLIENT_SECRET");
  const redirectUri = required("DISCORD_REDIRECT_URI");
  const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
    }),
  });
  if (!tokenResponse.ok) throw new Error("Discord token exchange failed");
  const tokenData = await tokenResponse.json();
  const userResponse = await fetch("https://discord.com/api/users/@me", {
    headers: { Authorization: `Bearer ${tokenData.access_token}` },
  });
  if (!userResponse.ok) throw new Error("Discord user lookup failed");
  const user = await userResponse.json();
  if (!/^\d{17,20}$/.test(user.id) || !readAccessList().includes(user.id)) {
    response.writeHead(403, { "Set-Cookie": `railwaymk_oauth_state=; ${cookieOptions(0)}`, "Content-Type": "text/html; charset=utf-8" });
    response.end(loginPage("このDiscordアカウントは利用許可されていません。"));
    return;
  }
  response.writeHead(302, {
    Location: "/",
    "Cache-Control": "no-store",
    "Set-Cookie": [
      `railwaymk_session=${createSession(user)}; ${cookieOptions(sessionTtl)}`,
      `railwaymk_oauth_state=; ${cookieOptions(0)}`,
    ],
  });
  response.end();
}


function ownedService(serviceId, userId) {
  if (process.env.RAILWAY_SERVICE_ID && serviceId === process.env.RAILWAY_SERVICE_ID) {
    const error = new Error("管理用サービスは利用者向け操作の対象外です。");
    error.status = 404;
    throw error;
  }
  const item = readPlatformStore().services.find(service => service.id === serviceId && service.ownerId === userId);
  if (!item) {
    const error = new Error("サービスが見つかりません。");
    error.status = 404;
    throw error;
  }
  return item;
}

function auditAction(userId, serviceId, action, details = {}) {
  const file = join(dataDir, "platform-audit.jsonl");
  const entry = { at: new Date().toISOString(), userId, serviceId, action, details };
  writeFileSync(file, JSON.stringify(entry) + "\n", { flag: "a", mode: 0o600 });
}

async function latestDeployments(serviceId, first = 10) {
  const { projectId, environmentId } = serviceConfig();
  const data = await railwayGraphql(
    "query deployments($input: DeploymentListInput!, $first: Int) { deployments(input: $input, first: $first) { edges { node { id status createdAt url meta canRedeploy canRollback } } } }",
    { input: { projectId, serviceId, environmentId }, first },
  );
  return (data.deployments?.edges || []).map(edge => edge.node);
}

async function latestActiveDeployment(serviceId) {
  const deployments = await latestDeployments(serviceId, 20);
  return deployments.find(deployment => deployment.status === "SUCCESS") || null;
}

async function serviceMetrics(serviceId) {
  const { environmentId } = serviceConfig();
  const startDate = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const data = await railwayGraphql(
    "query metrics($environmentId: String!, $serviceId: String, $startDate: DateTime!, $measurements: [MetricMeasurement!]!) { metrics(environmentId: $environmentId, serviceId: $serviceId, startDate: $startDate, measurements: $measurements) { measurement values { ts value } } }",
    { environmentId, serviceId, startDate, measurements: ["CPU_USAGE", "MEMORY_USAGE_GB"] },
  );
  const output = {};
  for (const metric of data.metrics || []) {
    const values = metric.values || [];
    const latest = values.length ? values[values.length - 1].value : null;
    output[metric.measurement] = Number.isFinite(latest) ? latest : null;
  }
  return {
    cpuCores: output.CPU_USAGE === undefined ? null : output.CPU_USAGE,
    cpuPercentOfLimit: output.CPU_USAGE == null ? null : Math.round(output.CPU_USAGE / 0.25 * 1000) / 10,
    memoryMB: output.MEMORY_USAGE_GB == null ? null : Math.round(output.MEMORY_USAGE_GB * 1024 * 10) / 10,
    memoryPercentOfLimit: output.MEMORY_USAGE_GB == null ? null : Math.round(output.MEMORY_USAGE_GB / (256 / 1024) * 1000) / 10,
  };
}


async function probeServiceHealth(serviceId) {
  const service = readPlatformStore().services.find(item => item.id === serviceId);
  if (service?.type === "Discord Bot") return { ok: false, skipped: true, statusCode: null, latencyMs: 0, checkedAt: new Date().toISOString(), error: "Discord BotはHTTP監視対象外です。" };
  const deployments = await latestDeployments(serviceId, 1);
  const targetUrl = deployments[0]?.url;
  const checkedAt = new Date().toISOString();
  if (!targetUrl) return { ok: false, statusCode: null, latencyMs: 0, checkedAt, error: "公開URLがありません。" };
  let healthUrl;
  try { healthUrl = new URL(targetUrl); } catch { return { ok: false, statusCode: null, latencyMs: 0, checkedAt, error: "有効な公開URLを取得できませんでした。" }; }
  if (healthUrl.protocol !== "https:" || !healthUrl.hostname.endsWith(".up.railway.app") || healthUrl.username || healthUrl.password) return { ok: false, statusCode: null, latencyMs: 0, checkedAt, error: "安全性を確認できない公開URLです。" };
  const startedAt = Date.now();
  try {
    const result = await fetch(healthUrl, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(5000) });
    if (result.body) await result.body.cancel().catch(() => {});
    return { ok: result.status >= 200 && result.status < 300, statusCode: result.status, latencyMs: Date.now() - startedAt, checkedAt: new Date().toISOString() };
  } catch { return { ok: false, statusCode: null, latencyMs: Date.now() - startedAt, checkedAt: new Date().toISOString(), error: "接続できませんでした。" }; }
}

let healthMonitorRunning = false;
async function monitorHealthChecks() {
  if (healthMonitorRunning) return;
  healthMonitorRunning = true;
  try {
    const services = readPlatformStore().services.slice(0, 100);
    for (const service of services) {
      try {
        const health = await probeServiceHealth(service.id);
        await serializeMutation(async () => {
          const store = readPlatformStore();
          if (!store.services.some(item => item.id === service.id)) return;
          const state = store.monitoring[service.id] || { overLimitSince: null, warningQueued: false, autoStopped: false, lastMetrics: null };
          state.health = health;
          store.monitoring[service.id] = state;
          writePlatformStore(store);
        });
      } catch (error) { console.error("Health check failed for service", service.id, error.message); }
    }
  } finally { healthMonitorRunning = false; }
}


const RESOURCE_LIMITS = { cpuCores: 0.25, memoryMB: 256 };
const RESOURCE_GRACE_MS = 12 * 60 * 60 * 1000;
let monitorRunning = false;

function queueResourceAlert(store, service, kind, metrics, overLimitSince) {
  store.alerts.push({
    id: randomBytes(16).toString("hex"),
    ownerId: service.ownerId,
    serviceId: service.id,
    serviceName: service.name,
    kind,
    metrics,
    overLimitSince,
    createdAt: new Date().toISOString(),
    deliveredAt: null,
  });
  if (store.alerts.length > 500) store.alerts = store.alerts.slice(-500);
}

async function monitorServices() {
  if (monitorRunning) return;
  monitorRunning = true;
  try {
    await serializeMutation(async () => {
      const store = readPlatformStore();
      let changed = false;
      for (const service of store.services) {
        if (service.id === process.env.RAILWAY_SERVICE_ID) continue;
        try {
          const metrics = await serviceMetrics(service.id);
          const state = store.monitoring[service.id] || {
            overLimitSince: null, warningQueued: false, autoStopped: false, lastMetrics: null, history: [],
          };
          state.history ||= [];
          const now = Date.now();
          const lastSampleAt = state.history.length ? Date.parse(state.history[state.history.length - 1].at) : 0;
          if (!Number.isFinite(lastSampleAt) || now - lastSampleAt >= 5 * 60 * 1000) {
            state.history.push({
              at: new Date(now).toISOString(),
              cpuCores: metrics.cpuCores,
              memoryMB: metrics.memoryMB,
            });
            if (state.history.length > 2016) state.history = state.history.slice(-2016);
            changed = true;
          }
          state.lastMetrics = metrics;
          store.monitoring[service.id] = state;
          changed = true;
          if (metrics.cpuCores == null || metrics.memoryMB == null) {
            if (state.overLimitSince && !state.autoStopped) {
              state.overLimitSince = null;
              state.warningQueued = false;
            }
            continue;
          }
          const over = metrics.cpuCores > RESOURCE_LIMITS.cpuCores || metrics.memoryMB > RESOURCE_LIMITS.memoryMB;
          if (over) {
            if (!state.overLimitSince) {
              state.overLimitSince = new Date().toISOString();
              state.warningQueued = false;
              state.autoStopped = false;
            }
            if (!state.warningQueued) {
              queueResourceAlert(store, service, "warning", metrics, state.overLimitSince);
              state.warningQueued = true;
            }
            if (Date.now() - Date.parse(state.overLimitSince) >= RESOURCE_GRACE_MS && !state.autoStopped) {
              const deployments = await latestDeployments(service.id, 1);
              const deployment = deployments[0];
              if (deployment && ["SUCCESS", "DEPLOYING", "CRASHED"].includes(deployment.status)) {
                await railwayGraphql("mutation stop($id: String!) { deploymentStop(id: $id) }", { id: deployment.id });
                queueResourceAlert(store, service, "stopped", metrics, state.overLimitSince);
                state.autoStopped = true;
                auditAction("system", service.id, "resource.auto_stop", {
                  cpuCores: metrics.cpuCores, memoryMB: metrics.memoryMB, graceHours: 12,
                });
              }
            }
          } else if (state.overLimitSince) {
            if (!state.autoStopped) queueResourceAlert(store, service, "recovered", metrics, state.overLimitSince);
            state.overLimitSince = null;
            state.warningQueued = false;
            state.autoStopped = false;
          }
          store.monitoring[service.id] = state;
          changed = true;
        } catch (error) {
          console.error("Resource monitor failed for service", service.id, error.message);
        }
      }
      if (changed) writePlatformStore(store);
    });
  } finally {
    monitorRunning = false;
  }
}


let uploadInProgress = false;
const maxZipBytes = 20 * 1024 * 1024;
const maxExtractedBytes = 100 * 1024 * 1024;
const maxZipEntries = 1000;
const maxZipEntryBytes = 25 * 1024 * 1024;

function uploadError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

async function extractUploadedZip(zipPath, outputDir) {
  const zip = await new Promise((resolveZip, rejectZip) => {
    yauzl.open(zipPath, { lazyEntries: true, decodeStrings: true, validateEntrySizes: true }, (error, archive) => {
      if (error) rejectZip(uploadError("ZIPファイルを読み取れません。", 400));
      else resolveZip(archive);
    });
  });

  return new Promise((resolveZip, rejectZip) => {
    let entryCount = 0;
    let extractedBytes = 0;
    let settled = false;
    const fail = error => {
      if (settled) return;
      settled = true;
      zip.close();
      rejectZip(error);
    };

    zip.on("error", () => fail(uploadError("ZIPファイルが破損しているか、対応していない形式です。", 400)));
    zip.on("end", () => {
      if (settled) return;
      settled = true;
      if (entryCount === 0) rejectZip(uploadError("ZIPファイルにファイルがありません。", 400));
      else resolveZip(entryCount);
    });
    zip.on("entry", entry => {
      if (settled) return;
      entryCount += 1;
      if (entryCount > maxZipEntries) return fail(uploadError("ZIP内のファイル数は1000件以下にしてください。", 413));

      const name = entry.fileName;
      const parts = name.split("/");
      const isDirectory = name.endsWith("/");
      const fileType = (entry.externalFileAttributes >>> 16) & 0o170000;
      if (!name || name.includes("\0") || name.includes("\\") || name.startsWith("/") ||
        /^[A-Za-z]:/.test(name) || parts.some(part => part === ".." || part === ".") ||
        (entry.generalPurposeBitFlag & 1) !== 0 ||
        (fileType !== 0 && fileType !== 0o100000 && fileType !== 0o040000)) {
        return fail(uploadError("ZIPに安全でないパス、リンク、または暗号化ファイルが含まれています。", 400));
      }

      if (!isDirectory) {
        if (entry.uncompressedSize > maxZipEntryBytes) return fail(uploadError("ZIP内の単一ファイルは25 MB以下にしてください。", 413));
        extractedBytes += entry.uncompressedSize;
        if (extractedBytes > maxExtractedBytes) return fail(uploadError("ZIP展開後の合計サイズは100 MB以下にしてください。", 413));
      }

      const target = resolve(outputDir, ...parts.filter(Boolean));
      const relativePath = relative(outputDir, target);
      if (!relativePath || relativePath.startsWith(".." + sep) || relativePath === "..") {
        return fail(uploadError("ZIP内に不正なファイルパスがあります。", 400));
      }

      const next = () => zip.readEntry();
      if (isDirectory) {
        mkdir(target, { recursive: true }).then(next).catch(fail);
        return;
      }

      mkdir(dirname(target), { recursive: true }).then(() => {
        zip.openReadStream(entry, (error, stream) => {
          if (error) return fail(uploadError("ZIP内のファイルを読み取れません。", 400));
          pipeline(stream, createWriteStream(target, { flags: "wx", mode: 0o600 }))
            .then(next)
            .catch(fail);
        });
      }).catch(fail);
    });

    zip.readEntry();
  });
}

async function deployUploadedZip(request, response, user, serviceId, projectId, environmentId) {
  if (request.method !== "POST") {
    response.writeHead(405, { Allow: "POST" }).end();
    return;
  }
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (!origin || !host || new URL(origin).host !== host) {
    sendJson(response, 403, { error: "不正なアップロード要求です。" });
    return;
  }
  if (!["application/zip", "application/x-zip-compressed"].includes(String(request.headers["content-type"] || "").split(";")[0].trim().toLowerCase())) {
    sendJson(response, 415, { error: "ZIPファイルを選択してください。" });
    return;
  }
  const contentLength = Number(request.headers["content-length"] || 0);
  if (contentLength > maxZipBytes) {
    sendJson(response, 413, { error: "ZIPファイルは20 MB以下にしてください。" });
    return;
  }
  if (uploadInProgress) {
    sendJson(response, 429, { error: "別のアップロード処理中です。完了してから再試行してください。" });
    return;
  }

  uploadInProgress = true;
  let temporaryDir;
  try {
    temporaryDir = await mkdtemp(join(tmpdir(), "railwaymk-upload-"));
    const zipPath = join(temporaryDir, "source.zip");
    let receivedBytes = 0;
    await pipeline(
      request,
      new Transform({
        transform(chunk, encoding, callback) {
          receivedBytes += chunk.length;
          if (receivedBytes > maxZipBytes) callback(uploadError("ZIPファイルは20 MB以下にしてください。", 413));
          else callback(null, chunk);
        },
      }),
      createWriteStream(zipPath, { flags: "wx", mode: 0o600 }),
    );
    if (receivedBytes < 4) throw uploadError("ZIPファイルが空か、不正です。", 400);

    const extractedDir = join(temporaryDir, "source");
    await mkdir(extractedDir, { mode: 0o700 });
    await extractUploadedZip(zipPath, extractedDir);
    const topLevel = await readdir(extractedDir, { withFileTypes: true });
    const sourceDir = topLevel.length === 1 && topLevel[0].isDirectory()
      ? join(extractedDir, topLevel[0].name)
      : extractedDir;

    const cliEnv = { ...process.env };
    delete cliEnv.RAILWAY_TOKEN;
    delete cliEnv.RAILWAY_API_TOKEN;
    if (process.env.RAILWAY_PROJECT_TOKEN) cliEnv.RAILWAY_TOKEN = process.env.RAILWAY_PROJECT_TOKEN;
    else if (process.env.RAILWAY_API_TOKEN) cliEnv.RAILWAY_API_TOKEN = process.env.RAILWAY_API_TOKEN;
    else throw uploadError("Railwayデプロイトークンが設定されていません。", 503);

    await new Promise((resolveDeploy, rejectDeploy) => {
      const child = spawn("railway", [
        "up", "--detach",
        "--project", projectId,
        "--environment", environmentId,
        "--service", ownedService(serviceId, user.id).railwayName,
        "--message", "Browser ZIP upload",
      ], { cwd: sourceDir, env: cliEnv, stdio: ["ignore", "ignore", "ignore"] });
      let settled = false;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) rejectDeploy(error);
        else resolveDeploy();
      };
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        finish(uploadError("Railwayへのアップロードがタイムアウトしました。", 504));
      }, 180000);
      child.once("error", () => finish(uploadError("Railway CLIを起動できません。", 503)));
      child.once("close", code => {
        if (code === 0) finish();
        else finish(uploadError("Railwayへのデプロイ要求に失敗しました。トークンとサービス設定を確認してください。", 502));
      });
    });

    auditAction(user.id, serviceId, "deployment.upload", { bytes: receivedBytes });
    sendJson(response, 202, { queued: true, message: "ZIPをRailwayへ送信しました。デプロイ履歴から状態を確認できます。" });
  } finally {
    try {
      if (temporaryDir) await rm(temporaryDir, { recursive: true, force: true });
    } finally {
      uploadInProgress = false;
    }
  }
}

async function deployUploadedFiles(request, response, user, serviceId, projectId, environmentId) {
  if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }).end(); return; }
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (!origin || !host || new URL(origin).host !== host) { sendJson(response, 403, { error: "不正なアップロード要求です。" }); return; }
  const contentType = String(request.headers["content-type"] || "");
  const boundary = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i)?.slice(1).find(Boolean);
  if (!contentType.toLowerCase().startsWith("multipart/form-data") || !boundary || boundary.length > 200) { sendJson(response, 415, { error: "ファイルを選択してください。" }); return; }
  const contentLength = Number(request.headers["content-length"] || 0);
  if (contentLength > maxZipBytes) { sendJson(response, 413, { error: "ファイル合計は20 MB以下にしてください。" }); return; }
  if (uploadInProgress) { sendJson(response, 429, { error: "別のアップロード処理中です。完了してから再試行してください。" }); return; }
  uploadInProgress = true;
  let temporaryDir;
  try {
    const chunks = [];
    let totalBytes = 0;
    for await (const chunk of request) {
      totalBytes += chunk.length;
      if (totalBytes > maxZipBytes) throw uploadError("ファイル合計は20 MB以下にしてください。", 413);
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    const delimiter = Buffer.from("--" + boundary);
    const sourceDir = await mkdtemp(join(tmpdir(), "railwaymk-files-"));
    temporaryDir = sourceDir;
    let cursor = 0;
    let count = 0;
    while (true) {
      const start = body.indexOf(delimiter, cursor);
      if (start < 0) break;
      const headerStart = start + delimiter.length;
      if (body.subarray(headerStart, headerStart + 2).toString() === "--") break;
      const headersEnd = body.indexOf(Buffer.from("\r\n\r\n"), headerStart);
      if (headersEnd < 0) throw uploadError("アップロード形式が不正です。", 400);
      const headerText = body.subarray(headerStart, headersEnd).toString("utf8");
      const disposition = headerText.match(/content-disposition:\s*form-data;[^\r\n]*name="files";[^\r\n]*filename="([^"]+)"/i);
      const next = body.indexOf(delimiter, headersEnd + 4);
      if (next < 0) throw uploadError("アップロード形式が不正です。", 400);
      if (disposition) {
        count++;
        if (count > maxZipEntries) throw uploadError("ファイルは1000件以下にしてください。", 413);
        const rawName = disposition[1].replace(/\\/g, "/");
        const relativeName = rawName;
        if (relativeName.startsWith("/")) throw uploadError("絶対パスは登録できません。", 400);
        const segments = relativeName.split("/");
        if (!relativeName || relativeName.length > 240 || segments.some(part => !part || part === "." || part === "..") || /^[A-Za-z]:/.test(relativeName)) throw uploadError("ファイルパスが不正です。", 400);
        const target = resolve(sourceDir, relativeName);
        if (target !== sourceDir && !target.startsWith(sourceDir + sep)) throw uploadError("ファイルパスが不正です。", 400);
        const fileData = body.subarray(headersEnd + 4, next - 2);
        if (!fileData.length) throw uploadError("空のファイルは登録できません。", 400);
        await mkdir(dirname(target), { recursive: true, mode: 0o700 });
        writeFileSync(target, fileData, { flag: "wx", mode: 0o600 });
      }
      cursor = next;
    }
    if (!count) throw uploadError("アップロードするファイルがありません。", 400);
    const cliEnv = { ...process.env };
    delete cliEnv.RAILWAY_TOKEN;
    delete cliEnv.RAILWAY_API_TOKEN;
    if (process.env.RAILWAY_PROJECT_TOKEN) cliEnv.RAILWAY_TOKEN = process.env.RAILWAY_PROJECT_TOKEN;
    else if (process.env.RAILWAY_API_TOKEN) cliEnv.RAILWAY_API_TOKEN = process.env.RAILWAY_API_TOKEN;
    else throw uploadError("Railwayデプロイトークンが設定されていません。", 503);
    await new Promise((resolveDeploy, rejectDeploy) => {
      const child = spawn("railway", ["up", "--detach", "--project", projectId, "--environment", environmentId, "--service", ownedService(serviceId, user.id).railwayName, "--message", "Browser file upload"], { cwd: sourceDir, env: cliEnv, stdio: ["ignore", "ignore", "ignore"] });
      let settled = false;
      const finish = error => { if (settled) return; settled = true; clearTimeout(timer); if (error) rejectDeploy(error); else resolveDeploy(); };
      const timer = setTimeout(() => { child.kill("SIGTERM"); finish(uploadError("Railwayへのアップロードがタイムアウトしました。", 504)); }, 180000);
      child.once("error", () => finish(uploadError("Railway CLIを起動できません。", 503)));
      child.once("close", code => code === 0 ? finish() : finish(uploadError("Railwayへのデプロイ要求に失敗しました。", 502)));
    });
    auditAction(user.id, serviceId, "deployment.files", { files: count, bytes: totalBytes });
    sendJson(response, 202, { queued: true, files: count, message: "ファイルをRailwayへ送信しました。デプロイ履歴から状態を確認できます。" });
  } finally {
    try { if (temporaryDir) await rm(temporaryDir, { recursive: true, force: true }); }
    finally { uploadInProgress = false; }
  }
}

async function deployTemplate(request, response, user, serviceId, projectId, environmentId) {
  if (request.method !== "POST") { response.writeHead(405, { Allow: "POST" }).end(); return; }
  const origin = request.headers.origin;
  const host = request.headers.host;
  if (!origin || !host || new URL(origin).host !== host) { sendJson(response, 403, { error: "不正なテンプレートデプロイ要求です。" }); return; }
  const body = JSON.parse(await readBody(request, 4096));
  const templates = {"node-web":{"files":{"package.json":"{\n  \"name\": \"railwaymk-node-web\",\n  \"version\": \"1.0.0\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"scripts\": {\n    \"start\": \"node index.js\"\n  }\n}\n","index.js":"import { createServer } from \"node:http\";\nconst port = Number(process.env.PORT || 3000);\ncreateServer((request, response) => {\n  response.writeHead(200, { \"Content-Type\": \"text/html; charset=utf-8\" });\n  response.end(\"<!doctype html><html lang=\\\"ja\\\"><meta charset=\\\"utf-8\\\"><meta name=\\\"viewport\\\" content=\\\"width=device-width,initial-scale=1\\\"><title>RailWayMK</title><main><h1>Node.js Web</h1><p>RailWayMK Server template is running.</p></main></html>\");\n}).listen(port, \"0.0.0.0\");\n"}},"node-bot":{"files":{"package.json":"{\n  \"name\": \"railwaymk-discord-bot\",\n  \"version\": \"1.0.0\",\n  \"private\": true,\n  \"type\": \"module\",\n  \"scripts\": {\n    \"start\": \"node index.js\"\n  },\n  \"dependencies\": {\n    \"discord.js\": \"^14.16.3\"\n  }\n}\n","index.js":"import { Client, GatewayIntentBits, Events } from \"discord.js\";\nconst token = process.env.DISCORD_BOT_TOKEN;\nif (!token) throw new Error(\"DISCORD_BOT_TOKEN is required\");\nconst client = new Client({ intents: [GatewayIntentBits.Guilds] });\nclient.once(Events.ClientReady, ready => console.log(\"Logged in as \" + ready.user.tag));\nclient.login(token);\n"}},"python-bot":{"files":{"requirements.txt":"discord.py>=2.4,<3\n","Procfile":"worker: python main.py\n","main.py":"import os\nimport discord\n\ntoken = os.environ.get(\"DISCORD_BOT_TOKEN\")\nif not token:\n    raise RuntimeError(\"DISCORD_BOT_TOKEN is required\")\n\nclient = discord.Client(intents=discord.Intents.default())\n\n@client.event\nasync def on_ready():\n    print(f\"Logged in as {client.user}\")\n\nclient.run(token)\n"}}};
  const templateId = typeof body?.template === "string" ? body.template : "";
  const selected = Object.hasOwn(templates, templateId) ? templates[templateId] : null;
  if (!selected) { sendJson(response, 400, { error: "テンプレートが不正です。" }); return; }
  if (uploadInProgress) { sendJson(response, 429, { error: "別のデプロイ処理中です。完了してから再試行してください。" }); return; }
  uploadInProgress = true;
  let temporaryDir;
  try {
    temporaryDir = await mkdtemp(join(tmpdir(), "railwaymk-template-"));
    for (const [name, content] of Object.entries(selected.files)) writeFileSync(join(temporaryDir, name), content, { mode: 0o600, flag: "wx" });
    const cliEnv = { ...process.env };
    delete cliEnv.RAILWAY_TOKEN;
    delete cliEnv.RAILWAY_API_TOKEN;
    if (process.env.RAILWAY_PROJECT_TOKEN) cliEnv.RAILWAY_TOKEN = process.env.RAILWAY_PROJECT_TOKEN;
    else if (process.env.RAILWAY_API_TOKEN) cliEnv.RAILWAY_API_TOKEN = process.env.RAILWAY_API_TOKEN;
    else throw uploadError("Railwayデプロイトークンが設定されていません。", 503);
    await new Promise((resolveDeploy, rejectDeploy) => {
      const child = spawn("railway", ["up", "--detach", "--project", projectId, "--environment", environmentId, "--service", ownedService(serviceId, user.id).railwayName, "--message", "Template: " + body.template], { cwd: temporaryDir, env: cliEnv, stdio: ["ignore", "ignore", "ignore"] });
      let settled = false;
      const finish = error => { if (settled) return; settled = true; clearTimeout(timer); if (error) rejectDeploy(error); else resolveDeploy(); };
      const timer = setTimeout(() => { child.kill("SIGTERM"); finish(uploadError("テンプレートのデプロイがタイムアウトしました。", 504)); }, 180000);
      child.once("error", () => finish(uploadError("Railway CLIを起動できません。", 503)));
      child.once("close", code => code === 0 ? finish() : finish(uploadError("テンプレートのデプロイ要求に失敗しました。", 502)));
    });
    auditAction(user.id, serviceId, "deployment.template", { template: body.template });
    sendJson(response, 202, { queued: true, template: body.template, message: "テンプレートを送信しました。デプロイ履歴から状態を確認してください。" });
  } finally {
    try { if (temporaryDir) await rm(temporaryDir, { recursive: true, force: true }); }
    finally { uploadInProgress = false; }
  }
}
async function handleOwnedServiceApi(request, response, user, url, serviceId) {
  ownedService(serviceId, user.id);
  const { projectId, environmentId } = serviceConfig();
  const suffix = url.pathname.slice(("/api/services/" + serviceId + "/").length);

  if (suffix === "template") {
    await deployTemplate(request, response, user, serviceId, projectId, environmentId);
    return;
  }

  if (suffix === "upload") {
    await deployUploadedZip(request, response, user, serviceId, projectId, environmentId);
    return;
  }

  if (suffix === "files") {
    await deployUploadedFiles(request, response, user, serviceId, projectId, environmentId);
    return;
  }

  if (request.method === "GET" && suffix === "deployments") {
    sendJson(response, 200, { deployments: await latestDeployments(serviceId, 20) });
    return;
  }

  if (request.method === "GET" && suffix === "health-status") {
    sendJson(response, 200, { health: readPlatformStore().monitoring[serviceId]?.health || null, intervalMinutes: 5 });
    return;
  }

  if (request.method === "GET" && suffix === "health-check") {
    const health = await probeServiceHealth(serviceId);
    await serializeMutation(async () => {
      const store = readPlatformStore();
      const state = store.monitoring[serviceId] || { overLimitSince: null, warningQueued: false, autoStopped: false, lastMetrics: null };
      state.health = health;
      store.monitoring[serviceId] = state;
      writePlatformStore(store);
    });
    sendJson(response, 200, health);
    return;
  }

  if (request.method === "GET" && suffix === "metrics") {
    sendJson(response, 200, { metrics: await serviceMetrics(serviceId), limits: { memoryMB: 256, cpuCores: 0.25 } });
    return;
  }

  if (request.method === "GET" && suffix === "metrics-history") {
    const history = readPlatformStore().monitoring[serviceId]?.history || [];
    sendJson(response, 200, { history, sampleIntervalMinutes: 5, retentionDays: 7 });
    return;
  }

  if (request.method === "GET" && suffix === "logs") {
    const deployments = await latestDeployments(serviceId, 1);
    const deployment = deployments[0];
    if (!deployment) {
      sendJson(response, 200, { deploymentId: null, logs: [] });
      return;
    }
    const stream = url.searchParams.get("stream") === "build" ? "buildLogs" : "deploymentLogs";
    const query = "query logs($deploymentId: String!, $limit: Int) { " + stream + "(deploymentId: $deploymentId, limit: $limit) { timestamp message severity } }";
    const data = await railwayGraphql(query, { deploymentId: deployment.id, limit: 200 });
    sendJson(response, 200, { deploymentId: deployment.id, stream, logs: data[stream] || [] });
    return;
  }

  if (request.method === "GET" && suffix === "domains") {
    const data = await railwayGraphql(
      "query domains($projectId: String!, $environmentId: String!, $serviceId: String!) { domains(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId) { serviceDomains { id domain targetPort } customDomains { id domain status { verificationToken certificateStatus dnsRecords { hostlabel requiredValue currentValue status } } } } }",
      { projectId, environmentId, serviceId },
    );
    sendJson(response, 200, data.domains || { serviceDomains: [], customDomains: [] });
    return;
  }

  if (request.method === "POST" && suffix === "domains") {
    const body = JSON.parse(await readBody(request));
    const domain = typeof body.domain === "string" ? body.domain.trim().toLowerCase() : "";
    if (!domain) {
      const data = await railwayGraphql(
        "mutation createDomain($input: ServiceDomainCreateInput!) { serviceDomainCreate(input: $input) { id domain } }",
        { input: { serviceId, environmentId } },
      );
      auditAction(user.id, serviceId, "domain.create", { domain: data.serviceDomainCreate.domain });
      sendJson(response, 201, { kind: "service", domain: data.serviceDomainCreate });
      return;
    }
    if (domain.length > 253 || !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
      sendJson(response, 400, { error: "有効なドメイン名を入力してください。" });
      return;
    }
    const data = await railwayGraphql(
      "mutation createCustomDomain($input: CustomDomainCreateInput!) { customDomainCreate(input: $input) { id domain status { verificationToken dnsRecords { hostlabel requiredValue status } } } }",
      { input: { projectId, environmentId, serviceId, domain } },
    );
    auditAction(user.id, serviceId, "domain.create.custom", { domain });
    sendJson(response, 201, { kind: "custom", domain: data.customDomainCreate });
    return;
  }

  if (request.method === "DELETE" && suffix === "domains") {
    const body = JSON.parse(await readBody(request));
    const id = typeof body.id === "string" ? body.id : "";
    const kind = body.kind;
    if (!/^[0-9a-f-]{36}$/i.test(id) || !["service", "custom"].includes(kind)) {
      sendJson(response, 400, { error: "ドメインIDまたは種別が不正です。" });
      return;
    }
    if (kind === "service") {
      await railwayGraphql("mutation deleteDomain($id: String!) { serviceDomainDelete(id: $id) }", { id });
    } else {
      await railwayGraphql("mutation deleteCustomDomain($id: String!) { customDomainDelete(id: $id) }", { id });
    }
    auditAction(user.id, serviceId, "domain.delete", { kind });
    sendJson(response, 200, { deleted: id });
    return;
  }

  if (request.method === "POST" && suffix === "variables/import") {
    const body = JSON.parse(await readBody(request, 32768));
    const entries = Array.isArray(body?.entries) ? body.entries : null;
    if (!Array.isArray(entries) || entries.length < 1 || entries.length > 50) { sendJson(response, 400, { error: "環境変数は1〜50件で指定してください。" }); return; }
    const seen = new Set();
    let totalBytes = 0;
    for (const entry of entries) {
      const name = typeof entry?.name === "string" ? entry.name : "";
      const value = typeof entry?.value === "string" ? entry.value : null;
      if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || name.startsWith("RAILWAY_") || value === null || value.length > 8192 || seen.has(name)) {
        sendJson(response, 400, { error: "環境変数の名前・値が不正です。重複名やRAILWAY_予約変数は登録できません。" }); return;
      }
      seen.add(name);
      totalBytes += Buffer.byteLength(name) + Buffer.byteLength(value);
    }
    if (totalBytes > 24576) { sendJson(response, 413, { error: "環境変数の合計サイズは24 KB以下にしてください。" }); return; }
    const applied = [];
    for (const entry of entries) {
      try {
        await railwayGraphql("mutation variableUpsert($input: VariableUpsertInput!) { variableUpsert(input: $input) }", { input: { projectId, environmentId, serviceId, name: entry.name, value: entry.value } });
        applied.push(entry.name);
      } catch {
        auditAction(user.id, serviceId, "variable.import.partial", { applied });
        sendJson(response, 502, { error: "一括登録が途中で失敗しました。登録済みの変数を確認してください。", applied });
        return;
      }
    }
    auditAction(user.id, serviceId, "variable.import", { names: applied });
    sendJson(response, 200, { imported: applied });
    return;
  }
  if (request.method === "GET" && suffix === "variables") {
    const data = await railwayGraphql(
      "query variables($projectId: String!, $environmentId: String!, $serviceId: String) { variables(projectId: $projectId, environmentId: $environmentId, serviceId: $serviceId) }",
      { projectId, environmentId, serviceId },
    );
    sendJson(response, 200, { names: Object.keys(data.variables || {}).sort() });
    return;
  }

  if (request.method === "PUT" && suffix === "variables") {
    const body = JSON.parse(await readBody(request, 32768));
    const name = typeof body.name === "string" ? body.name.trim() : "";
    const value = typeof body.value === "string" ? body.value : "";
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || value.length > 8192 || name.startsWith("RAILWAY_")) {
      sendJson(response, 400, { error: "環境変数名または値が不正です。RAILWAY_で始まる予約変数は変更できません。" });
      return;
    }
    await railwayGraphql(
      "mutation variableUpsert($input: VariableUpsertInput!) { variableUpsert(input: $input) }",
      { input: { projectId, environmentId, serviceId, name, value } },
    );
    auditAction(user.id, serviceId, "variable.upsert", { name });
    sendJson(response, 200, { saved: name });
    return;
  }

  if (request.method === "DELETE" && suffix === "variables") {
    const body = JSON.parse(await readBody(request));
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(name) || name.startsWith("RAILWAY_")) {
      sendJson(response, 400, { error: "環境変数名が不正です。" });
      return;
    }
    await railwayGraphql(
      "mutation variableDelete($input: VariableDeleteInput!) { variableDelete(input: $input) }",
      { input: { projectId, environmentId, serviceId, name } },
    );
    auditAction(user.id, serviceId, "variable.delete", { name });
    sendJson(response, 200, { deleted: name });
    return;
  }

  if (request.method === "POST" && suffix === "source") {
    const body = JSON.parse(await readBody(request));
    const repo = typeof body.repo === "string" ? body.repo.trim() : "";
    const branch = typeof body.branch === "string" ? body.branch.trim() : "main";
    if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) || repo.length > 200 || !/^[A-Za-z0-9_./-]{1,120}$/.test(branch) || branch.includes("..")) {
      sendJson(response, 400, { error: "GitHubリポジトリまたはブランチ名が不正です。" });
      return;
    }
    const githubConnection = readGitHubConnections()[user.id];
    if (!githubConnection) {
      sendJson(response, 409, { error: "GitHubアカウントを先に接続してください。" });
      return;
    }
    const githubToken = await githubAccessToken(user.id);
    const accessCheck = await fetch(`https://api.github.com/repos/${repo}`, {
      headers: { Authorization: `Bearer ${githubToken}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "RailWayMK-Server" },
    });
    if (!accessCheck.ok) {
      sendJson(response, 403, { error: "このGitHubアカウントから対象リポジトリにアクセスできません。" });
      return;
    }
    await railwayGraphql(
      "mutation serviceConnect($id: String!, $input: ServiceConnectInput!) { serviceConnect(id: $id, input: $input) { id } }",
      { id: serviceId, input: { repo, branch } },
    );
    auditAction(user.id, serviceId, "source.connect", { repo, branch });
    sendJson(response, 202, { connected: true, repo, branch, autoDeploy: true });
    return;
  }

  if (request.method === "POST" && suffix === "deploy") {
    const data = await railwayGraphql(
      "mutation deploy($input: EnvironmentTriggersDeployInput!) { environmentTriggersDeploy(input: $input) }",
      { input: { projectId, environmentId, serviceId } },
    );
    if (data.environmentTriggersDeploy !== true) {
      sendJson(response, 502, { error: "Railwayがデプロイ要求を受け付けませんでした。" });
      return;
    }
    auditAction(user.id, serviceId, "deployment.trigger");
    sendJson(response, 202, { status: "QUEUED" });
    return;
  }

  if (request.method === "POST" && suffix === "restart") {
    const deployment = await latestActiveDeployment(serviceId);
    if (!deployment) {
      sendJson(response, 409, { error: "再起動できる稼働中のデプロイがありません。" });
      return;
    }
    const result = await railwayGraphql("mutation restart($id: String!) { deploymentRestart(id: $id) }", { id: deployment.id });
    if (result.deploymentRestart !== true) {
      sendJson(response, 502, { error: "Railwayが再起動要求を受け付けませんでした。" });
      return;
    }
    auditAction(user.id, serviceId, "service.restart", { deploymentId: deployment.id });
    sendJson(response, 202, { restarted: true, deploymentId: deployment.id });
    return;
  }

  if (request.method === "POST" && suffix === "stop") {
    const deployment = await latestActiveDeployment(serviceId);
    if (!deployment) {
      sendJson(response, 409, { error: "停止できる稼働中のデプロイがありません。" });
      return;
    }
    const result = await railwayGraphql("mutation stop($id: String!) { deploymentStop(id: $id) }", { id: deployment.id });
    if (result.deploymentStop !== true) {
      sendJson(response, 502, { error: "Railwayが停止要求を受け付けませんでした。" });
      return;
    }
    auditAction(user.id, serviceId, "service.stop", { deploymentId: deployment.id });
    sendJson(response, 202, { stopped: true, deploymentId: deployment.id });
    return;
  }

  if (request.method === "POST" && suffix === "rollback") {
    const body = await readJson(request);
    const deploymentId = typeof body.deploymentId === "string" ? body.deploymentId : "";
    if (!/^[0-9a-f-]{36}$/i.test(deploymentId)) {
      sendJson(response, 400, { error: "デプロイIDが不正です。" });
      return;
    }
    const deployments = await latestDeployments(serviceId, 20);
    const target = deployments.find(item => item.id === deploymentId);
    if (!target || target.canRollback !== true) {
      sendJson(response, 409, { error: "このデプロイはロールバックできません。保存期間外、または復元対象外の可能性があります。" });
      return;
    }
    const result = await railwayGraphql(
      "mutation rollback($id: String!) { deploymentRollback(id: $id) { id status } }",
      { id: deploymentId },
    );
    if (!result.deploymentRollback?.id) {
      sendJson(response, 502, { error: "Railwayがロールバック要求を受け付けませんでした。" });
      return;
    }
    auditAction(user.id, serviceId, "deployment.rollback", { targetDeploymentId: deploymentId });
    sendJson(response, 202, { accepted: true, targetDeploymentId: deploymentId });
    return;
  }

  if (request.method === "POST" && suffix === "cancel") {
    const body = await readJson(request);
    const deploymentId = typeof body.deploymentId === "string" ? body.deploymentId : "";
    if (!/^[0-9a-f-]{36}$/i.test(deploymentId)) {
      sendJson(response, 400, { error: "デプロイIDが不正です。" });
      return;
    }
    const deployments = await latestDeployments(serviceId, 20);
    const target = deployments.find(item => item.id === deploymentId);
    if (!target || !["BUILDING", "DEPLOYING", "INITIALIZING", "QUEUED", "WAITING", "NEEDS_APPROVAL"].includes(target.status)) {
      sendJson(response, 409, { error: "このデプロイはキャンセルできません。" });
      return;
    }
    const result = await railwayGraphql("mutation cancel($id: String!) { deploymentCancel(id: $id) }", { id: deploymentId });
    if (result.deploymentCancel !== true) {
      sendJson(response, 502, { error: "Railwayがキャンセル要求を受け付けませんでした。" });
      return;
    }
    auditAction(user.id, serviceId, "deployment.cancel", { targetDeploymentId: deploymentId });
    sendJson(response, 202, { accepted: true, deploymentId });
    return;
  }

  if (request.method === "POST" && suffix === "redeploy") {
    const deployments = await latestDeployments(serviceId, 1);
    const deployment = deployments[0];
    if (!deployment || deployment.canRedeploy !== true) {
      sendJson(response, 409, { error: "再デプロイできる履歴がありません。" });
      return;
    }
    const data = await railwayGraphql(
      "mutation redeploy($id: String!) { deploymentRedeploy(id: $id) { id status } }",
      { id: deployment.id },
    );
    if (!data.deploymentRedeploy?.id) {
      sendJson(response, 502, { error: "Railwayが再デプロイ要求を受け付けませんでした。" });
      return;
    }
    auditAction(user.id, serviceId, "deployment.redeploy", { targetDeploymentId: deployment.id });
    sendJson(response, 202, { deploymentId: data.deploymentRedeploy.id, status: data.deploymentRedeploy.status });
    return;
  }

  if (request.method === "PATCH" && suffix === "settings") {
    const body = JSON.parse(await readBody(request));
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!name || name.length > 48 || /[\r\n\0]/.test(name)) {
      sendJson(response, 400, { error: "サービス名は1〜48文字で指定してください。" });
      return;
    }
    const safeName = name.normalize("NFKD").replace(/[^a-zA-Z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 28) || "service";
    const railwayName = ("u" + user.id.slice(-6) + "-" + safeName).slice(0, 48);
    await railwayGraphql(
      "mutation rename($id: String!, $input: ServiceUpdateInput!) { serviceUpdate(id: $id, input: $input) { id name } }",
      { id: serviceId, input: { name: railwayName } },
    );
    const store = readPlatformStore();
    const target = store.services.find(item => item.id === serviceId && item.ownerId === user.id);
    if (target) {
      target.name = name;
      target.railwayName = railwayName;
      writePlatformStore(store);
    }
    auditAction(user.id, serviceId, "service.rename");
    sendJson(response, 200, { name });
    return;
  }

  sendJson(response, 404, { error: "API endpoint not found" });
}

async function handle(request, response) {
  let url;
  try {
    url = new URL(request.url || "/", "http://localhost");
  } catch {
    response.writeHead(400).end("Bad Request");
    return;
  }

  if (url.pathname === "/api/internal/resource-alerts" || /^\/api\/internal\/resource-alerts\/[a-f0-9]{32}\/ack$/.test(url.pathname)) {
    if (!adminAuthorized(request)) {
      sendJson(response, 401, { error: "Unauthorized" });
      return;
    }
    if (request.method === "GET") {
      const store = readPlatformStore();
      sendJson(response, 200, { alerts: store.alerts.filter(item => !item.deliveredAt).slice(0, 50) });
      return;
    }
    const pathParts = url.pathname.split("/");
    const alertId = pathParts.length === 6 && pathParts[5] === "ack" && /^[a-f0-9]{32}$/.test(pathParts[4]) ? pathParts[4] : null;
    if (request.method === "POST" && alertId) {
      const store = readPlatformStore();
      const alert = store.alerts.find(item => item.id === alertId);
      if (!alert) { sendJson(response, 404, { error: "Alert not found" }); return; }
      alert.deliveredAt = new Date().toISOString();
      writePlatformStore(store);
      sendJson(response, 200, { acknowledged: true });
      return;
    }
    response.writeHead(405, { Allow: "GET, POST" }).end();
    return;
  }

  if (url.pathname === "/healthz") {
    sendJson(response, 200, { ok: true });
    return;
  }

  if (url.pathname === "/api/admin/access") {
    if (!adminAuthorized(request)) {
      sendJson(response, 401, { error: "Unauthorized" });
      return;
    }
    try {
      if (request.method === "GET") {
        sendJson(response, 200, { users: readAccessList() });
        return;
      }
      if (request.method === "POST") {
        const body = JSON.parse(await readBody(request));
        const id = String(body.discordId || "");
        if (!/^\d{17,20}$/.test(id)) {
          sendJson(response, 400, { error: "Invalid Discord user ID" });
          return;
        }
        const users = readAccessList();
        if (!users.includes(id)) users.push(id);
        writeAccessList(users);
        sendJson(response, 200, { added: id, users: users.length });
        return;
      }
      if (request.method === "DELETE") {
        const body = JSON.parse(await readBody(request));
        const id = String(body.discordId || "");
        if (!/^\d{17,20}$/.test(id)) {
          sendJson(response, 400, { error: "Invalid Discord user ID" });
          return;
        }
        const users = readAccessList().filter(value => value !== id);
        writeAccessList(users);
        sendJson(response, 200, { removed: id, users: users.length });
        return;
      }
      response.writeHead(405, { Allow: "GET, POST, DELETE" }).end();
    } catch (error) {
      sendJson(response, 400, { error: error.message === "Request body too large" ? error.message : "Invalid request" });
    }
    return;
  }

  if (url.pathname === "/auth/github/login") {
    const user = githubAuthorizedUser(request);
    if (!user) { response.writeHead(302, { Location: "/login" }).end(); return; }
    const state = randomBytes(24).toString("base64url");
    const verifier = randomBytes(32).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const authorize = new URL("https://github.com/login/oauth/authorize");
    authorize.search = new URLSearchParams({
      client_id: required("GITHUB_APP_CLIENT_ID"),
      redirect_uri: required("GITHUB_REDIRECT_URI"),
      state,
      scope: "offline_access",
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    response.writeHead(302, {
      Location: authorize.toString(),
      "Cache-Control": "no-store",
      "Set-Cookie": [`railwaymk_github_state=${state}; ${cookieOptions(600)}`, `railwaymk_github_verifier=${verifier}; ${cookieOptions(600)}`],
    }).end();
    return;
  }

  if (url.pathname === "/auth/github/callback") {
    try { await handleGitHubCallback(url, request, response); }
    catch (error) {
      console.error("GitHub OAuth callback failed:", error.message);
      response.writeHead(302, { Location: "/?github=failed", "Set-Cookie": `railwaymk_github_state=; ${cookieOptions(0)}` }).end();
    }
    return;
  }

  if (url.pathname === "/auth/login") {
    const state = randomBytes(24).toString("base64url");
    const clientId = required("DISCORD_CLIENT_ID");
    const redirectUri = required("DISCORD_REDIRECT_URI");
    const authorize = new URL("https://discord.com/oauth2/authorize");
    authorize.search = new URLSearchParams({
      client_id: clientId,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "identify",
      state,
    }).toString();
    response.writeHead(302, {
      Location: authorize.toString(),
      "Cache-Control": "no-store",
      "Set-Cookie": `railwaymk_oauth_state=${state}; ${cookieOptions(600)}`,
    });
    response.end();
    return;
  }

  if (url.pathname === "/auth/callback") {
    try {
      await handleOAuthCallback(url, request, response);
    } catch (error) {
      console.error("OAuth callback failed:", error.message);
      sendLogin(response, "Discord認証の処理に失敗しました。設定を確認してください。");
    }
    return;
  }

  if (url.pathname === "/auth/logout" && request.method === "POST") {
    response.writeHead(303, { Location: "/login", "Set-Cookie": `railwaymk_session=; ${cookieOptions(0)}` });
    response.end();
    return;
  }


  if (url.pathname.startsWith("/api/github/")) {
    const user = githubAuthorizedUser(request);
    if (!user) { sendJson(response, 401, { error: "Unauthorized" }); return; }
    try { await handleGitHubApi(request, response, user, url); }
    catch (error) { console.error("GitHub API failed:", error.message); sendJson(response, 500, { error: "GitHub連携の処理に失敗しました。" }); }
    return;
  }

  const ownedApiMatch = url.pathname.match(/^\/api\/services\/([0-9a-f-]{36})\/(deployments|metrics|metrics-history|health-check|health-status|logs|variables(?:\/import)?|domains|source|deploy|restart|stop|redeploy|rollback|cancel|template|settings|upload)$/);
  if (ownedApiMatch) {
    const user = readSession(request);
    if (!user || !readAccessList().includes(user.id)) {
      sendJson(response, 401, { error: "Unauthorized" });
      return;
    }
    try {
      await handleOwnedServiceApi(request, response, user, url, ownedApiMatch[1]);
    } catch (error) {
      console.error("Owned service API failed:", error.message);
      sendJson(response, error.status || 500, { error: error.status ? error.message : "サービス操作に失敗しました。" });
    }
    return;
  }

  const adminServiceMatch = url.pathname.match(/^\/api\/admin\/services\/([0-9a-f-]{36})\/(stop|restart|delete)$/);
  if (adminServiceMatch) {
    const user = readSession(request);
    const admins = (process.env.ADMIN_DISCORD_IDS || "").split(",").map(value => value.trim()).filter(value => /^\d{17,20}$/.test(value));
    if (!user || !admins.includes(user.id)) {
      sendJson(response, 403, { error: "管理者権限がありません。" });
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { Allow: "POST" }).end();
      return;
    }
    try {
      const serviceId = adminServiceMatch[1];
      const action = adminServiceMatch[2];
      const store = readPlatformStore();
      const service = store.services.find(item => item.id === serviceId && item.id !== process.env.RAILWAY_SERVICE_ID);
      if (!service) {
        sendJson(response, 404, { error: "サービスが見つかりません。" });
        return;
      }
      if (action === "delete") {
        await railwayGraphql("mutation deleteService($id: String!) { serviceDelete(id: $id) }", { id: serviceId });
        store.services = store.services.filter(item => item.id !== serviceId);
        writePlatformStore(store);
      } else {
        const deployments = await latestDeployments(serviceId, 1);
        if (!deployments[0]) {
          sendJson(response, 409, { error: "操作できるデプロイがありません。" });
          return;
        }
        if (action === "stop") {
          await railwayGraphql("mutation stop($id: String!) { deploymentStop(id: $id) }", { id: deployments[0].id });
        } else {
          await railwayGraphql("mutation restart($id: String!) { deploymentRestart(id: $id) }", { id: deployments[0].id });
        }
      }
      auditAction(user.id, serviceId, "admin.service." + action, { ownerId: service.ownerId });
      sendJson(response, 202, { serviceId, action });
    } catch (error) {
      console.error("Admin service action failed:", error.message);
      sendJson(response, error.status || 500, { error: error.status ? error.message : "管理操作に失敗しました。" });
    }
    return;
  }

  if (url.pathname === "/api/admin/overview") {
    const user = readSession(request);
    const admins = (process.env.ADMIN_DISCORD_IDS || "").split(",").map(value => value.trim()).filter(value => /^\d{17,20}$/.test(value));
    if (!user || !admins.includes(user.id)) {
      sendJson(response, 403, { error: "管理者権限がありません。" });
      return;
    }
    if (request.method === "POST" || request.method === "DELETE") {
      const body = JSON.parse(await readBody(request));
      const id = typeof body.discordId === "string" ? body.discordId.trim() : "";
      if (!/^\d{17,20}$/.test(id)) {
        sendJson(response, 400, { error: "DiscordユーザーIDが不正です。" });
        return;
      }
      const users = readAccessList();
      const next = request.method === "POST"
        ? [...new Set([...users, id])]
        : users.filter(value => value !== id);
      writeAccessList(next);
      auditAction(user.id, null, request.method === "POST" ? "access.add" : "access.remove", { targetUserId: id });
      sendJson(response, 200, { changed: id, users: next });
      return;
    }
    if (request.method !== "GET") {
      response.writeHead(405, { Allow: "GET, POST, DELETE" }).end();
      return;
    }
    const store = readPlatformStore();
    const resourceSamples = [];
    const servicesToSample = store.services.slice(0, 100);
    for (let index = 0; index < servicesToSample.length; index += 5) {
      const batch = await Promise.all(servicesToSample.slice(index, index + 5).map(async service => {
        try { return { service, metrics: await serviceMetrics(service.id) }; }
        catch { return { service, metrics: null }; }
      }));
      resourceSamples.push(...batch);
    }
    const ownerTotals = new Map();
    for (const { service, metrics } of resourceSamples) {
      const total = ownerTotals.get(service.ownerId) || { ownerId: service.ownerId, serviceCount: 0, measuredCpuServices: 0, measuredMemoryServices: 0, cpuCores: 0, memoryMB: 0 };
      total.serviceCount += 1;
      if (metrics?.cpuCores != null) { total.cpuCores += metrics.cpuCores; total.measuredCpuServices += 1; }
      if (metrics?.memoryMB != null) { total.memoryMB += metrics.memoryMB; total.measuredMemoryServices += 1; }
      ownerTotals.set(service.ownerId, total);
    }
    const resourceUsage = [...ownerTotals.values()].map(item => ({ ...item, cpuCores: item.measuredCpuServices ? Math.round(item.cpuCores * 1000) / 1000 : null, memoryMB: item.measuredMemoryServices ? Math.round(item.memoryMB * 10) / 10 : null }));
    sendJson(response, 200, {
      resourceUsage,
      resourceUsageSampledServices: resourceSamples.length,
      resourceUsageTotalServices: store.services.length,
      users: readAccessList(),
      services: store.services.map(({ id, name, type, ownerId, createdAt }) => ({ id, name, type, ownerId, createdAt })),
      audit: existsSync(join(dataDir, "platform-audit.jsonl"))
        ? readFileSync(join(dataDir, "platform-audit.jsonl"), "utf8").trim().split("\n").filter(Boolean).slice(-100).reverse().map(line => {
          try { return JSON.parse(line); } catch { return null; }
        }).filter(Boolean)
        : [],
    });
    return;
  }

  if (url.pathname === "/api/services") {
    const user = readSession(request);
    if (!user || !readAccessList().includes(user.id)) {
      sendJson(response, 401, { error: "Unauthorized" });
      return;
    }
    try {
      await handleServicesApi(request, response, user);
    } catch (error) {
      console.error("Services API failed:", error.message);
      sendJson(response, error.status || 500, { error: error.status ? error.message : "サービス操作に失敗しました。" });
    }
    return;
  }

  if (url.pathname === "/api/session") {
    const user = readSession(request);
    if (!user) {
      sendJson(response, 401, { authenticated: false });
      return;
    }
    if (!readAccessList().includes(user.id)) {
      sendJson(response, 401, { authenticated: false }, { "Set-Cookie": `railwaymk_session=; ${cookieOptions(0)}` });
      return;
    }
    sendJson(response, 200, { authenticated: true, user: { id: user.id, username: user.username } });
    return;
  }

  if (request.headers["user-agent"]?.includes("Discordbot/") && (url.pathname === "/" || url.pathname === "/index.html")) {
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    createReadStream(join(root, "index.html")).pipe(response);
    return;
  }

  const user = readSession(request);
  if (!user || !readAccessList().includes(user.id)) {
    if (url.pathname === "/login") sendLogin(response);
    else {
      response.writeHead(302, { Location: "/login", "Cache-Control": "no-store" }).end();
    }
    return;
  }

  const pathname = decodeURIComponent(url.pathname);
  const file = normalize(join(root, pathname));
  if (file !== root && !file.startsWith(root + sep)) {
    response.writeHead(403).end("Forbidden");
    return;
  }
  const target = existsSync(file) && statSync(file).isFile() ? file : join(root, "index.html");
  response.writeHead(200, {
    "Content-Type": mimeTypes[extname(target)] || "application/octet-stream",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  });
  createReadStream(target).pipe(response);
}

if (!existsSync(join(root, "index.html"))) throw new Error("Production build not found. Run npm run build first.");
mkdirSync(dataDir, { recursive: true });
readAccessList();
createServer((request, response) => {
  handle(request, response).catch(error => {
    console.error("Request failed:", error.message);
    if (!response.headersSent) response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Internal Server Error");
  });
}).listen(port, "0.0.0.0", () => {
  process.stdout.write(`RailWayMK Server listening on port ${port}\n`);
  setTimeout(() => void monitorServices(), 15000);
  setInterval(() => void monitorServices(), 60 * 1000);
  setTimeout(() => void monitorHealthChecks(), 25000);
  setInterval(() => void monitorHealthChecks(), 5 * 60 * 1000);
});
