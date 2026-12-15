import crypto from 'crypto';
import { getDb } from './storage.js';
import { getPostgresAdapter, isPostgresActive } from './postgresStorage.js';
import { getSettings, isProductionEnvironment } from './config.js';
import {
  RbacRole,
  secureId,
  hashSecretWithSalt,
  verifySaltedSecret,
  sanitizeUntrustedText,
  safeFetchExternal,
  validateSafeHttpUrlWithDns,
} from './security.js';

export interface OrganizationRecord {
  org_id: string;
  slug: string;
  name: string;
  plan: string;
  created_at: string;
}

export interface UserRecord {
  user_id: string;
  email: string;
  display_name: string;
  role: RbacRole;
  org_id: string;
  tenant_id: string;
  oidc_subject?: string | null;
  oidc_provider?: string | null;
  status: 'active' | 'suspended';
  created_at: string;
}

export interface JwtClaims {
  sub: string;
  email: string;
  role: RbacRole;
  org_id: string;
  tenant_id: string;
  token_type: 'access' | 'refresh';
  jti: string;
  iat: number;
  exp: number;
}

export interface OidcProviderRecord {
  provider_id: string;
  name: string;
  issuer_url: string;
  client_id: string;
  authorization_endpoint?: string | null;
  token_endpoint?: string | null;
  jwks_uri?: string | null;
  public_jwks: Array<Record<string, any>>;
  default_role: RbacRole;
  org_id: string;
  enabled: boolean;
  created_at: string;
}

const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');

function getJwtSecret(): string {
  const secret =
    process.env.JWT_SECRET?.trim() ||
    process.env.UICP_SIGNING_SECRET?.trim() ||
    process.env.API_KEY?.trim();
  if (secret) return secret;
  if (isProductionEnvironment() && !getSettings().allow_insecure_local_dev) {
    throw new Error('JWT_SECRET must be configured when ENVIRONMENT=production');
  }
  return EPHEMERAL_JWT_SECRET;
}

function b64UrlEncode(input: Buffer | string): string {
  const buf = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function b64UrlDecode(str: string): Buffer {
  let pad = str.replace(/-/g, '+').replace(/_/g, '/');
  while (pad.length % 4 !== 0) pad += '=';
  return Buffer.from(pad, 'base64');
}

export function signJwt(claims: Omit<JwtClaims, 'jti' | 'iat' | 'exp'>, ttlSeconds: number): {
  token: string;
  jti: string;
  expires_at: string;
} {
  const now = Math.floor(Date.now() / 1000);
  const jti = secureId('jti');
  const fullClaims: JwtClaims = {
    ...claims,
    jti,
    iat: now,
    exp: now + ttlSeconds,
  };
  const header = b64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = b64UrlEncode(JSON.stringify(fullClaims));
  const signingInput = `${header}.${payload}`;
  const sig = crypto.createHmac('sha256', getJwtSecret()).update(signingInput).digest();
  return {
    token: `${signingInput}.${b64UrlEncode(sig)}`,
    jti,
    expires_at: new Date(fullClaims.exp * 1000).toISOString(),
  };
}

export function isTokenRevoked(jti: string): boolean {
  const row = getDb()
    .prepare('SELECT jti FROM revoked_tokens WHERE jti = ?')
    .get(jti) as { jti: string } | undefined;
  return Boolean(row);
}

export async function revokeToken(jti: string, expiresAtIso: string): Promise<void> {
  const now = new Date().toISOString();
  getDb()
    .prepare('INSERT OR REPLACE INTO revoked_tokens (jti, expires_at, revoked_at) VALUES (?, ?, ?)')
    .run(jti, expiresAtIso, now);

  if (isPostgresActive()) {
    const pool = getPostgresAdapter().getPool();
    await pool
      ?.query(
        'INSERT INTO revoked_tokens (jti, expires_at, revoked_at) VALUES ($1, $2::timestamptz, NOW()) ON CONFLICT (jti) DO NOTHING',
        [jti, expiresAtIso]
      )
      .catch(() => {});
  }
}

export function verifyJwt(token: string, expectedType?: 'access' | 'refresh'): JwtClaims | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, sigB64] = parts;
  try {
    const header = JSON.parse(b64UrlDecode(headerB64).toString('utf8'));
    if (header.alg !== 'HS256') return null;

    const expectedSig = crypto
      .createHmac('sha256', getJwtSecret())
      .update(`${headerB64}.${payloadB64}`)
      .digest();
    const actualSig = b64UrlDecode(sigB64);
    if (expectedSig.length !== actualSig.length || !crypto.timingSafeEqual(expectedSig, actualSig)) {
      return null;
    }

    const claims = JSON.parse(b64UrlDecode(payloadB64).toString('utf8')) as JwtClaims;
    const now = Math.floor(Date.now() / 1000);
    if (!claims.exp || claims.exp <= now) return null;
    if (expectedType && claims.token_type !== expectedType) return null;
    if (!claims.sub || !claims.tenant_id || !claims.role) return null;
    if (claims.jti && isTokenRevoked(claims.jti)) return null;

    return claims;
  } catch {
    return null;
  }
}

function slugifyOrg(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32);
  return base || 'org';
}

export async function createOrganization(name: string, slug?: string, plan: string = 'community'): Promise<OrganizationRecord> {
  const cleanName = sanitizeUntrustedText(name, 120);
  if (cleanName.length < 2) throw new Error('Organization name must be at least 2 characters');
  const orgId = secureId('org');
  const orgSlug = slug ? slugifyOrg(slug) : `${slugifyOrg(cleanName)}-${orgId.slice(-4)}`;
  const now = new Date().toISOString();
  const org: OrganizationRecord = {
    org_id: orgId,
    slug: orgSlug,
    name: cleanName,
    plan,
    created_at: now,
  };

  getDb()
    .prepare('INSERT INTO organizations (org_id, slug, name, plan, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(org.org_id, org.slug, org.name, org.plan, org.created_at);

  if (isPostgresActive()) {
    const pool = getPostgresAdapter().getPool();
    await pool
      ?.query(
        `INSERT INTO organizations (org_id, slug, name, plan, created_at)
         VALUES ($1, $2, $3, $4, $5::timestamptz)
         ON CONFLICT (org_id) DO NOTHING`,
        [org.org_id, org.slug, org.name, org.plan, org.created_at]
      )
      .catch(() => {});
  }
  return org;
}

export function getOrganization(orgId: string): OrganizationRecord | undefined {
  const row = getDb()
    .prepare('SELECT org_id, slug, name, plan, created_at FROM organizations WHERE org_id = ?')
    .get(orgId) as unknown as OrganizationRecord | undefined;
  return row;
}

export function getUserByEmail(email: string): (UserRecord & { password_hash?: string | null }) | undefined {
  const norm = email.trim().toLowerCase();
  return getDb()
    .prepare(
      'SELECT user_id, email, display_name, password_hash, role, org_id, tenant_id, oidc_subject, oidc_provider, status, created_at FROM users WHERE email = ?'
    )
    .get(norm) as unknown as (UserRecord & { password_hash?: string | null }) | undefined;
}

export function getUserById(userId: string): UserRecord | undefined {
  return getDb()
    .prepare(
      'SELECT user_id, email, display_name, role, org_id, tenant_id, oidc_subject, oidc_provider, status, created_at FROM users WHERE user_id = ?'
    )
    .get(userId) as unknown as UserRecord | undefined;
}

export function listOrgMembers(tenantId: string): UserRecord[] {
  return getDb()
    .prepare(
      'SELECT user_id, email, display_name, role, org_id, tenant_id, oidc_subject, oidc_provider, status, created_at FROM users WHERE tenant_id = ? ORDER BY created_at ASC'
    )
    .all(tenantId) as unknown as UserRecord[];
}

async function persistUser(user: UserRecord, passwordHash: string | null): Promise<void> {
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO users
        (user_id, email, display_name, password_hash, role, org_id, tenant_id, oidc_subject, oidc_provider, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      user.user_id,
      user.email,
      user.display_name,
      passwordHash,
      user.role,
      user.org_id,
      user.tenant_id,
      user.oidc_subject || null,
      user.oidc_provider || null,
      user.status,
      user.created_at
    );

  if (isPostgresActive()) {
    const pool = getPostgresAdapter().getPool();
    await pool
      ?.query(
        `INSERT INTO users
          (user_id, email, display_name, password_hash, role, org_id, tenant_id, oidc_subject, oidc_provider, status, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz)
         ON CONFLICT (email) DO UPDATE SET
          display_name = EXCLUDED.display_name,
          role = EXCLUDED.role,
          org_id = EXCLUDED.org_id,
          tenant_id = EXCLUDED.tenant_id,
          oidc_subject = EXCLUDED.oidc_subject,
          oidc_provider = EXCLUDED.oidc_provider`,
        [
          user.user_id,
          user.email,
          user.display_name,
          passwordHash,
          user.role,
          user.org_id,
          user.tenant_id,
          user.oidc_subject || null,
          user.oidc_provider || null,
          user.status,
          user.created_at,
        ]
      )
      .catch(() => {});
  }
}

export function issueSessionTokens(user: UserRecord) {
  const access = signJwt(
    {
      sub: user.user_id,
      email: user.email,
      role: user.role,
      org_id: user.org_id,
      tenant_id: user.tenant_id,
      token_type: 'access',
    },
    3600
  );
  const refresh = signJwt(
    {
      sub: user.user_id,
      email: user.email,
      role: user.role,
      org_id: user.org_id,
      tenant_id: user.tenant_id,
      token_type: 'refresh',
    },
    7 * 24 * 3600
  );
  return {
    access_token: access.token,
    refresh_token: refresh.token,
    token_type: 'Bearer',
    expires_in: 3600,
    expires_at: access.expires_at,
  };
}

export async function registerUserAndOrg(params: {
  email: string;
  password: string;
  display_name?: string;
  org_name?: string;
}) {
  const email = params.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Valid email address is required');
  }
  if (!params.password || params.password.length < 8) {
    throw new Error('Password must be at least 8 characters');
  }
  if (getUserByEmail(email)) {
    throw new Error('An account with this email already exists');
  }

  const displayName = sanitizeUntrustedText(params.display_name || email.split('@')[0], 80);
  const org = await createOrganization(params.org_name || `${displayName} Organization`);
  const user: UserRecord = {
    user_id: secureId('usr'),
    email,
    display_name: displayName,
    role: 'admin',
    org_id: org.org_id,
    tenant_id: org.org_id,
    status: 'active',
    created_at: new Date().toISOString(),
  };

  const passwordHash = hashSecretWithSalt(params.password);
  await persistUser(user, passwordHash);

  return {
    user,
    organization: org,
    ...issueSessionTokens(user),
  };
}

export async function addMemberToOrg(params: {
  org_id: string;
  email: string;
  password: string;
  display_name?: string;
  role: RbacRole;
}) {
  const email = params.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Valid email address is required');
  }
  if (!params.password || params.password.length < 8) {
    throw new Error('Password must be at least 8 characters');
  }
  if (getUserByEmail(email)) {
    throw new Error('An account with this email already exists');
  }
  const org = getOrganization(params.org_id);
  if (!org) throw new Error('Organization not found');

  const user: UserRecord = {
    user_id: secureId('usr'),
    email,
    display_name: sanitizeUntrustedText(params.display_name || email.split('@')[0], 80),
    role: params.role,
    org_id: org.org_id,
    tenant_id: org.org_id,
    status: 'active',
    created_at: new Date().toISOString(),
  };
  await persistUser(user, hashSecretWithSalt(params.password));
  return user;
}

const LOGIN_MAX_FAILURES = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const failedLoginAttempts = new Map<string, { count: number; firstAt: number; lockedUntil: number }>();

export function resetLoginRateLimitForTests(): void {
  failedLoginAttempts.clear();
}

export async function loginWithPassword(email: string, password: string) {
  const normEmail = email.trim().toLowerCase();
  const now = Date.now();
  const tracker = failedLoginAttempts.get(normEmail);
  if (tracker && tracker.lockedUntil > now) {
    throw new Error('Account temporarily locked due to too many failed login attempts');
  }
  if (tracker && now - tracker.firstAt > LOGIN_WINDOW_MS) {
    failedLoginAttempts.delete(normEmail);
  }

  const existing = getUserByEmail(normEmail);
  if (!existing || !existing.password_hash || !verifySaltedSecret(password, existing.password_hash)) {
    const prev = failedLoginAttempts.get(normEmail);
    const nextCount = prev && now - prev.firstAt <= LOGIN_WINDOW_MS ? prev.count + 1 : 1;
    const firstAt = prev && now - prev.firstAt <= LOGIN_WINDOW_MS ? prev.firstAt : now;
    const lockedUntil = nextCount >= LOGIN_MAX_FAILURES ? now + LOGIN_WINDOW_MS : 0;
    failedLoginAttempts.set(normEmail, { count: nextCount, firstAt, lockedUntil });
    if (lockedUntil > 0) {
      throw new Error('Account temporarily locked due to too many failed login attempts');
    }
    throw new Error('Invalid email or password');
  }
  if (existing.status !== 'active') {
    throw new Error('User account is suspended');
  }
  failedLoginAttempts.delete(normEmail);
  const { password_hash: _ph, ...user } = existing;
  const org = getOrganization(user.org_id);
  return {
    user,
    organization: org || null,
    ...issueSessionTokens(user),
  };
}

export async function updateMemberRole(tenantId: string, userId: string, newRole: RbacRole): Promise<UserRecord | null> {
  const member = getUserById(userId);
  if (!member || member.tenant_id !== tenantId) return null;
  getDb()
    .prepare('UPDATE users SET role = ? WHERE user_id = ? AND tenant_id = ?')
    .run(newRole, userId, tenantId);

  if (isPostgresActive()) {
    const pool = getPostgresAdapter().getPool();
    await pool
      ?.query('UPDATE users SET role = $1 WHERE user_id = $2 AND tenant_id = $3', [newRole, userId, tenantId])
      .catch(() => {});
  }
  return getUserById(userId) || null;
}

// ---------- OIDC Provider Management & Asymmetric ID Token Verification ----------

export async function registerOidcProvider(input: {
  name: string;
  issuer_url: string;
  client_id: string;
  authorization_endpoint?: string;
  token_endpoint?: string;
  jwks_uri?: string;
  public_jwks?: Array<Record<string, any>>;
  default_role?: RbacRole;
  org_id: string;
}): Promise<OidcProviderRecord> {
  const issCheck = await validateSafeHttpUrlWithDns(input.issuer_url, { allowLocalhost: false });
  if (!issCheck.safe) {
    throw new Error(`Unsafe OIDC issuer_url: ${issCheck.reason}`);
  }
  if (input.jwks_uri) {
    const jwksCheck = await validateSafeHttpUrlWithDns(input.jwks_uri, { allowLocalhost: false });
    if (!jwksCheck.safe) {
      throw new Error(`Unsafe OIDC jwks_uri: ${jwksCheck.reason}`);
    }
  }

  const provider: OidcProviderRecord = {
    provider_id: secureId('oidc'),
    name: sanitizeUntrustedText(input.name, 80),
    issuer_url: input.issuer_url.replace(/\/$/, ''),
    client_id: sanitizeUntrustedText(input.client_id, 160),
    authorization_endpoint: input.authorization_endpoint || `${input.issuer_url.replace(/\/$/, '')}/authorize`,
    token_endpoint: input.token_endpoint || `${input.issuer_url.replace(/\/$/, '')}/token`,
    jwks_uri: input.jwks_uri || null,
    public_jwks: input.public_jwks || [],
    default_role: input.default_role || 'operator',
    org_id: input.org_id,
    enabled: true,
    created_at: new Date().toISOString(),
  };

  getDb()
    .prepare(
      `INSERT OR REPLACE INTO oidc_providers
        (provider_id, name, issuer_url, client_id, authorization_endpoint, token_endpoint, jwks_uri, public_jwks_json, default_role, org_id, enabled, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    )
    .run(
      provider.provider_id,
      provider.name,
      provider.issuer_url,
      provider.client_id,
      provider.authorization_endpoint || null,
      provider.token_endpoint || null,
      provider.jwks_uri || null,
      JSON.stringify(provider.public_jwks),
      provider.default_role,
      provider.org_id,
      provider.created_at
    );

  return provider;
}

export function listOidcProviders(orgId?: string): OidcProviderRecord[] {
  const rows = orgId
    ? (getDb()
        .prepare('SELECT * FROM oidc_providers WHERE org_id = ? AND enabled = 1 ORDER BY created_at DESC')
        .all(orgId) as any[])
    : (getDb().prepare('SELECT * FROM oidc_providers WHERE enabled = 1 ORDER BY created_at DESC').all() as any[]);
  return rows.map((r) => ({
    provider_id: r.provider_id,
    name: r.name,
    issuer_url: r.issuer_url,
    client_id: r.client_id,
    authorization_endpoint: r.authorization_endpoint,
    token_endpoint: r.token_endpoint,
    jwks_uri: r.jwks_uri,
    public_jwks: JSON.parse(r.public_jwks_json || '[]'),
    default_role: r.default_role,
    org_id: r.org_id,
    enabled: r.enabled === 1,
    created_at: r.created_at,
  }));
}

export function getOidcProvider(providerId: string): OidcProviderRecord | undefined {
  const r = getDb().prepare('SELECT * FROM oidc_providers WHERE provider_id = ?').get(providerId) as any;
  if (!r) return undefined;
  return {
    provider_id: r.provider_id,
    name: r.name,
    issuer_url: r.issuer_url,
    client_id: r.client_id,
    authorization_endpoint: r.authorization_endpoint,
    token_endpoint: r.token_endpoint,
    jwks_uri: r.jwks_uri,
    public_jwks: JSON.parse(r.public_jwks_json || '[]'),
    default_role: r.default_role,
    org_id: r.org_id,
    enabled: r.enabled === 1,
    created_at: r.created_at,
  };
}

export function buildOidcAuthUrl(provider: OidcProviderRecord, redirectUri: string): {
  authorization_url: string;
  state: string;
  nonce: string;
  code_verifier: string;
  code_challenge: string;
} {
  const state = b64UrlEncode(crypto.randomBytes(24));
  const nonce = b64UrlEncode(crypto.randomBytes(16));
  const codeVerifier = b64UrlEncode(crypto.randomBytes(32));
  const codeChallenge = b64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());

  const url = new URL(provider.authorization_endpoint || `${provider.issuer_url}/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', provider.client_id);
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('nonce', nonce);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');

  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  getDb()
    .prepare(
      `INSERT OR REPLACE INTO oidc_auth_states
        (state, provider_id, nonce, code_verifier, redirect_uri, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(state, provider.provider_id, nonce, codeVerifier, redirectUri, expiresAtIso, nowIso);

  return {
    authorization_url: url.toString(),
    state,
    nonce,
    code_verifier: codeVerifier,
    code_challenge: codeChallenge,
  };
}

export async function verifyOidcIdTokenAndProvision(
  providerId: string,
  idToken: string,
  expectedNonce?: string,
  state?: string
) {
  const provider = getOidcProvider(providerId);
  if (!provider || !provider.enabled) {
    throw new Error('OIDC provider not found or disabled');
  }

  let resolvedExpectedNonce = expectedNonce;
  if (state) {
    const db = getDb();
    const stateRow = db
      .prepare('SELECT state, provider_id, nonce, expires_at FROM oidc_auth_states WHERE state = ? LIMIT 1')
      .get(state) as { state: string; provider_id: string; nonce: string; expires_at: string } | undefined;
    db.prepare('DELETE FROM oidc_auth_states WHERE state = ?').run(state);
    if (!stateRow || stateRow.provider_id !== providerId || Date.parse(stateRow.expires_at) <= Date.now()) {
      throw new Error('OIDC state is invalid, expired, or already used');
    }
    if (resolvedExpectedNonce && resolvedExpectedNonce !== stateRow.nonce) {
      throw new Error('OIDC state nonce mismatch');
    }
    resolvedExpectedNonce = stateRow.nonce;
  }

  const parts = idToken.split('.');
  if (parts.length !== 3) throw new Error('Malformed OIDC id_token');
  const [headerB64, payloadB64, sigB64] = parts;

  const header = JSON.parse(b64UrlDecode(headerB64).toString('utf8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(b64UrlDecode(payloadB64).toString('utf8')) as {
    iss?: string;
    sub?: string;
    aud?: string | string[];
    email?: string;
    name?: string;
    nonce?: string;
    exp?: number;
  };

  if (header.alg !== 'RS256' && header.alg !== 'ES256') {
    throw new Error(`Unsupported OIDC id_token signing algorithm: ${header.alg}`);
  }

  let jwks = provider.public_jwks;
  if ((!jwks || jwks.length === 0) && provider.jwks_uri) {
    const resp = await safeFetchExternal(provider.jwks_uri, { timeoutMs: 5000 });
    if (!resp.ok) throw new Error(`Failed to fetch OIDC JWKS (HTTP ${resp.status})`);
    const body = (await resp.json()) as { keys?: Array<Record<string, any>> };
    jwks = Array.isArray(body.keys) ? body.keys : [];
  }

  if (!jwks || jwks.length === 0) {
    throw new Error('No JWKS public keys available for OIDC provider');
  }

  const matchingJwk =
    (header.kid ? jwks.find((k) => k.kid === header.kid) : undefined) || jwks[0];
  const publicKey = crypto.createPublicKey({ key: matchingJwk as any, format: 'jwk' });
  const sigBuf = b64UrlDecode(sigB64);
  const verified = crypto.verify(
    'sha256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'utf8'),
    header.alg === 'ES256' ? { key: publicKey, dsaEncoding: 'ieee-p1363' } : publicKey,
    sigBuf
  );

  if (!verified) {
    throw new Error('OIDC id_token signature verification failed');
  }

  const now = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= now) {
    throw new Error('OIDC id_token is expired');
  }
  if ((payload.iss || '').replace(/\/$/, '') !== provider.issuer_url.replace(/\/$/, '')) {
    throw new Error('OIDC id_token issuer mismatch');
  }
  const audList = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audList.includes(provider.client_id)) {
    throw new Error('OIDC id_token audience mismatch');
  }
  if (resolvedExpectedNonce && payload.nonce !== resolvedExpectedNonce) {
    throw new Error('OIDC id_token nonce mismatch');
  }
  if (payload.nonce) {
    const db = getDb();
    const nonceKey = `${providerId}:${payload.nonce}`;
    const existingNonce = db
      .prepare('SELECT nonce_key FROM oidc_used_nonces WHERE nonce_key = ?')
      .get(nonceKey) as { nonce_key: string } | undefined;
    if (existingNonce) {
      throw new Error('OIDC id_token nonce has already been consumed');
    }
    db.prepare('INSERT INTO oidc_used_nonces (nonce_key, expires_at, used_at) VALUES (?, ?, ?)').run(
      nonceKey,
      new Date(payload.exp * 1000).toISOString(),
      new Date().toISOString()
    );
  }
  if (!payload.sub || !payload.email) {
    throw new Error('OIDC id_token missing required sub or email claim');
  }

  const email = payload.email.trim().toLowerCase();
  let existing = getUserByEmail(email);
  if (!existing) {
    const user: UserRecord = {
      user_id: secureId('usr'),
      email,
      display_name: sanitizeUntrustedText(payload.name || email.split('@')[0], 80),
      role: provider.default_role,
      org_id: provider.org_id,
      tenant_id: provider.org_id,
      oidc_subject: payload.sub,
      oidc_provider: provider.provider_id,
      status: 'active',
      created_at: new Date().toISOString(),
    };
    await persistUser(user, null);
    existing = user;
  }

  const { password_hash: _ph, ...user } = existing as any;
  const org = getOrganization(user.org_id);
  return {
    user: user as UserRecord,
    organization: org || null,
    provider_id: provider.provider_id,
    ...issueSessionTokens(user as UserRecord),
  };
}
