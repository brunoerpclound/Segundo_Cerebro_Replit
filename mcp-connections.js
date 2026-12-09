import { createHash, randomBytes } from "node:crypto";
import { enrichmentCompanies } from "./public/enrichment-data.js";

export const secret = () => randomBytes(32).toString("base64url");
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const mcpBase = new URL(process.env.SC_PUBLIC_URL || "http://127.0.0.1:" + (process.env.PORT || 4173));
export const resource = new URL("/mcp", mcpBase).href;
export const resourceMetadata = new URL("/.well-known/oauth-protected-resource/mcp", mcpBase).href;
export const positiveId = (v) => typeof v === "string" && /^[1-9]\d{0,17}$/.test(v);

export async function prepareMcp(query) {
  await query(`CREATE TABLE IF NOT EXISTS mcp_connections (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    tenant_id bigint NOT NULL REFERENCES tenants(id),
    name text NOT NULL,
    brands jsonb NOT NULL,
    can_write boolean NOT NULL,
    secret_hash text UNIQUE,
    redirect_uri text,
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz,
    last_used_at timestamptz
  )`);
  await query("CREATE INDEX IF NOT EXISTS mcp_active ON mcp_connections(tenant_id,id) WHERE revoked_at IS NULL");
  await query(`CREATE TABLE IF NOT EXISTS mcp_grants (
    token_hash text PRIMARY KEY,
    connection_id bigint NOT NULL REFERENCES mcp_connections(id),
    kind text NOT NULL,
    expires timestamptz NOT NULL,
    challenge text,
    state text,
    session_hash text
  )`);
  await query("CREATE INDEX IF NOT EXISTS mcp_grants_connection ON mcp_grants(connection_id)");
  await query(`CREATE TABLE IF NOT EXISTS mcp_audit (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    connection_id bigint NOT NULL REFERENCES mcp_connections(id),
    operation text NOT NULL,
    brand text,
    document_id text,
    created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await query("CREATE INDEX IF NOT EXISTS mcp_audit_connection ON mcp_audit(connection_id,id DESC)");
}

export function currentConnection(query, id, tenant, includeWorkspace = true) {
  return query(`SELECT c.id,c.name,c.brands,c.can_write,c.redirect_uri,a.id AS owner,
      CASE WHEN $3::boolean THEN a.data END AS data FROM mcp_connections c
    JOIN licenses l USING (tenant_id) JOIN plans p ON p.id=l.plan_id
    JOIN tenants t ON t.id=c.tenant_id JOIN accounts a ON a.id=t.workspace_owner
    WHERE c.id=$1 AND c.tenant_id=$2 AND c.revoked_at IS NULL AND l.active
      AND (SELECT count(*) FROM mcp_connections x WHERE x.tenant_id=c.tenant_id
        AND x.revoked_at IS NULL AND x.id<=c.id)<=p.mcp`, id, tenant, includeWorkspace);
}

export async function authenticateMcp(query, header) {
  const match = /^Bearer (scm_[A-Za-z0-9_-]{43})$/i.exec(header || "");
  if (!match) return;
  const tokenHash = hash(match[1]);
  return query(`SELECT id::text,tenant_id::text FROM mcp_connections WHERE secret_hash=$1
    UNION ALL SELECT c.id::text,c.tenant_id::text FROM mcp_grants g
    JOIN mcp_connections c ON c.id=g.connection_id
    WHERE g.token_hash=$1 AND g.kind='access' AND g.expires>now()`, tokenHash);
}

function validRedirect(value) {
  if (typeof value !== "string" || value.length > 2000) return false;
  try {
    const url = new URL(value);
    if (url.username || url.password || url.hash || value.includes("#")) return false;
    return url.protocol === "https:" ||
      url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  } catch {
    return false;
  }
}

export async function manageMcp(query, transaction, action, user, body, send) {
  if (user.account_id !== user.id)
    return send({ error: "Somente o responsável pelo espaço pode gerir conexões." }, 403);
  const tenant = user.tenant_id;
  const companies = enrichmentCompanies(user.data);
  if (action === "overview") {
    const overview = await query(`WITH ranked AS (
        SELECT c.*, count(*) FILTER (WHERE revoked_at IS NULL) OVER (ORDER BY c.id) AS rank
        FROM mcp_connections c WHERE c.tenant_id=$1
      )
      SELECT COALESCE((SELECT CASE WHEN l.active THEN p.mcp ELSE 0 END
        FROM licenses l JOIN plans p ON p.id=l.plan_id WHERE l.tenant_id=$1),0) AS "limit",
      (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id::text,'name',name,'brands',brands,
        'canWrite',can_write,'redirectUri',redirect_uri,'revokedAt',revoked_at,
        'lastUsedAt',last_used_at,'rank',rank) ORDER BY id DESC),'[]') FROM ranked) AS connections,
      (SELECT COALESCE(jsonb_agg(to_jsonb(recent) ORDER BY recent.id::bigint DESC),'[]') FROM (
        SELECT a.id::text, a.created_at, c.name, a.operation, a.brand, a.document_id
        FROM mcp_connections c JOIN mcp_audit a ON a.connection_id=c.id
        WHERE c.tenant_id=$1 ORDER BY a.id DESC LIMIT 20
      ) recent) AS audit`, tenant);
    return send({ ...overview, companies, resource });
  }
  if (action === "create") {
    const name = typeof body.name === "string" && body.name.trim();
    const { brands, canWrite, mode, redirectUri } = body;
    if (!name || name.length > 80 || !Array.isArray(brands) || !brands.length ||
        brands.length > companies.length || !brands.every(brand => companies.some(c => c.brand === brand)) ||
        typeof canWrite !== "boolean" || !["token", "oauth"].includes(mode) ||
        mode === "oauth" && !validRedirect(redirectUri))
      return send({ error: "Informe nome, empresas, permissão e um endereço de retorno válido para OAuth." }, 400);
    const token = mode === "token" ? "scm_" + secret() : null;
    const connection = await transaction(async tx => {
      await tx("SELECT id FROM tenants WHERE id=$1 FOR UPDATE", tenant);
      const plan = await tx(`SELECT p.mcp FROM licenses l JOIN plans p ON p.id=l.plan_id
        WHERE l.tenant_id=$1 AND l.active FOR SHARE OF l,p`, tenant);
      const { count } = await tx("SELECT count(*) FROM mcp_connections WHERE tenant_id=$1 AND revoked_at IS NULL", tenant);
      if (!plan || Number(count) >= plan.mcp) return null;
      return tx(`INSERT INTO mcp_connections(tenant_id,name,brands,can_write,secret_hash,redirect_uri)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING id::text`, tenant, name, JSON.stringify([...new Set(brands)]),
      canWrite, token ? hash(token) : null, mode === "oauth" ? redirectUri : null);
    });
    return connection ? send({ ...connection, token }, 201)
      : send({ error: "A licença está inativa ou o limite de conexões MCP foi atingido." }, 409);
  }
  if (action === "revoke" && positiveId(body.id)) {
    const revoked = await transaction(async tx => {
      await tx("SELECT id FROM tenants WHERE id=$1 FOR UPDATE", tenant);
      const row = await tx(`UPDATE mcp_connections SET revoked_at=COALESCE(revoked_at,now()),secret_hash=NULL
        WHERE tenant_id=$1 AND id=$2 RETURNING id`, tenant, body.id);
      if (row) await tx("DELETE FROM mcp_grants WHERE connection_id=$1", body.id);
      return row;
    });
    return revoked ? send({ ok: true }) : send({ error: "Conexão indisponível." }, 404);
  }
  return send({ error: "Ação indisponível." }, 404);
}
