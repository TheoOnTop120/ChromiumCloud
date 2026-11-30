"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-sqlite-"));
process.env.DB_PATH = path.join(tmpDir, "test.sqlite");
process.env.ADMIN_PASSWORD = "TestPassword123!";

const db = require("../src/db");

test.after(() => {
  try {
    db.getDb().close();
  } catch (e) {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("sqlite: database opens and core tables exist", () => {
  const d = db.getDb();
  const tables = d
    .prepare("SELECT name FROM sqlite_master WHERE type='table'")
    .all()
    .map((r) => r.name);
  for (const t of ["users", "sessions", "browser_sessions", "audit_log"]) {
    assert.ok(tables.includes(t), `missing table ${t}`);
  }
});

test("sqlite: user CRUD works", () => {
  const hash = "argon2id-placeholder";
  const id = db.createUser({
    username: "alice",
    passwordHash: hash,
    role: "user",
  });
  assert.ok(id > 0);
  const u = db.getUserById(id);
  assert.equal(u.username, "alice");
  assert.equal(u.role, "user");
  assert.equal(db.getUserByUsername("alice").id, id);
  db.updateUser(id, { displayName: "Alice A.", email: "alice@example.com" });
  assert.equal(db.getUserById(id).display_name, "Alice A.");
  assert.equal(db.getUserById(id).email, "alice@example.com");
});
