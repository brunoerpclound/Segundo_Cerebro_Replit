import { randomUUID } from "node:crypto";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import { z } from "zod";
import { authenticateMcp, currentConnection, hash, mcpBase, resource, resourceMetadata } from "./mcp-connections.js";
import { changeLibrary, editDocument, prepareLibrary, queryLibrary } from "./library.js";
import { enrichmentCompanies } from "./public/enrichment-data.js";

const brand = z.string().min(1).max(160);
const identifier = z.string().min(1).max(128);
const content = z.string().trim().min(1).max(120_000);
const version = (document) => hash(JSON.stringify([document.name, document.text, document.modified]));
const documentInfo = (doc) => ({
  id: doc.id, company: doc.brand, name: doc.name, folderId: doc.folderId,
  modifiedAt: doc.modified, editable: !doc.asset, version: version(doc),
});
const response = (result) => ({
  content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result,
});

export function createDocumentMcp(query, transaction) {
  const handler = createMcpHandler(({ authInfo }) => {
    const server = new McpServer({ name: "segundo-cerebro", version: "1.0.0" });
    const identity = authInfo.extra;
    function tool(name, description, schema, write, run) {
      server.registerTool(name, {
        description,
        inputSchema: z.object(schema),
        annotations: { readOnlyHint: !write, destructiveHint: name === "update_document", openWorldHint: false },
      }, async (input) => {
        try {
          return response(await transaction(async tx => {
            await tx("SELECT id FROM tenants WHERE id=$1 FOR UPDATE", identity.tenant);
            const connection = await currentConnection(tx, identity.id, identity.tenant, !write);
            if (!connection || write && !connection.can_write)
              throw Error("Conexão sem acesso para esta operação.");
            if (write) {
              // Read again after locking the workspace, so UI saves and agent
              // writes cannot replace each other's account state.
              const workspace = await tx("SELECT data FROM accounts WHERE id=$1 FOR UPDATE", connection.owner);
              connection.data = workspace.data;
            }
            const data = connection.data;
            const companies = enrichmentCompanies(data).filter(company => connection.brands.includes(company.brand));
            if (input.company && !companies.some(company => company.brand === input.company))
              throw Error("Empresa indisponível.");
            if (input.company && !data.brands.includes(input.company)) data.brands.push(input.company);
            prepareLibrary(data);
            const result = run(data, input, companies);
            if (write) {
              await tx("UPDATE accounts SET data=$1,rev=rev+1 WHERE id=$2", JSON.stringify(data), connection.owner);
              if (name === "create_document")
                await tx(`INSERT INTO drive_copies(owner,document)
                  SELECT owner,$2 FROM drive_connections WHERE owner=$1 ON CONFLICT DO NOTHING`,
                connection.owner, result.document.id);
            }
            await tx("UPDATE mcp_connections SET last_used_at=now() WHERE id=$1", identity.id);
            await tx(`INSERT INTO mcp_audit(connection_id,operation,brand,document_id)
              VALUES($1,$2,$3,$4)`, identity.id, name, input.company ?? null, result.document?.id ?? null);
            return result;
          }));
        } catch (error) {
          const message = error.code ? "Não foi possível concluir a operação." : error.message;
          return { isError: true, content: [{ type: "text", text: message }] };
        }
      });
    }
    const visible = (data, company) => data.docs.filter(doc => doc.brand === company && !doc.synthetic);
    const find = (data, input) => {
      const doc = visible(data, input.company).find(doc => doc.id === input.id);
      if (!doc) throw Error("Documento indisponível.");
      return doc;
    };
    tool("list_companies", "Lista as empresas autorizadas para esta conexão.", {}, false,
      (_data, _input, companies) => ({ companies: companies.map(c => ({ id: c.brand, name: c.label })) }));
    tool("list_folders", "Lista as pastas de uma empresa autorizada, com paginação.",
      { company: brand, offset: z.number().int().min(0).default(0) }, false,
      (data, { company, offset }) => {
        const folders = data.folders.filter(f => f.brand === company);
        return { folders: folders.slice(offset, offset + 50).map(({ id, path, parentId }) => ({ id, path, parentId })),
          nextOffset: offset + 50 < folders.length ? offset + 50 : null };
      });
    tool("search_documents", "Pesquisa documentos reais já salvos de uma empresa autorizada.",
      { company: brand, query: z.string().max(200).default(""), page: z.number().int().min(1).default(1) },
      false, (data, { company, query, page }) => {
        const result = queryLibrary({ ...data, docs: visible(data, company) }, { brand: company, query, page });
        return { documents: result.files.map(documentInfo), page, pageSize: result.pageSize, total: result.total };
      });
    tool("get_document", "Lê texto de um documento salvo, inclusive texto extraído, em trechos de até 20 mil caracteres.",
      { company: brand, id: identifier, offset: z.number().int().min(0).default(0) }, false, (data, input) => {
        const doc = find(data, input);
        const text = doc.asset ? doc.extractedText || doc.text || "" : doc.text || "";
        const end = input.offset + 20_000;
        return { document: documentInfo(doc), text: text.slice(input.offset, end),
          nextOffset: end < text.length ? end : null };
      });
    if (authInfo.scopes.includes("write")) {
      tool("create_document", "Cria e salva um documento Markdown na empresa autorizada.",
        { company: brand, name: z.string().trim().min(1).max(157), text: content, folderId: identifier.optional() },
        true, (data, input) => {
          const name = /\.md$/i.test(input.name) ? input.name : input.name + ".md";
          changeLibrary(data, "submit-file", { name, brand: input.company, parentId: input.folderId, text: input.text });
          const doc = data.queue.pop();
          const now = new Date().toISOString();
          Object.assign(doc, { id: randomUUID(), extension: "md", modified: now, approvedAt: now });
          data.docs.push(doc);
          prepareLibrary(data);
          return { document: documentInfo(doc) };
        });
      tool("update_document", "Substitui o texto de um documento editável. Use a versão fornecida por get_document.",
        { company: brand, id: identifier, version: z.string().regex(/^[\da-f]{64}$/), text: content },
        true, (data, input) => {
          const doc = find(data, input);
          if (doc.asset) throw Error("O arquivo original não pode ser editado pelo MCP.");
          if (version(doc) !== input.version) throw Error("O documento mudou. Leia a versão atual antes de editar.");
          editDocument(doc, input.text);
          prepareLibrary(data);
          return { document: documentInfo(doc) };
        });
    }
    return server;
  }, { maxRequestBodySize: 800_000 });
  const node = toNodeHandler(handler, { maxRequestBodySize: 800_000 });
  return async (req, res, send) => {
    if (req.headers.origin && req.headers.origin !== mcpBase.origin)
      return send({ error: "Origem indisponível." }, 403);
    if (!process.env.SC_PUBLIC_URL && !["127.0.0.1", "localhost", "[::1]"].includes(req.headers.host?.replace(/:\d+$/, "")))
      return send({ error: "Configure a URL pública do MCP." }, 403);
    const identity = await authenticateMcp(query, req.headers.authorization);
    const connection = identity && await currentConnection(query, identity.id, identity.tenant_id, false);
    if (!connection) {
      res.setHeader("WWW-Authenticate", 'Bearer resource_metadata="' + resourceMetadata + '"');
      return send({ error: "Credencial MCP inválida ou conexão inativa." }, 401);
    }
    req.auth = { token: "", clientId: identity.id, scopes: connection.can_write ? ["read", "write"] : ["read"],
      resource: new URL(resource), extra: { id: identity.id, tenant: identity.tenant_id } };
    res.setHeader("Cache-Control", "no-store");
    return node(req, res);
  };
}
