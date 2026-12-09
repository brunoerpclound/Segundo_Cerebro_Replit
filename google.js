import { createHash, randomBytes } from "node:crypto";

const site = process.env.SC_PUBLIC_URL;
const client = process.env.GOOGLE_CLIENT_ID;
const secret = process.env.GOOGLE_CLIENT_SECRET;
export const googleEnabled = Boolean(site && client && secret);
const scope = "https://www.googleapis.com/auth/drive.file";
const callback = () => new URL("/auth/google/callback", site).href;

async function google(url, options) {
  const response = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(25000),
  });
  if (!response.ok)
    throw Object.assign(
      Error("O Google não concluiu a operação. Tente novamente."),
      { status: response.status },
    );
  return response.json();
}
export function authorization(state, drive, loginHint) {
  const verifier = randomBytes(48).toString("base64url");
  const params = new URLSearchParams({
    client_id: client,
    redirect_uri: callback(),
    response_type: "code",
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    scope: "openid email profile" + (drive ? " " + scope : ""),
    prompt: drive ? (loginHint ? "consent" : "consent select_account") : "select_account",
  });
  if (drive) params.set("access_type", "offline");
  if (loginHint) params.set("login_hint", loginHint);
  return {
    url: "https://accounts.google.com/o/oauth2/v2/auth?" + params,
    verifier,
  };
}
const token = (params) =>
  google("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: client,
      client_secret: secret,
      ...params,
    }),
  });
export async function exchange(code, verifier) {
  const credentials = await token({
    code,
    code_verifier: verifier,
    redirect_uri: callback(),
    grant_type: "authorization_code",
  });
  const account = await google(
    "https://openidconnect.googleapis.com/v1/userinfo",
    {
      headers: { Authorization: "Bearer " + credentials.access_token },
    },
  );
  if (!account.sub || account.email_verified !== true)
    throw Error("Verifique seu e-mail no Google.");
  return { credentials, account };
}
export function driveAccess(refresh_token) {
  return token({ refresh_token, grant_type: "refresh_token" });
}
export function driveApi(access, path, options) {
  return google("https://www.googleapis.com/" + path, {
    ...options,
    headers: { Authorization: "Bearer " + access, ...options?.headers },
  });
}
export function driveFolder(access, name, properties = {}) {
  return driveApi(access, "drive/v3/files", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      name,
      mimeType: "application/vnd.google-apps.folder",
      ...properties,
    }),
  });
}
export function hasDrive(credentials) {
  return (
    credentials.refresh_token && credentials.scope?.split(" ").includes(scope)
  );
}
