"use strict";

const express = require("express");
const http = require("node:http");
const httpProxy = require("http-proxy");
const cookieParser = require("cookie-parser");
const fs = require("node:fs");
const path = require("node:path");

const db = require("./src/db");
const auth = require("./src/auth");
const containers = require("./src/containers");

const PORT = parseInt(process.env.PORT || "3000", 10);
const ALLOW_REGISTRATION =
  (process.env.ALLOW_REGISTRATION || "true").toLowerCase() === "true";

const app = express();
app.set("trust proxy", true);

// Security headers (CSP permissive for proxied Selkies content)
app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // Only apply strict CSP to gateway pages, not proxied content
  if (!req.url.startsWith("/browser")) {
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; font-src 'self' data:; frame-src 'self'; frame-ancestors 'self';",
    );
  }
  next();
});

app.use(express.json({ limit: "1mb" }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, "public")));

function getSessionUser(req) {
  const cookies = auth.parseCookies(req.headers.cookie);
  const sid = cookies[auth.SESSION_COOKIE];
  if (!sid) return null;
  const session = db.getActiveSession(auth.hashToken(sid));
  if (!session) return null;
  if (new Date(session.expires_at).getTime() < Date.now()) {
    db.revokeSession(auth.hashToken(sid));
    return null;
  }
  if (!session.active) return null;
  return { user: session, sid };
}

function requireAuthPage(req, res, next) {
  if (!getSessionUser(req)) return res.redirect("/login");
  next();
}

function requireAdminPage(req, res, next) {
  const su = getSessionUser(req);
  if (!su) return res.redirect("/login");
  if (su.user.role !== "admin") return res.status(403).send("Forbidden");
  next();
}

// Public pages
app.get("/", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "index.html")),
);
app.get("/home", (req, res) => res.redirect("/"));
app.get("/login", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "login.html")),
);
app.get("/register", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "register.html")),
);
app.get("/forgot-password", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "forgot-password.html")),
);

// Authenticated pages
app.get("/dashboard", requireAuthPage, (req, res) =>
  res.sendFile(path.join(__dirname, "public", "dashboard.html")),
);
app.get("/session", requireAuthPage, (req, res) => {
  const su = getSessionUser(req);
  const bs = db.ensureBrowserSession(su.user.user_id);
  res.redirect("/session/" + bs.id);
});
app.get("/session/:id", requireAuthPage, (req, res) =>
  res.sendFile(path.join(__dirname, "public", "session.html")),
);
app.get("/settings", requireAuthPage, (req, res) =>
  res.sendFile(path.join(__dirname, "public", "settings.html")),
);
app.get("/profile", requireAuthPage, (req, res) => res.redirect("/settings"));

// Admin
app.get("/admin", requireAdminPage, (req, res) =>
  res.sendFile(path.join(__dirname, "public", "admin.html")),
);
app.get("/admin/*", requireAdminPage, (req, res) =>
  res.sendFile(path.join(__dirname, "public", "admin.html")),
);

// API
app.get("/health", (req, res) =>
  res.json({ ok: true, maxSessions: 11, active: 0 }),
);

app.get("/api/csrf", auth.requireSession(), (req, res) => {
  res.json({ csrfToken: auth.csrfTokenForSession(req.sessionToken) });
});

app.post("/api/auth/login", auth.requireSameOrigin, async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string") {
    return res.status(400).json({ error: "Identifiants invalides." });
  }
  const user = db.getUserByUsername(username.trim());
  if (!user || !user.active) {
    await auth
      .verifyPassword(password, await auth.hashPassword("dummydummydummy1"))
      .catch(() => false);
    return res.status(401).json({ error: "Identifiants invalides." });
  }
  const ok = await auth.verifyPassword(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: "Identifiants invalides." });
  const token = auth.generateOpaqueToken(32);
  const csrf = auth.csrfTokenForSession(token);
  db.createSession(
    user.id,
    auth.hashToken(token),
    auth.hashToken(csrf),
    auth.SESSION_TTL_HOURS || 8,
  );
  db.ensureBrowserSession(user.id);
  auth.setSessionCookie(res, token);
  db.updateUser(user.id, { lastLoginAt: new Date().toISOString() });
  containers
    .startContainer(user.id)
    .catch((e) => console.error("start container failed:", e.message));
  res.json({
    ok: true,
    user: { id: user.id, username: user.username, role: user.role },
  });
});

app.post("/api/auth/register", auth.requireSameOrigin, async (req, res) => {
  if (!ALLOW_REGISTRATION)
    return res.status(403).json({ error: "Inscription desactivee." });
  const { username, password, email } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string") {
    return res.status(400).json({ error: "Identifiants invalides." });
  }
  if (password.length < 12)
    return res.status(400).json({ error: "Mot de passe trop court (12 min)." });
  if (db.getUserByUsername(username.trim()))
    return res.status(409).json({ error: "Nom d'utilisateur deja pris." });
  const hash = await auth.hashPassword(password);
  const id = db.createUser({
    username: username.trim(),
    passwordHash: hash,
    role: "user",
    email: email || null,
  });
  db.ensureBrowserSession(id);
  res.json({ ok: true, id });
});

app.post("/api/auth/forgot-password", auth.requireSameOrigin, (req, res) => {
  res.json({
    message: "Demande envoyée. Un administrateur réinitialisera ton accès.",
  });
});

app.post(
  "/api/auth/logout",
  auth.requireSession(),
  auth.requireCsrf,
  (req, res) => {
    const cookies = auth.parseCookies(req.headers.cookie);
    const sid = cookies[auth.SESSION_COOKIE];
    if (sid) db.revokeSession(auth.hashToken(sid));
    auth.clearSessionCookie(res);
    res.json({ ok: true });
  },
);

app.get("/api/auth/me", auth.requireSession(), (req, res) => {
  res.json({ user: req.user });
});

app.get("/api/container/status", auth.requireSession(), (req, res) => {
  const userId = req.user.id;
  const bs = db.getBrowserSessionById
    ? db.getBrowserSessionById(req.user.id)
    : null;
  const browserSession = db.ensureBrowserSession(userId);
  const running = containers.isRunning(userId);
  res.json({
    running,
    state: running ? "running" : "stopped",
    session: {
      id: browserSession.id,
      displayName: browserSession.display_name,
    },
    active: running ? 1 : 0,
    max: 11,
  });
});

app.post(
  "/api/container/start",
  auth.requireSession(),
  auth.requireCsrf,
  async (req, res) => {
    try {
      await containers.startContainer(req.user.id);
      res.json({ ok: true });
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  },
);

app.post(
  "/api/container/stop",
  auth.requireSession(),
  auth.requireCsrf,
  (req, res) => {
    containers.stopContainer(req.user.id);
    res.json({ ok: true });
  },
);

app.patch(
  "/api/user/profile",
  auth.requireSession(),
  auth.requireCsrf,
  auth.requireSameOrigin,
  async (req, res) => {
    const { displayName, email, password } = req.body || {};
    const fields = {};
    if (displayName !== undefined) fields.displayName = displayName;
    if (email !== undefined) fields.email = email;
    if (password && password.length >= 12)
      fields.passwordHash = await auth.hashPassword(password);
    db.updateUser(req.user.id, fields);
    res.json({ ok: true });
  },
);

// Proxy
const proxy = httpProxy.createProxyServer({
  ws: true,
  xfwd: true,
  changeOrigin: true,
});
proxy.on("error", (err, req, res) => {
  console.error("proxy error:", err.message);
  if (res && res.writeHead) res.writeHead(502).end("Bad gateway");
});

app.all("/browser*", (req, res) => {
  const su = getSessionUser(req);
  if (!su) return res.status(401).send("Unauthorized");
  const userId = su.user.user_id;
  const requestedSession = req.url.match(
    /^\/browser\/([0-9a-f-]{36})(?=\/|\?|$)/i,
  );
  const browserSession = requestedSession
    ? db.getBrowserSessionById(requestedSession[1])
    : db.ensureBrowserSession(userId);
  if (!browserSession || browserSession.user_id !== userId)
    return res.status(403).send("Forbidden");
  db.touchBrowserSession(browserSession.id);
  containers.touchActivity(userId);
  containers
    .startContainer(userId)
    .catch((e) => console.error("start container failed:", e.message));
  // strip prefix
  req.url =
    req.url.replace(/^\/browser(?:\/[0-9a-f-]{36})?(?=\/|\?|$)/i, "") || "/";
  const target = `http://${containers.containerName(userId)}:3000`;
  proxy.web(req, res, { target });
});

const server = http.createServer(app);

server.on("upgrade", async (req, socket, head) => {
  socket.on("error", (e) => console.error("ws socket error:", e.message));
  if (!req.url.startsWith("/browser")) {
    socket.destroy();
    return;
  }
  const su = getSessionUser(req);
  if (!su) {
    socket.destroy();
    return;
  }
  const userId = su.user.user_id;
  const requestedSession = req.url.match(
    /^\/browser\/([0-9a-f-]{36})(?=\/|\?|$)/i,
  );
  const browserSession = requestedSession
    ? db.getBrowserSessionById(requestedSession[1])
    : db.ensureBrowserSession(userId);
  if (!browserSession || browserSession.user_id !== userId) {
    socket.destroy();
    return;
  }
  db.touchBrowserSession(browserSession.id);
  containers.touchActivity(userId);
  try {
    await containers.startContainer(userId);
  } catch (e) {
    console.error("ws startContainer failed:", e.message);
    socket.destroy();
    return;
  }
  req.url =
    req.url.replace(/^\/browser(?:\/[0-9a-f-]{36})?(?=\/|\?|$)/i, "") || "/";
  const target = `http://${containers.containerName(userId)}:3000`;
  proxy.ws(req, socket, head, { target }, (err) => {
    if (err) console.error("ws proxy error:", err.message);
  });
});

// Bootstrap admin
function bootstrapAdmin() {
  const users = db.listUsers();
  if (users.length > 0) return;
  const username = process.env.ADMIN_USER || "admin";
  const password = process.env.ADMIN_PASSWORD;
  if (!password) {
    console.error("ADMIN_PASSWORD not set and no users exist.");
    return;
  }
  (async () => {
    const hash = await auth.hashPassword(password);
    const id = db.createUser({ username, passwordHash: hash, role: "admin" });
    db.ensureBrowserSession(id);
    console.log(`Bootstrap admin created: username=${username} id=${id}`);
  })().catch((e) => console.error("bootstrap admin failed:", e.message));
}

if (require.main === module) {
  bootstrapAdmin();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`chromium-cloud gateway listening on ${PORT}`);
  });
}

module.exports = { app, server };
