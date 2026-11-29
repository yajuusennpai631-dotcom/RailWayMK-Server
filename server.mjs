import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { randomBytes, createHmac, timingSafeEqual } from "node:crypto";
import { extname, join, normalize, sep } from "node:path";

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
  if (!existsSync(platformFile)) writeFileSync(platformFile, JSON.stringify({ services: [] }) + "\\n", { mode: 0o600 });
  const value = JSON.parse(readFileSync(platformFile, "utf8"));
  if (!value || !Array.isArray(value.services)) throw new Error("Platform store is invalid");
  return value;
}

function writePlatformStore(value) {
  const temporary = `${platformFile}.${randomBytes(6).toString("hex")}.tmp`;
  writeFileSync(temporary, JSON.stringify(value) + "\\n", { mode: 0o600 });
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
    const services = store.services.filter(item => item.ownerId === user.id);
    sendJson(response, 200, {
      services: services.map(({ id, name, type, createdAt }) => ({
        id, name, type, createdAt, status: "Unknown", cpu: null, memory: null,
      })),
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
      const owned = store.services.find(item => item.id === id && item.ownerId === user.id);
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
    if (!name || name.length > 48 || /[\\r\\n\\0]/.test(name)) {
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

async function handle(request, response) {
  let url;
  try {
    url = new URL(request.url || "/", "http://localhost");
  } catch {
    response.writeHead(400).end("Bad Request");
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
});
