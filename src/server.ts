import express from "express";
import { DatabaseSync } from "node:sqlite";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDirectory = path.resolve(process.env.DATA_DIR || path.join(root, "data"));
mkdirSync(dataDirectory, { recursive: true });

const database = new DatabaseSync(path.join(dataDirectory, "callback-desk.sqlite"));
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT NOT NULL,
    message TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new', 'in_progress', 'closed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS admin (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    username TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL
  );
`);

const configuredPassword = process.env.ADMIN_PASSWORD;
const configuredUsername = process.env.ADMIN_USERNAME?.trim() || "admin";
const adminExists = database.prepare("SELECT 1 FROM admin WHERE id = 1").get();
if (!adminExists) {
  if (!configuredPassword || configuredPassword.length < 8) {
    console.error("First launch requires ADMIN_PASSWORD with at least 8 characters.");
    process.exit(1);
  }
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(configuredPassword, salt, 64).toString("hex");
  database.prepare("INSERT INTO admin (id, username, password_hash, salt) VALUES (1, ?, ?, ?)")
    .run(configuredUsername, hash, salt);
  console.log(`Created admin account: ${configuredUsername}`);
}

type Session = { expiresAt: number };
const sessions = new Map<string, Session>();
const SESSION_AGE = 8 * 60 * 60 * 1000;

function parseCookies(header = "") {
  return Object.fromEntries(header.split(";").map((part) => {
    const [key, ...value] = part.trim().split("=");
    return [key, decodeURIComponent(value.join("="))];
  }).filter(([key]) => key));
}

function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const token = parseCookies(req.headers.cookie).session;
  const session = token && sessions.get(token);
  if (!session || session.expiresAt < Date.now()) {
    if (token) sessions.delete(token);
    return res.status(401).json({ error: "Sign in required" });
  }
  session.expiresAt = Date.now() + SESSION_AGE;
  next();
}

function text(value: unknown, maxLength: number) {
  return typeof value === "string" ? value.trim().slice(0, maxLength) : "";
}

function validPhone(phone: string) {
  return /^[+\d][\d\s().-]{6,24}$/.test(phone) && phone.replace(/\D/g, "").length >= 7;
}

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "32kb" }));

  app.post("/api/requests", (req, res) => {
    const name = text(req.body?.name, 80);
    const phone = text(req.body?.phone, 30);
    const message = text(req.body?.message, 1000);
    const errors: Record<string, string> = {};
    if (name.length < 2) errors.name = "Please enter at least 2 characters.";
    if (!validPhone(phone)) errors.phone = "Please enter a valid phone number.";
    if (Object.keys(errors).length) return res.status(422).json({ errors });

    const result = database.prepare(
      "INSERT INTO requests (name, phone, message) VALUES (?, ?, ?)"
    ).run(name, phone, message);
    res.status(201).json({ id: Number(result.lastInsertRowid), message: "Request saved" });
  });

  app.post("/api/auth/login", (req, res) => {
    const username = text(req.body?.username, 80);
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    const admin = database.prepare("SELECT username, password_hash, salt FROM admin WHERE id = 1").get() as
      | { username: string; password_hash: string; salt: string }
      | undefined;
    const supplied = admin ? scryptSync(password, admin.salt, 64) : Buffer.alloc(64);
    const expected = admin ? Buffer.from(admin.password_hash, "hex") : Buffer.alloc(64, 1);
    const valid = !!admin && username === admin.username && timingSafeEqual(supplied, expected);
    if (!valid) return res.status(401).json({ error: "Incorrect username or password." });

    const token = randomBytes(32).toString("hex");
    sessions.set(token, { expiresAt: Date.now() + SESSION_AGE });
    res.setHeader("Set-Cookie", `session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_AGE / 1000}`);
    res.json({ ok: true });
  });

  app.post("/api/auth/logout", (req, res) => {
    const token = parseCookies(req.headers.cookie).session;
    if (token) sessions.delete(token);
    res.setHeader("Set-Cookie", "session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
    res.status(204).end();
  });

  app.get("/api/auth/me", requireAdmin, (_req, res) => res.json({ authenticated: true }));

  app.get("/api/admin/requests", requireAdmin, (req, res) => {
    const status = typeof req.query.status === "string" ? req.query.status : "all";
    const allowed = ["new", "in_progress", "closed"];
    const requests = status === "all"
      ? database.prepare("SELECT id, name, phone, status, created_at FROM requests ORDER BY created_at DESC, id DESC").all()
      : allowed.includes(status)
        ? database.prepare("SELECT id, name, phone, status, created_at FROM requests WHERE status = ? ORDER BY created_at DESC, id DESC").all(status)
        : [];
    const totals = database.prepare(
      `SELECT
        COUNT(*) AS all_count,
        SUM(CASE WHEN status = 'new' THEN 1 ELSE 0 END) AS new_count,
        SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) AS in_progress_count,
        SUM(CASE WHEN status = 'closed' THEN 1 ELSE 0 END) AS closed_count
      FROM requests`
    ).get() as Record<string, number>;
    res.json({
      requests,
      counts: {
        all: totals.all_count,
        new: totals.new_count,
        in_progress: totals.in_progress_count,
        closed: totals.closed_count
      }
    });
  });

  app.get("/api/admin/requests/:id", requireAdmin, (req, res) => {
    const request = database.prepare("SELECT * FROM requests WHERE id = ?").get(req.params.id);
    if (!request) return res.status(404).json({ error: "Request not found" });
    const comments = database.prepare("SELECT id, body, created_at FROM comments WHERE request_id = ? ORDER BY created_at ASC, id ASC").all(req.params.id);
    res.json({ ...request, comments });
  });

  app.patch("/api/admin/requests/:id", requireAdmin, (req, res) => {
    const status = req.body?.status;
    if (!["new", "in_progress", "closed"].includes(status)) {
      return res.status(422).json({ error: "Invalid status" });
    }
    const result = database.prepare("UPDATE requests SET status = ?, updated_at = datetime('now') WHERE id = ?").run(status, req.params.id);
    if (!result.changes) return res.status(404).json({ error: "Request not found" });
    res.json({ status });
  });

  app.post("/api/admin/requests/:id/comments", requireAdmin, (req, res) => {
    const body = text(req.body?.body, 2000);
    if (!body) return res.status(422).json({ error: "Comment cannot be empty." });
    if (!database.prepare("SELECT 1 FROM requests WHERE id = ?").get(req.params.id)) {
      return res.status(404).json({ error: "Request not found" });
    }
    const result = database.prepare("INSERT INTO comments (request_id, body) VALUES (?, ?)").run(req.params.id, body);
    const comment = database.prepare("SELECT id, body, created_at FROM comments WHERE id = ?").get(result.lastInsertRowid);
    res.status(201).json(comment);
  });

  app.use(express.static(path.join(root, "public"), { extensions: ["html"] }));
  app.get("/admin", (_req, res) => res.sendFile(path.join(root, "public", "admin.html")));
  app.use((_req, res) => res.status(404).json({ error: "Not found" }));
  return app;
}

if (process.env.NODE_ENV !== "test") {
  const port = Number(process.env.PORT) || 3000;
  createApp().listen(port, () => console.log(`Callback Desk is running at http://localhost:${port}`));
}
