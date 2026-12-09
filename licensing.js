import { aiBillingMonth } from "./document-ai.js";

export async function prepareLicensing(query) {
  await query(`
    CREATE TABLE IF NOT EXISTS plans (
      id serial PRIMARY KEY,
      name text NOT NULL UNIQUE,
      companies int NOT NULL CHECK (companies >= 0),
      tokens bigint NOT NULL CHECK (tokens >= 0),
      mcp int NOT NULL CHECK (mcp >= 0)
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS licenses (
      tenant_id bigint PRIMARY KEY REFERENCES tenants(id),
      plan_id int NOT NULL REFERENCES plans(id),
      active boolean NOT NULL
    )
  `);
}

export async function manageLicensing(query, action, body, send) {
  if (action === "overview") {
    const result = await query(`WITH consumption AS (
      SELECT tenant_id, COALESCE(sum(input_tokens),0)::text AS confirmed,
        COALESCE(sum(reserved_tokens) FILTER (WHERE input_tokens IS NULL),0)::text AS reserved
      FROM ai_calls WHERE period=${aiBillingMonth} GROUP BY tenant_id
    ) SELECT
      (SELECT COALESCE(jsonb_agg(
        jsonb_build_object('id', id, 'name', name, 'companies', companies,
          'tokens', tokens::text, 'mcp', mcp) ORDER BY name), '[]') FROM plans) AS plans,
      (SELECT COALESCE(jsonb_agg(
        jsonb_build_object('id', t.id::text, 'email', a.email, 'company', a.data->>'company',
          'planId', l.plan_id, 'active', l.active,
          'tokensUsed', COALESCE(c.confirmed,'0'), 'tokensReserved', COALESCE(c.reserved,'0')
        ) ORDER BY a.email), '[]')
       FROM tenants t JOIN accounts a ON a.id=t.workspace_owner
       LEFT JOIN licenses l ON l.tenant_id=t.id
       LEFT JOIN consumption c ON c.tenant_id=t.id
       WHERE a.data->>'pending' IS DISTINCT FROM 'true') AS clients`);
    return send(result);
  }
  if (action === "plan") {
    const name = typeof body.name === "string" && body.name.trim();
    const integer = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
    const { id, companies, tokens, mcp } = body;
    if (!name || name.length > 80 || (id !== null && !integer(id, 2147483647)) ||
        !integer(companies, 2147483647) || !integer(tokens, Number.MAX_SAFE_INTEGER) ||
        !integer(mcp, 2147483647))
      return send({ error: "Informe um nome e limites inteiros válidos." }, 400);
    try {
      const plan = id === null
        ? await query("INSERT INTO plans(name,companies,tokens,mcp) VALUES($1,$2,$3,$4) RETURNING id", name, companies, tokens, mcp)
        : await query("UPDATE plans SET name=$1,companies=$2,tokens=$3,mcp=$4 WHERE id=$5 RETURNING id", name, companies, tokens, mcp, id);
      return plan ? send(plan) : send({ error: "Plano indisponível." }, 404);
    } catch (error) {
      if (error.code === "23505") return send({ error: "Já existe um plano com esse nome." }, 409);
      throw error;
    }
  }
  if (action === "license") {
    const { tenantId, planId, active } = body;
    if (typeof tenantId !== "string" || !/^[1-9]\d{0,17}$/.test(tenantId) ||
        !Number.isInteger(planId) || planId < 1 || planId > 2147483647 || typeof active !== "boolean")
      return send({ error: "Selecione um cliente, um plano e a situação da licença." }, 400);
    const license = await query(`INSERT INTO licenses (tenant_id,plan_id,active)
      SELECT t.id,p.id,$3 FROM tenants t
      JOIN accounts a ON a.id=t.workspace_owner JOIN plans p ON p.id=$2
      WHERE t.id=$1 AND a.data->>'pending' IS DISTINCT FROM 'true'
      ON CONFLICT (tenant_id) DO UPDATE SET plan_id=EXCLUDED.plan_id, active=EXCLUDED.active
      RETURNING tenant_id`, tenantId, planId, active);
    return license ? send({ ok: true }) : send({ error: "Cliente ou plano indisponível." }, 404);
  }
  return send({ error: "Ação indisponível." }, 404);
}

export function companyCount(data) {
  const companies = new Set(data.brands.filter((brand) =>
    !["Empresa de exemplo", "Pessoal", "Profissional"].includes(brand)));
  if (data.brands.includes("Profissional") && data.company && data.company !== "Profissional")
    companies.add(data.company);
  if (!data.activated && data.company && data.company !== "Empresa de exemplo")
    companies.add(data.company);
  return companies.size;
}
