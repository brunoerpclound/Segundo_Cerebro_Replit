export async function preparePlatform(query) {
  await query(`
    CREATE TABLE IF NOT EXISTS tenants (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      workspace_owner int UNIQUE NOT NULL REFERENCES accounts(id)
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS tenant_memberships (
      account_id int PRIMARY KEY REFERENCES accounts(id),
      tenant_id bigint NOT NULL REFERENCES tenants(id)
    )
  `);
  await query(`
    CREATE OR REPLACE FUNCTION provision_account_tenant() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      WITH workspace AS (
        INSERT INTO tenants (workspace_owner) VALUES (NEW.id) RETURNING id
      )
      INSERT INTO tenant_memberships (account_id, tenant_id)
        SELECT NEW.id, id FROM workspace;
      RETURN NEW;
    END
    $$
  `);
  await query(`
    DO $$
    BEGIN
      LOCK TABLE accounts IN SHARE ROW EXCLUSIVE MODE;
      IF NOT EXISTS (
        SELECT 1 FROM pg_trigger WHERE tgrelid = 'accounts'::regclass
          AND tgname = 'provision_account_tenant'
      ) THEN
        CREATE TRIGGER provision_account_tenant AFTER INSERT ON accounts
          FOR EACH ROW EXECUTE FUNCTION provision_account_tenant();
      END IF;
      INSERT INTO tenants (workspace_owner) SELECT id FROM accounts
        ON CONFLICT (workspace_owner) DO NOTHING;
      INSERT INTO tenant_memberships (account_id, tenant_id)
        SELECT workspace_owner, id FROM tenants ON CONFLICT (account_id) DO NOTHING;
    END
    $$
  `);
}

export function workspaceForSession(query, sessionToken) {
  return query(`
    SELECT workspace.id, workspace.data, workspace.rev, tenant.id AS tenant_id,
      member.id AS account_id, member.email
    FROM sessions s
    JOIN accounts member ON member.id = s.owner
    JOIN tenant_memberships membership ON membership.account_id = member.id
    JOIN tenants tenant ON tenant.id = membership.tenant_id
    JOIN accounts workspace ON workspace.id = tenant.workspace_owner
    WHERE s.token = $1 AND s.seen > now() -
      make_interval(mins => COALESCE((workspace.data->>'minutes')::int, 120))
  `, sessionToken);
}

const ownerId = process.env.SC_PLATFORM_OWNER_ACCOUNT_ID;
const ownerEmail = process.env.SC_PLATFORM_OWNER_EMAIL?.trim().toLowerCase();

export function isPlatformOwner(user) {
  return Boolean(
    ownerId && ownerEmail &&
    String(user.account_id) === ownerId &&
    user.email === ownerEmail &&
    !user.data.pending
  );
}
