import crypto from 'crypto';
import net from 'net';
import { Request, Response, NextFunction } from 'express';
import { getDb } from './storage.js';
import { getSettings } from './config.js';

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

function getSigningSecret(): string {
  return process.env.UICP_SIGNING_SECRET?.trim() || process.env.API_KEY?.trim() || EPHEMERAL_SIGNING_SECRET;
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

// ---------- SSRF Guard for External URLs ----------

function isPrivateOrLoopbackIp(ip: string): boolean {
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

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!options?.allowLocalhost) {
    if (
      host === 'localhost' ||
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

// ---------- API Keys & RBAC Management ----------

function hashApiKey(rawKey: string): string {
  const salt = 'iuin-key-v1';
  return crypto.scryptSync(rawKey, salt, 32).toString('hex');
}

export interface ApiKeyRecord {
  key_id: string;
  role: RbacRole;
  label: string;
  active: boolean;
  created_at: string;
}

export function issueApiKey(role: RbacRole, label: string): {
  key_id: string;
  raw_key: string;
  role: RbacRole;
  label: string;
  created_at: string;
} {
  const db = getDb();
  const keyId = secureId('key');
  const rawKey = `iuin_${role}_${crypto.randomBytes(24).toString('hex')}`;
  const keyHash = hashApiKey(rawKey);
  const createdAt = new Date().toISOString();

  db.prepare(
    'INSERT INTO api_keys (key_id, key_hash, role, label, active, created_at) VALUES (?, ?, ?, ?, 1, ?)'
  ).run(keyId, keyHash, role, sanitizeUntrustedText(label, 80), createdAt);

  return { key_id: keyId, raw_key: rawKey, role, label, created_at: createdAt };
}

export function listApiKeys(): ApiKeyRecord[] {
  const db = getDb();
  const rows = db
    .prepare('SELECT key_id, role, label, active, created_at FROM api_keys ORDER BY created_at DESC')
    .all() as Array<{ key_id: string; role: RbacRole; label: string; active: number; created_at: string }>;
  return rows.map((r) => ({
    key_id: r.key_id,
    role: r.role,
    label: r.label,
    active: r.active === 1,
    created_at: r.created_at,
  }));
}

export function revokeApiKey(keyId: string): boolean {
  const db = getDb();
  const res = db.prepare('UPDATE api_keys SET active = 0 WHERE key_id = ?').run(keyId);
  return res.changes > 0;
}

export function verifyApiKeyCredential(rawKey: string): { valid: boolean; role?: RbacRole; key_id?: string } {
  const settings = getSettings();
  if (settings.api_key && rawKey === settings.api_key) {
    return { valid: true, role: 'admin', key_id: 'env-master-key' };
  }

  const db = getDb();
  const hashed = hashApiKey(rawKey);
  const row = db
    .prepare('SELECT key_id, role, active FROM api_keys WHERE key_hash = ?')
    .get(hashed) as { key_id: string; role: RbacRole; active: number } | undefined;

  if (!row || row.active !== 1) {
    return { valid: false };
  }
  return { valid: true, role: row.role, key_id: row.key_id };
}

export interface AuthContext {
  authenticated: boolean;
  role: RbacRole;
  actor_id: string;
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
    const rawToken = extractRawToken(req);

    if (settings.require_api_key && !settings.api_key && listApiKeys().filter((k) => k.active).length === 0) {
      return res.status(503).json({ detail: 'API authentication is required but no API key is configured' });
    }

    if (rawToken !== undefined) {
      const verified = verifyApiKeyCredential(rawToken);
      if (!verified.valid || !verified.role) {
        return res.status(401).json({ detail: 'Invalid or revoked API key' });
      }
      req.auth = {
        authenticated: true,
        role: verified.role,
        actor_id: verified.key_id || 'api-user',
      };
    } else if (settings.require_api_key) {
      return res.status(401).json({ detail: 'Authentication required (x-api-key or Bearer token)' });
    } else {
      // Local dev mode when REQUIRE_API_KEY is false
      req.auth = {
        authenticated: false,
        role: 'admin',
        actor_id: 'local-dev-session',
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
