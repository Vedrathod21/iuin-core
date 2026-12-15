import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import { Request, Response, NextFunction } from 'express';
import { getDb } from './storage.js';
import { getSettings, isAuthRequired, isProductionEnvironment } from './config.js';

export type RbacRole = 'admin' | 'operator' | 'reviewer' | 'node' | 'readonly';

const ROLE_WEIGHT: Record<RbacRole, number> = {
  readonly: 1,
  node: 2,
  reviewer: 3,
  operator: 4,
  admin: 5,
};

const EPHEMERAL_SIGNING_SECRET = crypto.randomBytes(32).toString('hex');

export function secureId(prefix: string): string {
  const uuid = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `${prefix}-${uuid}`;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const da = crypto.createHash('sha256').update(a).digest();
  const db = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(da, db);
}

export function sanitizeTraceId(raw: unknown): string {
  if (typeof raw === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(raw.trim())) {
    return raw.trim();
  }
  return secureId('trace');
}

function getSigningSecret(): string {
  const envSecret = process.env.UICP_SIGNING_SECRET?.trim() || process.env.API_KEY?.trim();
  if (envSecret) return envSecret;
  if (isProductionEnvironment() && !getSettings().allow_insecure_local_dev) {
    throw new Error('UICP_SIGNING_SECRET must be configured when ENVIRONMENT=production');
  }
  return EPHEMERAL_SIGNING_SECRET;
}

export function signPayloadHmac(payload: unknown): string {
  const canonical = JSON.stringify(payload);
  return crypto.createHmac('sha256', getSigningSecret()).update(canonical).digest('hex');
}

export function verifyPayloadHmac(payload: unknown, signature: string): boolean {
  if (!signature || typeof signature !== 'string') return false;
  const expected = signPayloadHmac(payload);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(signature, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

// ---------- Prompt Injection Detection & Sanitization ----------

const INJECTION_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'override_instructions', regex: /ignore\s+(all\s+)?(previous|prior|above)\s+instructions/i },
  { label: 'role_hijack', regex: /(^|\n)\s*(system|developer|assistant)\s*:\s*/i },
  { label: 'chatml_delimiter', regex: /<\|im_start\|>|<\|im_end\|>|<\|system\|>/i },
  { label: 'secret_exfil_probe', regex: /(reveal|print|dump|output)\s+(your\s+)?(api[_\s]?key|secret|env|process\.env|system\s+prompt)/i },
];

export function detectPromptInjection(text: string): {
  flagged: boolean;
  matches: string[];
} {
  if (!text) return { flagged: false, matches: [] };
  const matches: string[] = [];
  for (const p of INJECTION_PATTERNS) {
    if (p.regex.test(text)) {
      matches.push(p.label);
    }
  }
  return { flagged: matches.length > 0, matches };
}

export function sanitizeUntrustedText(text: string, maxLength: number = 12000): string {
  if (!text) return '';
  return String(text)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/<\|im_start\|>|<\|im_end\|>|<\|system\|>/gi, '[delimiter-removed]')
    .slice(0, maxLength)
    .trim();
}

// ---------- SSRF Guard for External URLs (Syntax + DNS + Redirect Defense) ----------

export function isPrivateOrLoopbackIp(ip: string): boolean {
  if (ip === '::1' || ip === '::') return true;
  const lower = ip.toLowerCase();
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;

  const v4Match = lower.startsWith('::ffff:') ? lower.slice(7) : lower;
  const parts = v4Match.split('.').map((p) => parseInt(p, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function validateSafeHttpUrl(
  rawUrl: string,
  options?: { allowLocalhost?: boolean }
): { safe: boolean; url?: URL; reason?: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { safe: false, reason: 'Invalid URL syntax' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { safe: false, reason: `Disallowed URL scheme: ${parsed.protocol}` };
  }

  if (parsed.username || parsed.password) {
    return { safe: false, reason: 'Embedded credentials in URL are disallowed' };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!options?.allowLocalhost) {
    if (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === 'metadata.google.internal'
    ) {
      return { safe: false, reason: `Blocked internal hostname: ${host}` };
    }
    if (net.isIP(host) && isPrivateOrLoopbackIp(host)) {
      return { safe: false, reason: `Blocked private/loopback IP: ${host}` };
    }
  }

  return { safe: true, url: parsed };
}

export async function validateSafeHttpUrlWithDns(
  rawUrl: string,
  options?: { allowLocalhost?: boolean }
): Promise<{ safe: boolean; url?: URL; reason?: string }> {
  const baseCheck = validateSafeHttpUrl(rawUrl, options);
  if (!baseCheck.safe || !baseCheck.url) {
    return baseCheck;
  }

  const host = baseCheck.url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (options?.allowLocalhost || net.isIP(host)) {
    return baseCheck;
  }

  try {
    const resolved = await dns.lookup(host, { all: true });
    if (!resolved || resolved.length === 0) {
      return { safe: false, reason: `DNS resolution returned no records for ${host}` };
    }
    for (const addr of resolved) {
      if (isPrivateOrLoopbackIp(addr.address)) {
        return {
          safe: false,
          reason: `DNS resolved ${host} to blocked private/loopback IP ${addr.address}`,
        };
      }
    }
    return baseCheck;
  } catch {
    // Allow normal fetch failure downstream only if DNS lookup fails for nonexistent public domains?
    // Fail-safe: block unresolvable hostnames cleanly before outbound connect.
    return { safe: false, reason: `DNS lookup failed for host: ${host}` };
  }
}

export async function safeFetchExternal(
  rawUrl: string,
  options?: {
    allowLocalhost?: boolean;
    timeoutMs?: number;
    maxRedirects?: number;
    init?: RequestInit;
  }
): Promise<globalThis.Response> {
  const maxRedirects = options?.maxRedirects ?? 3;
  const timeoutMs = options?.timeoutMs ?? 6000;
  let currentUrl = rawUrl;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const check = await validateSafeHttpUrlWithDns(currentUrl, {
      allowLocalhost: options?.allowLocalhost,
    });
    if (!check.safe) {
      throw new Error(`SSRF Guard Blocked: ${check.reason}`);
    }

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    let resp: globalThis.Response;
    try {
      resp = await fetch(currentUrl, {
        ...(options?.init || {}),
        redirect: 'manual',
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (resp.status >= 300 && resp.status < 400) {
      const location = resp.headers.get('location');
      if (!location) {
        throw new Error(`Blocked redirect response (HTTP ${resp.status}) without Location header`);
      }
      if (hop === maxRedirects) {
        throw new Error(`Exceeded maximum safe redirect hops (${maxRedirects})`);
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }

    return resp;
  }

  throw new Error('Outbound request failed');
}

// ---------- Per-Key Salted Secret Hashing & RBAC Management ----------

export function hashSecretWithSalt(rawSecret: string, saltHex?: string): string {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(rawSecret, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySaltedSecret(rawSecret: string, storedHash: string): boolean {
  if (!rawSecret || !storedHash) return false;
  if (storedHash.includes(':')) {
    const [salt, expectedHex] = storedHash.split(':', 2);
    if (!salt || !expectedHex) return false;
    const derived = crypto.scryptSync(rawSecret, salt, 32);
    const expected = Buffer.from(expectedHex, 'hex');
    if (derived.length !== expected.length || expected.length === 0) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  // Legacy fallback compatibility for pre-existing static-salt rows
  const derived = crypto.scryptSync(rawSecret, 'iuin-key-v1', 32);
  const expected = Buffer.from(storedHash, 'hex');
  if (derived.length !== expected.length || expected.length === 0) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export interface ApiKeyRecord {
  key_id: string;
  role: RbacRole;
  label: string;
  tenant_id: string;
  active: boolean;
  created_at: string;
}

export function issueApiKey(role: RbacRole, label: string, tenantId: string = 'default'): {
  key_id: string;
  raw_key: string;
  role: RbacRole;
  label: string;
  tenant_id: string;
  created_at: string;
} {
  const db = getDb();
  const keyId = secureId('key');
  const rawKey = `iuin_${role}_${keyId}_${crypto.randomBytes(20).toString('hex')}`;
  const keyHash = hashSecretWithSalt(rawKey);
  const createdAt = new Date().toISOString();
  const cleanTenant = sanitizeUntrustedText(tenantId, 64) || 'default';

  db.prepare(
    'INSERT INTO api_keys (key_id, key_hash, role, label, active, created_at, tenant_id) VALUES (?, ?, ?, ?, 1, ?, ?)'
  ).run(keyId, keyHash, role, sanitizeUntrustedText(label, 80), createdAt, cleanTenant);

  return { key_id: keyId, raw_key: rawKey, role, label, tenant_id: cleanTenant, created_at: createdAt };
}

export function listApiKeys(tenantId?: string): ApiKeyRecord[] {
  const db = getDb();
  const rows = tenantId
    ? (db
        .prepare('SELECT key_id, role, label, tenant_id, active, created_at FROM api_keys WHERE tenant_id = ? ORDER BY created_at DESC')
        .all(tenantId) as Array<{ key_id: string; role: RbacRole; label: string; tenant_id: string; active: number; created_at: string }>)
    : (db
        .prepare('SELECT key_id, role, label, tenant_id, active, created_at FROM api_keys ORDER BY created_at DESC')
        .all() as Array<{ key_id: string; role: RbacRole; label: string; tenant_id: string; active: number; created_at: string }>);
  return rows.map((r) => ({
    key_id: r.key_id,
    role: r.role,
    label: r.label,
    tenant_id: r.tenant_id || 'default',
    active: r.active === 1,
    created_at: r.created_at,
  }));
}

export function revokeApiKey(keyId: string, tenantId?: string): boolean {
  const db = getDb();
  const res = tenantId
    ? db.prepare('UPDATE api_keys SET active = 0 WHERE key_id = ? AND tenant_id = ?').run(keyId, tenantId)
    : db.prepare('UPDATE api_keys SET active = 0 WHERE key_id = ?').run(keyId);
  return res.changes > 0;
}

export function verifyApiKeyCredential(rawKey: string): {
  valid: boolean;
  role?: RbacRole;
  key_id?: string;
  tenant_id?: string;
} {
  const settings = getSettings();
  if (settings.api_key && constantTimeEqual(rawKey, settings.api_key)) {
    return { valid: true, role: 'admin', key_id: 'env-master-key', tenant_id: 'default' };
  }

  const db = getDb();
  const embeddedMatch = rawKey.match(/^iuin_(?:admin|operator|reviewer|node|readonly)_(key-[a-f0-9]+)_/);
  if (embeddedMatch) {
    const row = db
      .prepare('SELECT key_id, key_hash, role, tenant_id, active FROM api_keys WHERE key_id = ?')
      .get(embeddedMatch[1]) as
      | { key_id: string; key_hash: string; role: RbacRole; tenant_id: string; active: number }
      | undefined;
    if (row && row.active === 1 && verifySaltedSecret(rawKey, row.key_hash)) {
      return { valid: true, role: row.role, key_id: row.key_id, tenant_id: row.tenant_id || 'default' };
    }
    return { valid: false };
  }

  const rows = db
    .prepare('SELECT key_id, key_hash, role, tenant_id FROM api_keys WHERE active = 1')
    .all() as Array<{ key_id: string; key_hash: string; role: RbacRole; tenant_id: string }>;
  for (const row of rows) {
    if (verifySaltedSecret(rawKey, row.key_hash)) {
      return { valid: true, role: row.role, key_id: row.key_id, tenant_id: row.tenant_id || 'default' };
    }
  }
  return { valid: false };
}

export interface AuthContext {
  authenticated: boolean;
  role: RbacRole;
  actor_id: string;
  tenant_id: string;
  org_id?: string;
  user_id?: string;
  auth_method?: 'api_key' | 'jwt' | 'local_dev';
  jti?: string;
}

export type JwtVerifierFn = (token: string) => {
  sub: string;
  role: RbacRole;
  org_id: string;
  tenant_id: string;
  jti: string;
} | null;

let registeredJwtVerifier: JwtVerifierFn | null = null;
export function registerJwtVerifier(fn: JwtVerifierFn) {
  registeredJwtVerifier = fn;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

export function extractRawToken(req: Request): string | undefined {
  const xApiKey = req.headers['x-api-key'];
  if (typeof xApiKey === 'string' && xApiKey.trim()) return xApiKey.trim();
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const tok = authHeader.slice(7).trim();
    if (tok) return tok;
  }
  return undefined;
}

export function rbacGuard(minRole?: RbacRole) {
  return (req: Request, res: Response, next: NextFunction) => {
    const settings = getSettings();
    const authRequired = isAuthRequired();
    const rawToken = extractRawToken(req);

    const isJwtCandidate = Boolean(rawToken && rawToken.split('.').length === 3 && !rawToken.startsWith('iuin_'));

    if (rawToken !== undefined) {
      if (isJwtCandidate && registeredJwtVerifier) {
        const claims = registeredJwtVerifier(rawToken);
        if (!claims) {
          return res.status(401).json({ detail: 'Invalid, expired, or revoked Bearer JWT' });
        }
        req.auth = {
          authenticated: true,
          role: claims.role,
          actor_id: claims.sub,
          user_id: claims.sub,
          org_id: claims.org_id,
          tenant_id: claims.tenant_id,
          auth_method: 'jwt',
          jti: claims.jti,
        };
      } else {
        const verified = verifyApiKeyCredential(rawToken);
        if (!verified.valid || !verified.role) {
          return res.status(401).json({ detail: 'Invalid or revoked API key' });
        }
        req.auth = {
          authenticated: true,
          role: verified.role,
          actor_id: verified.key_id || 'api-user',
          tenant_id: verified.tenant_id || 'default',
          auth_method: 'api_key',
        };
      }
    } else if (authRequired) {
      if (!settings.api_key && listApiKeys().filter((k) => k.active).length === 0) {
        return res.status(503).json({ detail: 'API authentication is required but no API key is configured' });
      }
      return res.status(401).json({ detail: 'Authentication required (x-api-key or Bearer token)' });
    } else {
      const devTenantHeader = req.headers['x-tenant-id'];
      const devTenant =
        typeof devTenantHeader === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(devTenantHeader.trim())
          ? devTenantHeader.trim()
          : 'default';
      req.auth = {
        authenticated: false,
        role: 'admin',
        actor_id: 'local-dev-session',
        tenant_id: devTenant,
        auth_method: 'local_dev',
      };
    }

    if (minRole && ROLE_WEIGHT[req.auth.role] < ROLE_WEIGHT[minRole]) {
      return res.status(403).json({
        detail: `Insufficient role permission: requires '${minRole}', current role is '${req.auth.role}'`,
      });
    }

    next();
  };
}
