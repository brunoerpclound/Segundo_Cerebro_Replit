import { companyCount, manageLicensing, prepareLicensing } from "./licensing.js";
import { saveEnrichment } from "./enrichment.js";
import { prepareDocumentAI, summaryInputLimit } from "./document-ai.js";
import { prepareProcessing, processScheduledBatch, startProcessing } from "./processing.js";
import { changeInboxCatalog } from "./inbox.js";
import { onboarding } from "./activation.js";
import { monthKey, recordCollection } from "./public/collection.js";
import { prepareQueue, submitInbox, changeInbox, formats } from "./inbox.js";
import { prepareLibrary, changeLibrary, editDocument, queryLibrary } from "./library.js";
import { manageMcp, prepareMcp } from "./mcp-connections.js";
import { createDocumentMcp } from "./mcp-server.js";
import { isMcpOAuth, mcpOAuth } from "./mcp-oauth.js";
import { isPlatformOwner, preparePlatform, workspaceForSession } from "./platform.js";
import http from "node:http";
import { readFile } from "node:fs/promises";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import path from "node:path";
const scheduledProcessing = process.argv[2] === "--process-queue";
if ((scheduledProcessing || process.env.SC_REQUIRE_POSTGRES === "1") && !process.env.DATABASE_URL)
  throw Error("Configure DATABASE_URL antes de publicar o Segundo Cérebro.");
const db = process.env.DATABASE_URL
  ? new pg.Pool({ connectionString: process.env.DATABASE_URL })
  : new PGlite(
      process.env.SC_DATA ||
        path.join(process.env.LOCALAPPDATA || ".", "SegundoCerebro"),
    );
const query = async (sql, ...args) => (await db.query(sql, args)).rows[0];
async function transaction(run) {
  if (!process.env.DATABASE_URL)
    return db.transaction(tx => run(async (sql, ...args) => (await tx.query(sql, args)).rows[0]));
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await run(async (sql, ...args) => (await client.query(sql, args)).rows[0]);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
const secureCookie = process.env.SC_PUBLIC_URL?.startsWith("https:") ? "; Secure" : "";
await query(
  "CREATE TABLE IF NOT EXISTS accounts(id serial primary key,email text unique,salt text,secret text,data jsonb,rev int default 0)",
);
await query(
  "CREATE TABLE IF NOT EXISTS sessions(token text primary key,owner int references accounts,seen timestamptz default now())",
);
await query(
  "CREATE TABLE IF NOT EXISTS inbox_assets(id uuid primary key, owner int references accounts, bytes bytea not null)",
);
await query(
  "CREATE TABLE IF NOT EXISTS inbox_requests(owner int references accounts, id uuid, primary key(owner,id))",
);
const token = () => randomBytes(32).toString("hex");
function initial(company) {
  return {
    company,
    brands: ["Empresa de exemplo"],
    docs: [],
    queue: [],
    minutes: 120,
    threshold: 80,
  };
}
function check(ok, message) {
  if (!ok) throw new Error(message);
}
await preparePlatform(query);
await prepareLicensing(query);
await prepareProcessing(query);
await prepareDocumentAI(query);
if (scheduledProcessing) {
  try {
    const claimed = await processScheduledBatch(query, transaction);
    console.log("Tentativas de processamento nesta execução:", claimed);
  } finally {
    await db.end();
  }
  process.exit(0);
}
await prepareMcp(query);
const documentMcp = createDocumentMcp(query, transaction);
const activate = await onboarding(query);
if (process.env.SC_PROCESSING_SCHEDULED !== "1") startProcessing(query, transaction);
http
  .createServer(async (req, res) => {
    const send = (v, status = 200) => {
      res.writeHead(status, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(JSON.stringify(v));
    };
    try {
      const url = new URL(req.url, "http://localhost");
      const route = url.pathname;
      if (route === "/healthz") {
        if (!["GET", "HEAD"].includes(req.method)) {
          res.setHeader("Allow", "GET, HEAD");
          return send({ ok: false }, 405);
        }
        try {
          await query("SELECT 1");
          return send({ ok: true });
        } catch {
          return send({ ok: false }, 503);
        }
      }
      if (route === "/mcp") return await documentMcp(req, res, send);
      if (isMcpOAuth(route)) return await mcpOAuth(query, transaction, req, res, url, send);
      if (route.startsWith("/auth/google/"))
        return await activate(req, res, url, send);
      if (!route.startsWith("/api/")) {
        const file = ["/cadastro", "/cadastro/"].includes(route)
          ? "cadastro.html"
          : route === "/"
            ? "index.html"
            : route.slice(1);
        check(
          /^[\w.-]+\.(js|css|html|svg|png|woff2)$/.test(file),
          "Arquivo inválido",
        );
        const threeModule =
          file === "three.module.js" || file === "three.core.js";
        const body = await readFile(
          threeModule
            ? new URL("./node_modules/three/build/" + file, import.meta.url)
            : "public/" + file,
        );
        res.setHeader(
          "Content-Type",
          {
            png: "image/png",
            svg: "image/svg+xml",
            js: "text/javascript",
            css: "text/css",
            html: "text/html; charset=utf-8",
            woff2: "font/woff2",
          }[file.split(".").pop()],
        );
        return res.end(body);
      }
      const upload = route === "/api/inbox/submit";
      const asset = route.match(/^\/api\/inbox\/asset\/([a-f0-9-]{36})$/i)?.[1];
      let b;
      if (!upload && !asset) {
        check(
          req.method === "POST" &&
            req.headers["content-type"] === "application/json",
          "Pedido inválido",
        );
        let raw = "";
        req.setEncoding("utf8");
        for await (const chunk of req) {
          raw += chunk;
          check(raw.length < 1000000, "Texto muito longo");
        }
        b = JSON.parse(raw);
      }
      if (route.startsWith("/api/onboarding/"))
        return await activate(req, res, url, send, b);
      const sid =
        req.headers.cookie?.match(/(?:^|; )sc=([a-f0-9]+)/)?.[1] || "";
      if (["/api/login", "/api/register"].includes(route)) {
        const email = b.email.trim().toLowerCase();
        check(
          /^\S+@\S+\.\S+$/.test(email) && b.password.length >= 8,
          "Informe e-mail válido e senha com 8 caracteres ou mais.",
        );
        let user = await query("SELECT * FROM accounts WHERE email=$1", email);
        if (route === "/api/register") {
          check(b.company.trim(), "Informe a empresa");
          const salt = token();
          user = await query(
            "INSERT INTO accounts(email,salt,secret,data) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
            email,
            salt,
            scryptSync(b.password, salt, 64).toString("hex"),
            JSON.stringify(initial(b.company.trim())),
          );
          check(user, "E-mail já cadastrado.");
        } else
          check(
            user?.secret &&
              timingSafeEqual(
                Buffer.from(user.secret, "hex"),
                scryptSync(b.password, user.salt, 64),
              ),
            "Credenciais inválidas.",
          );
        const session = token();
        await query(
          "INSERT INTO sessions(token,owner) VALUES($1,$2)",
          session,
          user.id,
        );
        res.setHeader(
          "Set-Cookie",
          "sc=" + session + "; Path=/; HttpOnly; SameSite=Strict" + secureCookie,
        );
        return send({ ok: true, pending: Boolean(user.data?.pending) });
      }
      if (route === "/api/logout") {
        await query("DELETE FROM sessions WHERE token=$1", sid);
        res.setHeader(
          "Set-Cookie",
          "sc=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax" + secureCookie,
        );
        return send({});
      }
      const user = await workspaceForSession(query, sid);
      if (!user) return send({ error: "Entre novamente." }, 401);
      await query("UPDATE sessions SET seen=now() WHERE token=$1", sid);
      const data = user.data;
      if (data.pending) return send({ error: "Conclua seu cadastro." }, 401);
      const platformOwner = isPlatformOwner(user);
      if (route.startsWith("/api/mcp/"))
        return await manageMcp(query, transaction, route.slice("/api/mcp/".length), user, b, send);
      if (route.startsWith("/api/platform/")) {
        if (!platformOwner)
          return send({ error: "Acesso reservado ao proprietário da plataforma." }, 403);
        if (route === "/api/platform/access") return send({ role: "platform_owner" });
        return await manageLicensing(query, route.slice("/api/platform/".length), b, send);
      }
      if (route === "/api/inbox/processing") {
        return send(await query(`SELECT COALESCE(jsonb_object_agg(j.item_id,
          jsonb_build_object('status',j.status,'outcome',j.outcome,'error',j.error_code,'ai',j.ai_result)), '{}') AS jobs
          FROM processing_jobs j JOIN tenants t ON t.id=j.tenant_id
          JOIN accounts a ON a.id=t.workspace_owner
          CROSS JOIN LATERAL jsonb_array_elements(a.data->'queue') item
          WHERE j.tenant_id=$1 AND j.item_id::text=item->>'id'`, user.tenant_id));
      }
      const previousCompanyCount = companyCount(data);
      const previousDocs = data.docs.length;
      const previousQueue = data.queue.length;
      const migrated = prepareLibrary(data);
      const queueMigrated = prepareQueue(data);
      const month = monthKey(new Date());
      const historyStarted = recordCollection(data, month);
      if (asset) {
        check(req.method === "GET", "Pedido inválido.");
        const item = [...data.docs, ...data.queue].find(
          (d) => d.asset === asset,
        );
        const blob =
          item &&
          (await query(
            "SELECT bytes FROM inbox_assets WHERE id=$1 AND owner=$2",
            asset,
            user.id,
          ));
        if (!blob) return send({ error: "Arquivo indisponível." }, 404);
        const download = new URL(req.url, "http://localhost").searchParams.has(
          "download",
        );
        res.writeHead(200, {
          "Content-Type": formats[item.extension],
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "private, no-store",
          "Content-Disposition":
            (download ? "attachment" : "inline") +
            "; filename*=UTF-8''" +
            encodeURIComponent(item.name.split("/").at(-1)).replaceAll(
              "'",
              "%27",
            ),
        });
        return res.end(blob.bytes);
      }
      if (upload) {
        check(
          req.method === "POST" &&
            req.headers["content-type"]?.startsWith("multipart/form-data;"),
          "Envio inválido.",
        );
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          check(size <= 64_000_000, "O envio excede o limite total de 64 MB.");
          chunks.push(chunk);
        }
        const files = await new Response(Buffer.concat(chunks), {
          headers: { "Content-Type": req.headers["content-type"] },
        }).formData();
        b = JSON.parse(files.get("metadata"));
        check(/^[a-f0-9-]{36}$/i.test(b.requestId || ""), "Envio inválido.");
        if (
          await query(
            "SELECT id FROM inbox_requests WHERE owner=$1 AND id=$2",
            user.id,
            b.requestId,
          )
        )
          return send({ ...data, platformOwner, rev: user.rev });
        if (b.rev !== user.rev)
          return send({ error: "Dados alterados. Tente novamente." }, 409);
        const assets = await submitInbox(data, b, files);
        const saved = await query(
          `WITH updated AS (
          UPDATE accounts SET data=$1,rev=rev+1 WHERE id=$2 AND rev=$3 RETURNING id,rev
        ), stored AS (
          INSERT INTO inbox_assets SELECT a.id,updated.id,decode(a.bytes,'base64') FROM updated
          CROSS JOIN jsonb_to_recordset($4::jsonb) AS a(id uuid,bytes text)
        ), receipt AS (
          INSERT INTO inbox_requests SELECT id,$5::uuid FROM updated
        ), jobs AS (
          INSERT INTO processing_jobs (tenant_id,item_id)
          SELECT $6::bigint,items.item_id::uuid FROM updated
          CROSS JOIN jsonb_array_elements_text($7::jsonb) AS items(item_id)
        ) SELECT rev FROM updated`,
          JSON.stringify(data),
          user.id,
          b.rev,
          JSON.stringify(assets),
          b.requestId,
          user.tenant_id,
          JSON.stringify(data.queue.slice(previousQueue).map(item => item.id)),
        );
        if (!saved)
          return send({ error: "Dados alterados. Tente novamente." }, 409);
        return send({ ...data, platformOwner, rev: saved.rev });
      }
      if (route === "/api/state") {
        if (migrated || queueMigrated || historyStarted) {
          const saved = await query(
            "UPDATE accounts SET data=$1,rev=rev+1 WHERE id=$2 AND rev=$3 RETURNING rev",
            JSON.stringify(data),
            user.id,
            user.rev,
          );
          if (!saved)
            return send({ error: "Atualize e tente novamente." }, 409);
          user.rev = saved.rev;
        }
        return send({ ...data, platformOwner, rev: user.rev });
      }
      if (route === "/api/library/query") return send(queryLibrary(data, b));
      if (b.rev !== user.rev)
        return send({ error: "Dados alterados. Tente novamente." }, 409);
      const line = (v) => String(v || "").trim();
      let enrichmentPublication;
      const approving = route === "/api/inbox/approve" || route === "/api/approve";
      const target = route === "/api/inbox/approve" || route === "/api/inbox/discard"
        ? data.queue.find(item => item.id === b.id)
        : route === "/api/approve" || route === "/api/discard" ? data.queue[Number(b.index)] : null;
      const extracted = approving && target && await query(
        "SELECT status,extracted_text,ai_result FROM processing_jobs WHERE tenant_id=$1 AND item_id=$2",
        user.tenant_id, target.id,
      );
      if (extracted && ["queued", "retry", "running"].includes(extracted.status))
        return send({ error: "Aguarde o processamento terminar para aprovar o documento." }, 422);
      prepareLibrary(data);
      let removed = null;
      switch (route) {
        case "/api/inbox/classify":
        case "/api/inbox/approve":
        case "/api/inbox/return":
        case "/api/inbox/discard":
          removed = changeInbox(data, route.split("/").at(-1), b) || null;
          break;
        case "/api/theme":
        case "/api/folder":
        case "/api/read":
        case "/api/favorite":
        case "/api/submit-file":
          changeLibrary(data, route.slice(5), b);
          break;
        case "/api/brand":
          check(
            line(b.name) && !data.brands.includes(line(b.name)),
            "Nome inválido ou já usado.",
          );
          data.brands.push(line(b.name));
          break;
        case "/api/add":
          check(
            data.brands.includes(b.brand) && line(b.text) && line(b.name),
            "Preencha todos os campos.",
          );
          data.queue.push({
            name: line(b.name),
            brand: b.brand,
            text: line(b.text),
          });
          break;
        case "/api/approve":
        case "/api/discard": {
          const [item] = data.queue.splice(Number(b.index), 1);
          check(item, "Item ausente");
          if (route.endsWith("approve")) {
            check(
              !data.docs.some(
                (d) => d.brand === item.brand && d.name === item.name,
              ),
              "Esse nome já existe na marca.",
            );
            data.docs.push({
              ...item,
              modified: new Date().toISOString(),
              approvedAt: new Date().toISOString(),
            });
          }
          break;
        }
        case "/api/edit": {
          const doc = b.id
            ? data.docs.find((d) => d.id === b.id)
            : data.docs[b.index];
          editDocument(doc, b.text);
          break;
        }
        case "/api/company-name": {
          const company = line(b.company);
          check(
            data.activated &&
              data.brands.includes("Profissional") &&
              company.length <= 120 &&
              !/[\\/\x00-\x1f]/.test(company),
            "Informe um nome válido, sem barras.",
          );
          const root = data.folders.find(
            (folder) => folder.brand === "Profissional" && !folder.parentId,
          );
          check(root, "Pasta profissional indisponível.");
          const oldName =
            data.company && data.company !== "Profissional" ? data.company : "";
          const nextName = company !== "Profissional" ? company : "";
          if (oldName !== nextName) {
            const previous =
              oldName &&
              data.folders.find(
                (folder) =>
                  folder.parentId === root.id && folder.name === oldName,
              );
            const parent = previous || root;
            const prefix = parent.path + "/";
            const childFolders = data.folders.filter(
              (folder) => folder.parentId === parent.id,
            );
            if (nextName)
              check(
                !childFolders.some(
                  (folder) =>
                    folder.name.toLowerCase() === nextName.toLowerCase(),
                ),
                "Já existe uma pasta com esse nome.",
              );
            if (!nextName && previous)
              check(
                !data.folders.some(
                  (folder) =>
                    folder.parentId === root.id && folder.id !== previous.id,
                ),
                "Mova as outras pastas da raiz profissional antes de retirar o nome.",
              );
            const target = nextName ? root.path + "/" + nextName : root.path;
            const move = (value) =>
              typeof value === "string" && value.startsWith(prefix)
                ? target + "/" + value.slice(prefix.length)
                : value;
            for (const folder of data.folders)
              if (folder.brand === root.brand) folder.path = move(folder.path);
            for (const item of [...data.docs, ...data.queue]) {
              if (item.brand !== root.brand) continue;
              item.name = move(item.name);
              if (item.links) item.links = item.links.map(move);
            }
            if (nextName && previous)
              Object.assign(previous, { name: nextName, path: target });
            if (nextName && !previous) {
              const id = token().slice(0, 32);
              data.folders.push({
                id,
                brand: root.brand,
                name: nextName,
                path: target,
                parentId: root.id,
              });
              for (const child of childFolders) child.parentId = id;
            }
            if (!nextName && previous) {
              for (const child of childFolders) child.parentId = root.id;
              for (const item of data.queue)
                if (item.destination === previous.id)
                  item.destination = root.id;
              data.folders = data.folders.filter(
                (folder) => folder.id !== previous.id,
              );
            }
          }
          data.company = company;
          break;
        }
        case "/api/enrichment":
          enrichmentPublication = saveEnrichment(data, b);
          break;
        case "/api/remove-examples":
          data.docs = data.docs.filter((doc) => !doc.synthetic);
          break;
        case "/api/dismiss-welcome":
          data.welcome = false;
          break;
        case "/api/inbox/catalog":
          changeInboxCatalog(data, b);
          break;
        case "/api/settings":
          check(
            +b.minutes >= 1 &&
              +b.minutes <= 1440 &&
              Number.isInteger(+b.minutes) &&
              +b.threshold >= 50 &&
              +b.threshold <= 99,
            "Limite inválido",
          );
          data.minutes = +b.minutes;
          data.threshold = +b.threshold;
          break;
        default:
          return send({}, 404);
      }
      const nextCompanyCount = companyCount(data);
      if (nextCompanyCount > previousCompanyCount) {
        const license = await query(
          "SELECT l.active,p.companies FROM licenses l JOIN plans p ON p.id=l.plan_id WHERE l.tenant_id=$1",
          user.tenant_id,
        );
        if (license && (!license.active || nextCompanyCount > license.companies))
          return send({ error: license.active ? "Limite de empresas do plano atingido." : "A licença está suspensa." }, 403);
      }
      prepareLibrary(data);
      prepareQueue(data);
      recordCollection(data, month);
      if (approving && extracted) {
        const doc = data.docs.find(doc => doc.id === target.id);
        if (extracted.extracted_text && target.extension === "pdf")
          doc.extractedText = extracted.extracted_text;
        const sameSummarySource = doc.asset || doc.text?.replaceAll("\0", "").slice(0, summaryInputLimit) ===
          extracted.extracted_text?.slice(0, summaryInputLimit);
        if (sameSummarySource && extracted.ai_result?.summary?.status === "completed")
          doc.aiSummary = extracted.ai_result.summary.text;
      }
      const newJobs = route === "/api/add" || route === "/api/submit-file"
        ? data.queue.slice(previousQueue).map(item => item.id) : [];
      const saved = await query(
        `WITH updated AS (UPDATE accounts SET data=$1,rev=rev+1 WHERE id=$2 AND rev=$3 RETURNING id,rev),
         deleted AS (DELETE FROM inbox_assets USING updated WHERE inbox_assets.id=$4 AND owner=updated.id),
         copies AS (INSERT INTO drive_copies(owner,document)
           SELECT updated.id,document FROM updated JOIN drive_connections c ON c.owner=updated.id
           CROSS JOIN jsonb_array_elements_text($5::jsonb) AS copy(document) ON CONFLICT DO NOTHING),
         jobs AS (INSERT INTO processing_jobs(tenant_id,item_id)
           SELECT $6::bigint,items.item_id::uuid FROM updated
           CROSS JOIN jsonb_array_elements_text($7::jsonb) AS items(item_id)),
         discarded AS (DELETE FROM processing_jobs j USING updated WHERE j.tenant_id=$6 AND j.item_id=$8)
         SELECT rev FROM updated`,
        JSON.stringify(data),
        user.id,
        b.rev,
        removed,
        JSON.stringify(
          route.endsWith("/approve")
            ? data.docs
                .slice(previousDocs)
                .filter((doc) => !doc.synthetic)
                .map((doc) => doc.id)
            : enrichmentPublication ? [enrichmentPublication] : [],
        ),
        user.tenant_id,
        JSON.stringify(newJobs),
        route.endsWith("/discard") ? target?.id ?? null : null,
      );
      if (!saved)
        return send({ error: "Dados alterados. Tente novamente." }, 409);
      send({ ...data, platformOwner, rev: saved.rev });
    } catch (e) {
      send({ error: e.code ? "Operação indisponível" : e.message }, 400);
    }
  })
  .listen(process.env.PORT || 4173, process.env.HOST || (process.env.REPL_ID ? "0.0.0.0" : "127.0.0.1"), () =>
    console.log("Segundo Cérebro pronto"),
  );
