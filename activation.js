import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  scryptSync,
} from "node:crypto";
import {
  authorization,
  driveAccess,
  driveApi,
  driveFolder,
  exchange,
  googleEnabled,
  hasDrive,
} from "./google.js";
import { createWorkspace } from "./onboarding.js";
import { formats } from "./inbox.js";

const token = () => randomBytes(32).toString("hex");
const secure = process.env.SC_PUBLIC_URL?.startsWith("https:")
  ? "; Secure"
  : "";
const cookie = (req, key) =>
  req.headers.cookie?.match(
    new RegExp("(?:^|; )" + key + "=([a-f0-9]+)"),
  )?.[1] || "";
const key =
  process.env.SC_TOKEN_KEY &&
  createHash("sha256").update(process.env.SC_TOKEN_KEY).digest();
function encrypt(value) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([
    iv,
    cipher.update(value),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString("base64");
}
function decrypt(value) {
  const bytes = Buffer.from(value, "base64");
  const cipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(0, 12));
  cipher.setAuthTag(bytes.subarray(-16));
  return Buffer.concat([
    cipher.update(bytes.subarray(12, -16)),
    cipher.final(),
  ]).toString();
}

export async function onboarding(query) {
  await query(
    "ALTER TABLE accounts ADD COLUMN IF NOT EXISTS google_sub text UNIQUE",
  );
  await query(
    "CREATE TABLE IF NOT EXISTS google_requests (state text PRIMARY KEY, verifier text, purpose text, owner int, expires timestamptz)",
  );
  await query(
    "CREATE TABLE IF NOT EXISTS drive_connections (owner int PRIMARY KEY REFERENCES accounts(id), email text, credential text, folder text)",
  );
  await query(
    "ALTER TABLE drive_connections ADD COLUMN IF NOT EXISTS google_sub text",
  );
  await query(
    "CREATE TABLE IF NOT EXISTS drive_copies (owner int REFERENCES accounts(id), document text, remote text, done boolean DEFAULT false, retry timestamptz DEFAULT now(), PRIMARY KEY(owner,document))",
  );
  const session = (req) =>
    query(
      "SELECT a.* FROM accounts a JOIN sessions s ON s.owner=a.id WHERE s.token=$1 AND s.seen > now() - make_interval(mins => COALESCE((a.data->>'minutes')::int,120))",
      cookie(req, "sc"),
    );
  async function signIn(res, id) {
    const sid = token();
    await query("INSERT INTO sessions(token,owner) VALUES($1,$2)", sid, id);
    res.setHeader(
      "Set-Cookie",
      "sc=" + sid + "; Path=/; HttpOnly; SameSite=Lax" + secure,
    );
  }
  const driveInfo = (id) =>
    query("SELECT email FROM drive_connections WHERE owner=$1", id);

  function activateGoogleWorkspace(user) {
    const draft = user.data.draft || {};
    const data = createWorkspace({
      name: user.data.name || user.email,
      profile: draft.profile || "professional",
      company: draft.company || "",
      examples: false,
    });
    data.termsAcceptedAt = user.data.termsAcceptedAt;
    return query(
      "UPDATE accounts SET data=$2,rev=rev+1 WHERE id=$1 AND data->>'pending'='true' AND google_sub IS NOT NULL RETURNING id",
      user.id,
      JSON.stringify(data),
    );
  }

  async function connectDrive(user, credentials, account) {
    const saved = await query(
      "SELECT email,folder,google_sub FROM drive_connections WHERE owner=$1",
      user.id,
    );
    const sameAccount = saved && (saved.google_sub
      ? saved.google_sub === account.sub
      : saved.email.toLowerCase() === account.email.toLowerCase());
    let folder;
    if (sameAccount && saved.folder) {
      try {
        const existing = await driveApi(
          credentials.access_token,
          "drive/v3/files/" + encodeURIComponent(saved.folder) + "?fields=id,trashed",
        );
        if (!existing.trashed) folder = existing.id;
      } catch (error) {
        if (error.status !== 404) throw error;
      }
    }
    folder ||= (await driveFolder(credentials.access_token, "Segundo Cérebro")).id;
    if (!folder) throw Error("Não foi possível preparar a pasta no Drive.");
    await query(
      `WITH connection AS (
        INSERT INTO drive_connections(owner,email,credential,folder,google_sub)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner) DO UPDATE
        SET email=$2,credential=$3,folder=$4,google_sub=$5 RETURNING owner
      ) UPDATE drive_copies j SET retry=now(), remote=CASE WHEN $6 THEN j.remote ELSE NULL END
        FROM connection c WHERE j.owner=c.owner AND NOT j.done`,
      user.id,
      account.email,
      encrypt(credentials.refresh_token),
      folder,
      account.sub,
      Boolean(sameAccount && saved.folder === folder),
    );
  }

  let copying = false;
  if (googleEnabled && key)
    setInterval(async () => {
      if (copying) return;
      copying = true;
      let job;
      try {
        job = await query(`WITH next AS (
        SELECT j.owner,j.document,c.credential,c.folder,a.data FROM drive_copies j
        JOIN drive_connections c USING(owner) JOIN accounts a ON a.id=j.owner
        WHERE NOT j.done AND j.retry<=now() ORDER BY j.retry LIMIT 1
      ) UPDATE drive_copies j SET retry=now()+interval '5 minutes' FROM next n
      WHERE j.owner=n.owner AND j.document=n.document AND NOT j.done AND j.retry<=now()
      RETURNING j.*,n.credential,n.folder,n.data`);
        if (!job) return;
        const doc = job.data.docs.find((item) => item.id === job.document);
        if (doc) {
          const { access_token: access } = await driveAccess(
            decrypt(job.credential),
          );
          if (!job.remote) {
            const { ids } = await driveApi(
              access,
              "drive/v3/files/generateIds?count=1",
            );
            await query(
              "UPDATE drive_copies SET remote=$3 WHERE owner=$1 AND document=$2",
              job.owner,
              job.document,
              ids[0],
            );
            job.remote = ids[0];
          }
          let parent = job.folder;
          for (const name of doc.name.split("/").slice(0, -1)) {
            const literal = name
              .replaceAll("\\", "\\\\")
              .replaceAll("'", "\\'");
            const params = new URLSearchParams({
              q:
                "'" +
                parent +
                "' in parents and trashed=false and mimeType='application/vnd.google-apps.folder' and name='" +
                literal +
                "'",
              fields: "files(id)",
            });
            const { files } = await driveApi(
              access,
              "drive/v3/files?" + params,
            );
            parent = (
              files[0] ||
              (await driveFolder(access, name, { parents: [parent] }))
            ).id;
          }
          const asset =
            doc.asset &&
            (await query(
              "SELECT bytes FROM inbox_assets WHERE id=$1 AND owner=$2",
              doc.asset,
              job.owner,
            ));
          if (doc.asset && !asset) throw Error("Anexo original indisponível.");
          const boundary = token();
          const metadata = {
            id: job.remote,
            name: doc.name.split("/").at(-1),
            parents: [parent],
          };
          const body = Buffer.concat([
            Buffer.from(
              "--" +
                boundary +
                "\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n" +
                JSON.stringify(metadata) +
                "\r\n--" +
                boundary +
                "\r\nContent-Type: " +
                (formats[doc.extension] || "text/plain") +
                "\r\n\r\n",
            ),
            asset ? Buffer.from(asset.bytes) : Buffer.from(doc.text || ""),
            Buffer.from("\r\n--" + boundary + "--\r\n"),
          ]);
          try {
            await driveApi(
              access,
              "upload/drive/v3/files?uploadType=multipart",
              {
                method: "POST",
                headers: {
                  "Content-Type": "multipart/related; boundary=" + boundary,
                },
                body,
              },
            );
          } catch (error) {
            if (error.status !== 409) throw error;
            await driveApi(access, "drive/v3/files/" + job.remote);
          }
        }
        await query(
          "UPDATE drive_copies SET done=true WHERE owner=$1 AND document=$2",
          job.owner,
          job.document,
        );
      } catch {
        console.warn(
          "Cópia para o Google Drive pendente. Uma nova tentativa foi agendada.",
        );
      } finally {
        copying = false;
      }
    }, 3000).unref();

  return async function handle(req, res, url, send, body) {
    const route = url.pathname;
    const oauth = route.startsWith("/auth/google/");
    if (!oauth && !route.startsWith("/api/onboarding/")) return false;
    const user = await session(req);
    function redirect(target) {
      res.writeHead(303, { Location: target, "Cache-Control": "no-store" });
      res.end();
    }
    if (oauth) {
      if (req.method !== "GET") return send({ error: "Método inválido." }, 405);
      const settings = route.endsWith("/settings");
      const login = route.endsWith("/login");
      const link = route.endsWith("/link");
      const quick = route === "/auth/google/start";
      const drive = settings || quick || route.endsWith("/drive");
      if (route === "/auth/google/callback") {
        const state = url.searchParams.get("state");
        if (!state || state !== cookie(req, "sc_google"))
          return redirect("/cadastro/?erro=google");
        const request = await query(
          "DELETE FROM google_requests WHERE state=$1 AND expires>now() RETURNING *",
          state,
        );
        const destination = ["settings", "link"].includes(request?.purpose)
          ? "/?aba=configuracoes"
          : "/cadastro/";
        try {
          if (!request || !url.searchParams.has("code")) throw Error();
          const { credentials, account } = await exchange(
            url.searchParams.get("code"),
            request.verifier,
          );
          if (["drive", "settings", "start"].includes(request.purpose)) {
            if (!user || user.id !== request.owner || !hasDrive(credentials))
              throw Error();
            if (request.purpose === "start") {
              if (!user.data.termsAcceptedAt || user.google_sub !== account.sub)
                return redirect("/cadastro/?erro=conta-drive");
              if (!user.data.pending) return redirect("/?aba=caixa");
            }
            await connectDrive(user, credentials, account);
            if (request.purpose === "start") {
              await activateGoogleWorkspace(user);
              return redirect("/?aba=caixa");
            }
            return redirect(destination);
          }
          if (
            request.purpose === "link" &&
            (!user ||
              user.id !== request.owner ||
              user.email !== account.email.toLowerCase())
          )
            return redirect("/?aba=configuracoes&erro=google");
          let linked = await query(
            "SELECT id,data FROM accounts WHERE google_sub=$1",
            account.sub,
          );
          if (!linked) {
            const existing = await query(
              "SELECT id,google_sub FROM accounts WHERE email=$1",
              account.email.toLowerCase(),
            );
            if (existing) {
              if (existing.google_sub || user?.id !== existing.id)
                return redirect("/?vincular=google");
              linked = await query(
                "UPDATE accounts SET google_sub=$1 WHERE id=$2 AND google_sub IS NULL RETURNING id,data",
                account.sub,
                existing.id,
              );
            } else {
              linked = await query(
                "INSERT INTO accounts(email,google_sub,data) VALUES($1,$2,$3) RETURNING id,data",
                account.email.toLowerCase(),
                account.sub,
                JSON.stringify({
                  pending: true,
                  name: account.name || "",
                  minutes: 120,
                  draft: {},
                }),
              );
            }
          }
          await signIn(res, linked.id);
          return redirect(
            linked.data.pending
              ? "/cadastro/"
              : request.purpose === "link"
                ? "/?aba=configuracoes"
                : "/",
          );
        } catch {
          return redirect(
            destination +
              (destination.includes("?") ? "&" : "?") +
              "erro=google",
          );
        }
      }
      if (!googleEnabled || (link && !user) || (drive && (!key || !user)) ||
          (quick && (!user?.google_sub || !user.data.pending || !user.data.termsAcceptedAt)))
        return redirect(
          (settings ? "/?aba=configuracoes&" : "/cadastro/?") + "erro=google",
        );
      const state = token();
      const request = authorization(state, drive, quick ? user.google_sub : undefined);
      await query("DELETE FROM google_requests WHERE expires<=now()");
      await query(
        "INSERT INTO google_requests VALUES($1,$2,$3,$4,now()+interval '10 minutes')",
        state,
        request.verifier,
        settings
          ? "settings"
          : quick
            ? "start"
            : drive
            ? "drive"
            : link
              ? "link"
              : login
                ? "login"
                : "account",
        user?.id ?? null,
      );
      res.setHeader(
        "Set-Cookie",
        ["sc_google=" +
          state +
          "; Path=/auth/google/; Max-Age=600; HttpOnly; SameSite=Lax" +
          secure,
          ...(user && (drive || link)
            ? ["sc=" + cookie(req, "sc") + "; Path=/; HttpOnly; SameSite=Lax" + secure]
            : [])],
      );
      return redirect(request.url);
    }
    const action = route.split("/").at(-1);
    const clean = (value) => (typeof value === "string" ? value.trim() : "");
    if (action === "status") {
      const drive = user && (await driveInfo(user.id));
      return send({
        google: googleEnabled,
        driveAvailable: googleEnabled && Boolean(key),
        drive: drive?.email,
        complete: Boolean(user && !user.data.pending),
        draft: user?.data.pending
          ? {
              ...user.data.draft,
              name: user.data.name,
              email: user.email,
              accepted: Boolean(user.data.termsAcceptedAt),
              googleAccount: Boolean(user.google_sub),
            }
          : null,
      });
    }
    if (action === "account") {
      const name = clean(body.name);
      if (!name || name.length > 120 || body.terms !== true)
        return send({ error: "Informe seu nome e aceite os termos." }, 400);
      if (user?.data.pending) {
        await query(
          "UPDATE accounts SET data=data || $2::jsonb WHERE id=$1 AND data->>'pending'='true'",
          user.id,
          JSON.stringify({ name, termsAcceptedAt: new Date().toISOString() }),
        );
      } else {
        const email = clean(body.email).toLowerCase();
        if (
          user ||
          !/^\S+@\S+\.\S+$/.test(email) ||
          email.length > 254 ||
          typeof body.password !== "string" ||
          body.password.length < 8 ||
          body.password.length > 128
        )
          return send(
            { error: "Informe e-mail válido e senha de 8 a 128 caracteres." },
            400,
          );
        const salt = token();
        const account = await query(
          "INSERT INTO accounts(email,salt,secret,data) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING id",
          email,
          salt,
          scryptSync(body.password, salt, 64).toString("hex"),
          JSON.stringify({
            pending: true,
            name,
            termsAcceptedAt: new Date().toISOString(),
            minutes: 120,
            draft: {},
          }),
        );
        if (!account)
          return send(
            { error: "E-mail já cadastrado. Entre para continuar." },
            409,
          );
        await signIn(res, account.id);
      }
      return send({ ok: true });
    }
    if (!user) return send({ error: "Entre para continuar." }, 401);
    if (action === "disconnect") {
      await query("DELETE FROM drive_connections WHERE owner=$1", user.id);
      await query(
        "DELETE FROM drive_copies WHERE owner=$1 AND NOT done",
        user.id,
      );
      return send({ ok: true });
    }
    if (!user.data.pending) return send({ ok: true });
    if (action === "start") {
      if (!user.google_sub || (body.terms !== true && !user.data.termsAcceptedAt))
        return send({ error: "Entre com o Google e aceite os termos para continuar." }, 400);
      user.data.termsAcceptedAt ||= new Date().toISOString();
      if (body.connect === true && googleEnabled && key) {
        await query(
          "UPDATE accounts SET data=data || $2::jsonb WHERE id=$1 AND data->>'pending'='true'",
          user.id,
          JSON.stringify({ termsAcceptedAt: user.data.termsAcceptedAt }),
        );
        return send({ authorize: true });
      }
      await activateGoogleWorkspace(user);
      return send({ ok: true });
    }
    if (!user.data.termsAcceptedAt)
      return send({ error: "Conclua a etapa Conta." }, 400);
    if (action === "draft" && body.driveDone === true) {
      await query(
        "UPDATE accounts SET data=jsonb_set(data,'{draft}',(data->'draft') || '{\"driveDone\":true}'::jsonb) WHERE id=$1 AND data->>'pending'='true'",
        user.id,
      );
      return send({ ok: true });
    }
    if (action !== "draft" && action !== "activate")
      return send({ error: "Ação indisponível." }, 404);
    const { profile, examples } = body;
    const company = profile === "personal" ? "" : clean(body.company);
    if (
      !["personal", "professional", "both"].includes(profile) ||
      company.length > 120 ||
      /[\\/\x00-\x1f]/.test(company)
    )
      return send(
        { error: "Escolha um perfil e informe um nome de empresa sem barras." },
        400,
      );
    if (action === "draft") {
      await query(
        "UPDATE accounts SET data=jsonb_set(data,'{draft}',(data->'draft') || $2::jsonb) WHERE id=$1 AND data->>'pending'='true'",
        user.id,
        JSON.stringify({ profile, company }),
      );
    } else {
      if (typeof examples !== "boolean")
        return send({ error: "Escolha como iniciar." }, 400);
      const data = createWorkspace({
        name: user.data.name,
        profile,
        company,
        examples,
      });
      data.termsAcceptedAt = user.data.termsAcceptedAt;
      await query(
        "UPDATE accounts SET data=$2,rev=rev+1 WHERE id=$1 AND data->>'pending'='true'",
        user.id,
        JSON.stringify(data),
      );
    }
    return send({ ok: true });
  };
}
