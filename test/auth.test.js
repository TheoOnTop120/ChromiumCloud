"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-auth-"));
process.env.DB_PATH = path.join(tmpDir, "test.sqlite");
process.env.ADMIN_PASSWORD = "TestPassword123!";

const db = require("../src/db");
const auth = require("../src/auth");

test.after(() => {
  try {
    db.getDb().close();
  } catch (e) {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("auth: Argon2id hashes verify and reject wrong passwords", async () => {
  const encoded = await auth.hashPassword("correct horse battery");
  assert.match(encoded, /^argon2id\$v=19\$/);
  assert.equal(
    await auth.verifyPassword("correct horse battery", encoded),
    true,
  );
  assert.equal(await auth.verifyPassword("wrong password", encoded), false);
  await assert.rejects(() => auth.hashPassword("short"));
});

test("auth: opaque token + csrf helpers", () => {
  const token = auth.generateOpaqueToken();
  assert.equal(typeof token, "string");
  assert.ok(token.length >= 32);
  const hash = auth.hashToken(token);
  assert.equal(auth.hashToken(token), hash);
  const csrf = auth.csrfTokenForSession(token);
  assert.equal(typeof csrf, "string");
  assert.ok(csrf.length > 0);
});

test("auth: session middleware accepts valid session and csrf", () => {
  const d = db.getDb();
  const userId = db.createUser({
    username: "bob",
    passwordHash: "x",
    role: "user",
  });
  db.ensureBrowserSession(userId);
  const token = auth.generateOpaqueToken();
  const csrf = auth.csrfTokenForSession(token);
  const sessionId = auth.hashToken(token);
  db.createSession(userId, sessionId, auth.hashToken(csrf), 1);

  const req = {
    headers: { cookie: `${auth.SESSION_COOKIE}=${encodeURIComponent(token)}` },
  };
  const res = {
    statusCode: 0,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
  let called = false;
  auth.requireSession(d)(req, res, () => {
    called = true;
  });
  assert.equal(called, true);
  assert.equal(req.user.id, userId);

  req.headers["x-csrf-token"] = csrf;
  let csrfCalled = false;
  auth.requireCsrf()(req, res, () => {
    csrfCalled = true;
  });
  assert.equal(csrfCalled, true);

  // wrong csrf rejected
  req.headers["x-csrf-token"] = "wrong";
  let badCalled = false;
  auth.requireCsrf()(req, res, () => {
    badCalled = true;
  });
  assert.equal(badCalled, false);
});

test("auth: requireAdmin blocks non-admin", () => {
  const req = { user: { role: "user" } };
  const res = {
    statusCode: 0,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
    send(b) {
      this.body = b;
      return this;
    },
  };
  let called = false;
  auth.requireAdmin(req, res, () => {
    called = true;
  });
  assert.equal(called, false);
  assert.equal(res.statusCode, 403);
});

test("auth: expired session rejected", () => {
  const d = db.getDb();
  const userId = db.createUser({
    username: "carol",
    passwordHash: "x",
    role: "user",
  });
  const token = auth.generateOpaqueToken();
  const csrf = auth.csrfTokenForSession(token);
  db.createSession(userId, auth.hashToken(token), auth.hashToken(csrf), -1);
  const req = {
    headers: { cookie: `${auth.SESSION_COOKIE}=${encodeURIComponent(token)}` },
  };
  const res = {
    statusCode: 0,
    body: null,
    status(c) {
      this.statusCode = c;
      return this;
    },
    json(b) {
      this.body = b;
      return this;
    },
  };
  let called = false;
  auth.requireSession(d)(req, res, () => {
    called = true;
  });
  assert.equal(called, false);
});
