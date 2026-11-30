"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-routes-"));
process.env.DB_PATH = path.join(tmpDir, "test.sqlite");
process.env.ADMIN_PASSWORD = "TestPassword123!";
process.env.ALLOW_REGISTRATION = "true";
process.env.PORT = "0";

const db = require("../src/db");
const auth = require("../src/auth");
const { app, server } = require("../server");

let baseUrl;
let adminToken;

test.before(async () => {
  // create admin user manually (bootstrap skipped in tests)
  const hash = await auth.hashPassword("TestPassword123!");
  const id = db.createUser({
    username: "admin",
    passwordHash: hash,
    role: "admin",
  });
  db.ensureBrowserSession(id);

  await new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      baseUrl = `http://127.0.0.1:${port}`;
      resolve();
    });
  });

  // login as admin to get session cookie
  const res = await request(
    "POST",
    "/api/auth/login",
    { username: "admin", password: "TestPassword123!" },
    { Origin: baseUrl },
  );
  const setCookie = res.headers["set-cookie"];
  adminToken = (setCookie || []).map((c) => c.split(";")[0]).join("; ");
});

test.after(() => {
  server.close();
  try {
    db.getDb().close();
  } catch (e) {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function request(method, urlPath, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const opts = {
      method,
      hostname: "127.0.0.1",
      port: new URL(baseUrl).port,
      path: urlPath,
      headers: { ...headers },
    };
    if (data) opts.headers["Content-Type"] = "application/json";
    const req = http.request(opts, (res) => {
      let raw = "";
      res.on("data", (c) => (raw += c));
      res.on("end", () => {
        let json = null;
        try {
          json = JSON.parse(raw);
        } catch (e) {}
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: raw,
          json,
        });
      });
    });
    req.on("error", reject);
    if (data) req.write(data);
    req.end();
  });
}

test("routes: /health returns ok", async () => {
  const res = await request("GET", "/health");
  assert.equal(res.status, 200);
  assert.equal(res.json.ok, true);
});

test("routes: home page loads", async () => {
  const res = await request("GET", "/");
  assert.equal(res.status, 200);
  assert.match(res.body, /Chromium Cloud/);
});

test("routes: /api/auth/me requires session", async () => {
  const res = await request("GET", "/api/auth/me");
  assert.equal(res.status, 401);
});

test("routes: login flow sets session and /api/auth/me works", async () => {
  assert.ok(adminToken, "session cookie missing");
  const res = await request("GET", "/api/auth/me", null, {
    Cookie: adminToken,
  });
  assert.equal(res.status, 200);
  assert.equal(res.json.user.username, "admin");
  assert.equal(res.json.user.role, "admin");
});

test("routes: /api/csrf returns token for session", async () => {
  const res = await request("GET", "/api/csrf", null, { Cookie: adminToken });
  assert.equal(res.status, 200);
  assert.ok(res.json.csrfToken);
});
