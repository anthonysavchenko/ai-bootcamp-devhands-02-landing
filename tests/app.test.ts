import test from "node:test";
import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const projectRoot = path.resolve(import.meta.dirname, "..");
const port = 31987;
const baseUrl = `http://127.0.0.1:${port}`;
const dataDirectory = mkdtempSync(path.join(tmpdir(), "callback-desk-test-"));
let server: ChildProcess;

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Test server did not start");
}

function startServer() {
  server = spawn(process.execPath, ["src/server.ts"], {
    cwd: projectRoot,
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDirectory,
      ADMIN_USERNAME: "admin",
      ADMIN_PASSWORD: "test-password-123"
    },
    stdio: "ignore"
  });
}

test("request lifecycle is private and persistent", async (t) => {
  t.after(async () => {
    if (server && server.exitCode === null) {
      server.kill();
      await once(server, "exit");
    }
    rmSync(dataDirectory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  startServer();
  await waitForServer();

  const createResponse = await fetch(`${baseUrl}/api/requests`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Ada Lovelace", phone: "+44 20 7946 0958", message: "Call tomorrow" })
  });
  assert.equal(createResponse.status, 201);
  const created = await createResponse.json() as { id: number };

  const privateResponse = await fetch(`${baseUrl}/api/admin/requests`);
  assert.equal(privateResponse.status, 401);

  const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "test-password-123" })
  });
  assert.equal(loginResponse.status, 200);
  const cookie = loginResponse.headers.getSetCookie()[0].split(";")[0];

  const authHeaders = { Cookie: cookie, "Content-Type": "application/json" };
  const listResponse = await fetch(`${baseUrl}/api/admin/requests?status=new`, {
    headers: { Cookie: cookie }
  });
  const list = await listResponse.json() as {
    requests: Array<{ id: number }>;
    counts: Record<string, number>;
  };
  assert.equal(list.requests[0].id, created.id);
  assert.equal(list.counts.new, 1);
  assert.equal(list.counts.all, 1);

  await fetch(`${baseUrl}/api/admin/requests/${created.id}`, {
    method: "PATCH",
    headers: authHeaders,
    body: JSON.stringify({ status: "closed" })
  });
  await fetch(`${baseUrl}/api/admin/requests/${created.id}/comments`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ body: "Consultation complete." })
  });

  server.kill();
  await new Promise<void>((resolve) => server.once("exit", () => resolve()));
  startServer();
  await waitForServer();

  const secondLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "admin", password: "test-password-123" })
  });
  const secondCookie = secondLogin.headers.getSetCookie()[0].split(";")[0];
  const detailResponse = await fetch(`${baseUrl}/api/admin/requests/${created.id}`, {
    headers: { Cookie: secondCookie }
  });
  const detail = await detailResponse.json() as { status: string; comments: Array<{ body: string }> };
  assert.equal(detail.status, "closed");
  assert.equal(detail.comments[0].body, "Consultation complete.");
});
