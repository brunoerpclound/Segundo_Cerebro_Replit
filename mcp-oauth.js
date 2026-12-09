import { createHash } from "node:crypto";
import { workspaceForSession } from "./platform.js";
import { currentConnection, hash, mcpBase, positiveId, resource, secret } from "./mcp-connections.js";

const issuer = mcpBase.origin;
const scope = "documents";
const authorizePath = "/mcp/oauth/authorize";
const tokenPath = "/mcp/oauth/token";
const verifier = /^[A-Za-z0-9._~-]{43,128}$/;
const challenge = /^[A-Za-z0-9_-]{43}$/;
const session = (req) => req.headers.cookie?.match(/(?:^|; )sc=([a-f0-9]+)/)?.[1] || "";
const escape = (value) => String(value).replace(/[&<>"']/g, char =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);

export function isMcpOAuth(path) {
  return path === authorizePath || path === tokenPath ||
    path === "/.well-known/oauth-protected-resource/mcp" || path === "/.well-known/oauth-authorization-server";
}

async function formData(req) {
  if (req.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") return;
  let text = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    text += chunk;
    if (Buffer.byteLength(text) > 8192) return;
  }
  const form = new URLSearchParams(text);
  if (new Set(form.keys()).size !== [...form.keys()].length) return;
  return form;
}

export async function mcpOAuth(query, transaction, req, res, url, send) {
  function redirect(uri) {
    res.writeHead(303, { Location: uri, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
    res.end();
  }
  function page(body, status = 200, redirectOrigin = "") {
    res.writeHead(status, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'self'; form-action 'self' " + redirectOrigin + "; frame-ancestors 'none'",
      "Referrer-Policy": "no-referrer",
    });
    res.end('<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Autorizar agente · Segundo Cérebro</title><link rel="stylesheet" href="/style.css"><main class="mcp-consent-page">' + body + "</main></html>");
  }
  const path = url.pathname;
  if (path.startsWith("/.well-known/")) {
    if (req.method !== "GET") return send({ error: "invalid_request" }, 405);
    if (path.endsWith("/mcp")) return send({
      resource, authorization_servers: [issuer], scopes_supported: [scope], bearer_methods_supported: ["header"],
    });
    return send({ issuer, authorization_endpoint: issuer + authorizePath, token_endpoint: issuer + tokenPath,
      response_types_supported: ["code"], grant_types_supported: ["authorization_code", "refresh_token"],
      token_endpoint_auth_methods_supported: ["none"], code_challenge_methods_supported: ["S256"],
      scopes_supported: [scope] });
  }
  if (req.headers.origin && req.headers.origin !== issuer)
    return send({ error: "invalid_request" }, 403);
  if (path === tokenPath) {
    if (req.method !== "POST") return send({ error: "invalid_request" }, 405);
    const form = await formData(req);
    if (!form) return send({ error: "invalid_request" }, 400);
    const client = form.get("client_id");
    if (!positiveId(client)) return send({ error: "invalid_client" }, 400);
    const requestedResource = form.get("resource");
    if (requestedResource && requestedResource !== resource) return send({ error: "invalid_target" }, 400);
    const type = form.get("grant_type");
    const code = type === "authorization_code";
    if (!code && type !== "refresh_token") return send({ error: "unsupported_grant_type" }, 400);
    const value = form.get(code ? "code" : "refresh_token");
    const proof = form.get("code_verifier");
    if (!challenge.test(value || "") || code && !verifier.test(proof || ""))
      return send({ error: "invalid_grant" }, 400);
    if (form.has("scope") && form.get("scope") !== scope) return send({ error: "invalid_scope" }, 400);
    const access = "scm_" + secret();
    const refresh = secret();
    const issued = await transaction(async tx => {
      const grant = await tx("SELECT tenant_id, redirect_uri FROM mcp_connections WHERE id=$1", client);
      if (!grant?.redirect_uri || code && form.get("redirect_uri") !== grant.redirect_uri) return;
      await tx("SELECT id FROM tenants WHERE id=$1 FOR UPDATE", grant.tenant_id);
      if (!await currentConnection(tx, client, grant.tenant_id, false)) return;
      const removed = await tx(`DELETE FROM mcp_grants WHERE token_hash=$1 AND connection_id=$2
        AND kind=$3 AND expires>now() AND challenge IS NOT DISTINCT FROM $4 RETURNING connection_id`,
      hash(value), client, code ? "code" : "refresh",
      code ? createHash("sha256").update(proof).digest("base64url") : null);
      if (!removed) return;
      await tx("DELETE FROM mcp_grants WHERE connection_id=$1 AND expires<=now()", client);
      await tx(`INSERT INTO mcp_grants(token_hash,connection_id,kind,expires) VALUES
        ($1,$3,'access',now()+interval '1 hour'), ($2,$3,'refresh',now()+interval '30 days')`,
      hash(access), hash(refresh), client);
      return true;
    });
    if (!issued) return send({ error: "invalid_grant" }, 400);
    res.setHeader("Pragma", "no-cache");
    return send({ access_token: access, refresh_token: refresh, token_type: "Bearer", expires_in: 3600, scope });
  }
  const sid = session(req);
  const user = await workspaceForSession(query, sid);
  if (!user || user.data.pending)
    return page('<h1>Entre no Segundo Cérebro</h1><p><a href="/" target="_blank" rel="noopener">Abra sua conta em outra aba</a> e depois recarregue esta página para autorizar a conexão.</p>', 401);
  if (user.id !== user.account_id) return page("<h1>Conexão indisponível</h1>", 403);
  if (req.method === "GET") {
    const params = url.searchParams;
    const client = params.get("client_id");
    const proof = params.get("code_challenge");
    const state = params.get("state") || "";
    const valid = new Set(params.keys()).size === [...params.keys()].length &&
      positiveId(client) && params.get("response_type") === "code" &&
      params.get("code_challenge_method") === "S256" && challenge.test(proof || "") &&
      state.length <= 1024 && (!params.has("resource") || params.get("resource") === resource) &&
      (!params.has("scope") || params.get("scope") === scope);
    const connection = valid && await currentConnection(query, client, user.tenant_id);
    if (!connection?.redirect_uri || params.get("redirect_uri") !== connection.redirect_uri)
      return page("<h1>Conexão indisponível</h1><p>Confira a autorização e o endereço de retorno cadastrados em Configurações.</p>", 400);
    const request = secret();
    await query(`INSERT INTO mcp_grants(token_hash,connection_id,kind,expires,challenge,state,session_hash)
      VALUES($1,$2,'consent',now()+interval '5 minutes',$3,$4,$5)`,
    hash(request), client, proof, state, hash(sid));
    return page('<form method="post"><h1>Autorizar ' + escape(connection.name) +
      '</h1><p>' + (connection.can_write ? "Consultar, criar e editar documentos" : "Consultar documentos") +
      ' nas empresas selecionadas.</p><ul>' +
      connection.brands.map(brand => "<li>" +
        escape(brand === "Profissional" ? connection.data.company || "Área profissional" : brand) + "</li>").join("") +
      '</ul><input type="hidden" name="request" value="' + request +
      '"><button name="decision" value="deny">Cancelar</button><button class="primary" name="decision" value="allow">Autorizar</button></form>',
    200, new URL(connection.redirect_uri).origin);
  }
  if (req.method !== "POST") return send({ error: "invalid_request" }, 405);
  const form = await formData(req);
  const request = form?.get("request");
  const decision = form?.get("decision");
  if (!challenge.test(request || "") || !["allow", "deny"].includes(decision))
    return page("<h1>Autorização inválida</h1>", 400);
  const value = secret();
  const grant = await transaction(async tx => {
    await tx("SELECT id FROM tenants WHERE id=$1 FOR UPDATE", user.tenant_id);
    const pending = await tx(`DELETE FROM mcp_grants g USING mcp_connections c
      WHERE g.connection_id=c.id AND c.tenant_id=$1 AND g.token_hash=$2 AND g.kind='consent'
      AND g.session_hash=$3 AND g.expires>now() RETURNING g.connection_id,g.challenge,g.state`,
    user.tenant_id, hash(request), hash(sid));
    if (!pending) return;
    const connection = await currentConnection(tx, pending.connection_id, user.tenant_id, false);
    if (!connection?.redirect_uri) return;
    if (decision === "allow") await tx(`INSERT INTO mcp_grants(token_hash,connection_id,kind,expires,challenge)
      VALUES($1,$2,'code',now()+interval '5 minutes',$3)`, hash(value), pending.connection_id, pending.challenge);
    return { uri: connection.redirect_uri, state: pending.state };
  });
  if (!grant) return page("<h1>Autorização expirada</h1><p>Volte ao agente e inicie a conexão novamente.</p>", 400);
  const target = new URL(grant.uri);
  if (grant.state) target.searchParams.set("state", grant.state);
  target.searchParams.set(decision === "allow" ? "code" : "error", decision === "allow" ? value : "access_denied");
  return redirect(target.href);
}
