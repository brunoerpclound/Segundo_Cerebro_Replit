import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const socket = net.createServer().listen(0, "127.0.0.1");
await once(socket, "listening");
const { port } = socket.address();
await new Promise((resolve) => socket.close(resolve));
const base = "http://127.0.0.1:" + port;
const dir = await mkdtemp(join(tmpdir(), "segundo-cerebro-smoke-"));
const app = spawn(process.execPath, ["server.js"], {
  env: {
    ...process.env,
    DATABASE_URL: "", SC_REQUIRE_POSTGRES: "", SC_PUBLIC_URL: base,
    SC_DATA: dir, PORT: String(port), HOST: "127.0.0.1",
    OPENROUTER_API_KEY: "", GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "",
    SC_PLATFORM_OWNER_ACCOUNT_ID: "", SC_PLATFORM_OWNER_EMAIL: "",
    SC_PROCESSING_CONCURRENCY: "4", SC_PROCESSING_PER_TENANT: "2",
  },
  stdio: ["ignore", "pipe", "inherit"],
});

const customers = 12;
const batchSize = 10;
const readCount = 600;
const parallel = 30;

async function request(path, { cookie, data, status = 200 } = {}) {
  const headers = cookie ? { cookie } : {};
  const form = data instanceof FormData;
  if (data !== undefined && !form) headers["content-type"] = "application/json";
  const response = await fetch(base + path, {
    method: data === undefined ? "GET" : "POST",
    headers,
    body: data === undefined || form ? data : JSON.stringify(data),
    signal: AbortSignal.timeout(15_000),
  });
  assert.equal(response.status, status, path);
  return { response, result: await response.json() };
}

try {
  await Promise.race([
    once(app.stdout, "data"),
    once(app, "exit").then(() => { throw Error("A aplicação de teste não iniciou."); }),
    delay(20_000, null, { ref: false }).then(() => { throw Error("Inicialização excedeu o tempo de teste."); }),
  ]);
  assert.deepEqual((await request("/healthz")).result, { ok: true });
  await request("/api/state", { data: {}, status: 401 });
  const unauthorized = await request("/mcp", { status: 401 });
  assert.match(unauthorized.response.headers.get("www-authenticate"), /resource_metadata/);
  const tenants = [];
  for (let index = 0; index < customers; index++) {
    const { response } = await request("/api/register", {
      data: { email: "teste" + index + "@example.test", company: "Empresa " + index, password: randomUUID() },
    });
    const cookie = response.headers.getSetCookie()[0].split(";")[0];
    const { result } = await request("/api/state", { cookie, data: {} });
    tenants.push({ cookie, index, rev: result.rev });
  }
  await request("/api/platform/overview", { cookie: tenants[0].cookie, data: {}, status: 403 });
  const started = performance.now();
  await Promise.all(tenants.map(async (tenant) => {
    const data = new FormData();
    const items = Array.from({ length: batchSize }, (_, i) => ({
      name: "Teste " + tenant.index + " - " + i + ".md",
      text: "Conteúdo de teste da empresa " + tenant.index,
      destination: "root",
      brand: "Empresa de exemplo",
    }));
    data.set("metadata", JSON.stringify({ requestId: randomUUID(), rev: tenant.rev, items }));
    data.set("file-0", new Blob(["Anexo de teste " + tenant.index]), items[0].name);
    const { result } = await request("/api/inbox/submit", { cookie: tenant.cookie, data });
    tenant.ids = result.queue.map(({ id }) => id);
    assert.equal(tenant.ids.length, batchSize);
  }));
  await request("/api/inbox/asset/" + tenants[0].ids[0], { cookie: tenants[1].cookie, status: 404 });
  await request("/api/mcp/create", { cookie: tenants[0].cookie, status: 409,
    data: { name: "Sem licença", brands: ["Empresa 0"], canWrite: false, mode: "token" } });

  const timings = [];
  await Promise.all(Array.from({ length: parallel }, async (_, slot) => {
    for (let index = slot; index < readCount; index += parallel) {
      const tenant = tenants[index % tenants.length];
      const begin = performance.now();
      const { result } = await request("/api/inbox/processing", { cookie: tenant.cookie, data: {} });
      timings.push(performance.now() - begin);
      assert.deepEqual(Object.keys(result.jobs).sort(), [...tenant.ids].sort());
    }
  }));

  const deadline = performance.now() + 60_000;
  let completed = 0;
  while (performance.now() < deadline) {
    const results = await Promise.all(tenants.map(({ cookie }) =>
      request("/api/inbox/processing", { cookie, data: {} })));
    completed = results.reduce((sum, value) => sum + Object.values(value.result.jobs)
      .filter(job => job.status === "completed" && job.outcome === "text").length, 0);
    if (completed === customers * batchSize) break;
    await delay(300);
  }
  assert.equal(completed, customers * batchSize, "Documentos processados");
  timings.sort((a, b) => a - b);
  console.log(JSON.stringify({
    customers, documents: completed, readRequests: timings.length, parallel,
    readP95Ms: Math.round(timings[Math.ceil(timings.length * 0.95) - 1]),
    queueElapsedSeconds: Number(((performance.now() - started) / 1000).toFixed(1)),
    accessChecks: ["unauthenticated-session", "unauthenticated-mcp", "super-admin", "cross-tenant-asset", "mcp-license"],
  }, null, 2));
} finally {
  if (app.exitCode === null && app.signalCode === null) {
    const exited = once(app, "exit");
    app.kill();
    await exited;
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 4 });
}
