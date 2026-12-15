import { Express, Request, Response } from 'express';
import { z } from 'zod';
import { getAuditLog } from '../registry.js';
import {
  rbacGuard,
  issueApiKey,
  listApiKeys,
  revokeApiKey,
  detectPromptInjection,
  RbacRole,
} from '../security.js';
import {
  registerUserAndOrg,
  loginWithPassword,
  verifyJwt,
  issueSessionTokens,
  revokeToken,
  getUserById,
  getOrganization,
  listOrgMembers,
  addMemberToOrg,
  updateMemberRole,
  registerOidcProvider,
  listOidcProviders,
  getOidcProvider,
  buildOidcAuthUrl,
  verifyOidcIdTokenAndProvision,
} from '../auth.js';
import { tenantIdOf } from './helpers.js';

export function registerAuthAndSecurityRoutes(app: Express): void {
  app.post('/auth/register', async (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().email().max(180),
      password: z.string().min(8).max(160),
      display_name: z.string().min(1).max(80).optional(),
      org_name: z.string().min(2).max(120).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    try {
      const result = await registerUserAndOrg(parsed.data);
      getAuditLog().record(
        result.user.user_id,
        'USER_REGISTERED',
        result.organization.org_id,
        `Registered user '${result.user.email}' and organization '${result.organization.name}'`,
        'public',
        result.user.tenant_id
      );
      res.status(201).json(result);
    } catch (err: any) {
      const msg = err?.message || 'Registration failed';
      res.status(msg.includes('already exists') ? 409 : 400).json({ detail: msg });
    }
  });

  app.post('/auth/login', async (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().email(),
      password: z.string().min(1),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: 'Valid email and password required' });
    }
    try {
      const session = await loginWithPassword(parsed.data.email, parsed.data.password);
      getAuditLog().record(
        session.user.user_id,
        'USER_LOGIN',
        session.user.user_id,
        `Password login succeeded`,
        'public',
        session.user.tenant_id
      );
      res.json(session);
    } catch (err: any) {
      const msg = err?.message || 'Authentication failed';
      res.status(msg.includes('temporarily locked') ? 429 : 401).json({ detail: msg });
    }
  });

  const handleRefreshToken = async (req: Request, res: Response) => {
    const refreshToken = String(req.body?.refresh_token || '').trim();
    const claims = verifyJwt(refreshToken, 'refresh');
    if (!claims) {
      return res.status(401).json({ detail: 'Invalid, expired, or revoked refresh token' });
    }
    const user = getUserById(claims.sub);
    if (!user || user.status !== 'active') {
      return res.status(401).json({ detail: 'User account not active' });
    }
    await revokeToken(claims.jti, new Date(claims.exp * 1000).toISOString());
    res.json({
      user,
      ...issueSessionTokens(user),
    });
  };

  app.post('/auth/token/refresh', handleRefreshToken);
  app.post('/auth/refresh', handleRefreshToken);

  app.post('/auth/logout', rbacGuard(), async (req: Request, res: Response) => {
    const futureExp = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    if (req.auth?.jti) {
      await revokeToken(req.auth.jti, futureExp);
    }
    const refreshToken = typeof req.body?.refresh_token === 'string' ? req.body.refresh_token.trim() : '';
    if (refreshToken) {
      const refClaims = verifyJwt(refreshToken, 'refresh');
      if (refClaims && (!req.auth?.user_id || refClaims.sub === req.auth.user_id)) {
        await revokeToken(refClaims.jti, new Date(refClaims.exp * 1000).toISOString());
      }
    }
    res.json({ logged_out: true });
  });

  app.get('/auth/me', rbacGuard(), (req: Request, res: Response) => {
    const user = req.auth?.user_id ? getUserById(req.auth.user_id) || null : null;
    const orgId = req.auth?.org_id || (req.auth?.tenant_id === 'default' ? 'org-default' : req.auth?.tenant_id) || 'org-default';
    const organization = getOrganization(orgId) || null;
    res.json({
      auth: req.auth,
      user,
      organization,
    });
  });

  app.get('/auth/org', rbacGuard('readonly'), (req: Request, res: Response) => {
    const orgId = req.auth?.org_id || (req.auth?.tenant_id === 'default' ? 'org-default' : req.auth?.tenant_id) || 'org-default';
    const org = getOrganization(orgId);
    if (!org) {
      return res.json({ org_id: orgId, slug: orgId, name: 'Tenant Organization', plan: 'community' });
    }
    res.json(org);
  });

  app.get('/auth/org/members', rbacGuard('readonly'), (req: Request, res: Response) => {
    res.json(listOrgMembers(tenantIdOf(req)));
  });

  app.post('/auth/org/members', rbacGuard('admin'), async (req: Request, res: Response) => {
    const schema = z.object({
      email: z.string().email().max(180),
      password: z.string().min(8).max(160),
      display_name: z.string().min(1).max(80).optional(),
      role: z.enum(['admin', 'operator', 'reviewer', 'node', 'readonly']),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const orgId = req.auth?.org_id || (req.auth?.tenant_id === 'default' ? 'org-default' : req.auth?.tenant_id) || 'org-default';
    try {
      const member = await addMemberToOrg({
        org_id: orgId,
        ...parsed.data,
      });
      getAuditLog().record(
        req.auth?.actor_id || 'admin',
        'ORG_MEMBER_ADDED',
        member.user_id,
        `Added ${member.email} as ${member.role}`,
        'public',
        member.tenant_id
      );
      res.status(201).json(member);
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'Failed to add member' });
    }
  });

  app.patch('/auth/org/members/:user_id/role', rbacGuard('admin'), async (req: Request, res: Response) => {
    const role = String(req.body?.role || '') as RbacRole;
    if (!['admin', 'operator', 'reviewer', 'node', 'readonly'].includes(role)) {
      return res.status(400).json({ detail: 'Valid role required' });
    }
    const updated = await updateMemberRole(tenantIdOf(req), req.params.user_id, role);
    if (!updated) return res.status(404).json({ detail: 'Organization member not found' });
    getAuditLog().record(
      req.auth?.actor_id || 'admin',
      'ORG_MEMBER_ROLE_UPDATED',
      updated.user_id,
      `Updated role to ${role}`,
      'public',
      tenantIdOf(req)
    );
    res.json(updated);
  });

  app.get('/auth/oidc/providers', (req: Request, res: Response) => {
    const orgId = typeof req.query.org_id === 'string' && req.query.org_id.trim() ? req.query.org_id.trim() : undefined;
    res.json(listOidcProviders(orgId));
  });

  app.post('/auth/oidc/providers', rbacGuard('admin'), async (req: Request, res: Response) => {
    const schema = z.object({
      name: z.string().min(2).max(80),
      issuer_url: z.string().url().max(300),
      client_id: z.string().min(2).max(160),
      authorization_endpoint: z.string().url().optional(),
      token_endpoint: z.string().url().optional(),
      jwks_uri: z.string().url().optional(),
      public_jwks: z.array(z.record(z.string(), z.any())).optional(),
      default_role: z.enum(['admin', 'operator', 'reviewer', 'node', 'readonly']).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: parsed.error.issues.map((i) => i.message).join('; ') });
    }
    const orgId = req.auth?.org_id || (req.auth?.tenant_id === 'default' ? 'org-default' : req.auth?.tenant_id) || 'org-default';
    try {
      const provider = await registerOidcProvider({
        ...parsed.data,
        org_id: orgId,
      });
      getAuditLog().record(
        req.auth?.actor_id || 'admin',
        'OIDC_PROVIDER_REGISTERED',
        provider.provider_id,
        `Registered OIDC provider '${provider.name}'`,
        'public',
        orgId
      );
      res.status(201).json(provider);
    } catch (err: any) {
      res.status(400).json({ detail: err?.message || 'Invalid OIDC provider configuration' });
    }
  });

  app.get('/auth/oidc/login', (req: Request, res: Response) => {
    const providerId = String(req.query.provider_id || '').trim();
    const redirectUri = String(req.query.redirect_uri || 'http://127.0.0.1:3000/auth/oidc/callback').trim();
    const provider = getOidcProvider(providerId);
    if (!provider || !provider.enabled) {
      return res.status(404).json({ detail: 'OIDC provider not found or disabled' });
    }
    const authParams = buildOidcAuthUrl(provider, redirectUri);
    res.json({
      provider_id: provider.provider_id,
      ...authParams,
    });
  });

  app.post('/auth/oidc/callback', async (req: Request, res: Response) => {
    const schema = z.object({
      provider_id: z.string().min(2),
      id_token: z.string().min(10),
      nonce: z.string().optional(),
      state: z.string().optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({ detail: 'provider_id and id_token are required' });
    }
    try {
      const session = await verifyOidcIdTokenAndProvision(
        parsed.data.provider_id,
        parsed.data.id_token,
        parsed.data.nonce,
        parsed.data.state
      );
      getAuditLog().record(
        session.user.user_id,
        'OIDC_LOGIN',
        parsed.data.provider_id,
        `Authenticated via OIDC provider ${parsed.data.provider_id}`,
        'public',
        session.user.tenant_id
      );
      res.json(session);
    } catch (err: any) {
      res.status(401).json({ detail: err?.message || 'OIDC verification failed' });
    }
  });

  // RBAC API Key Management & Prompt Injection Scanner
  app.get('/v1/security/keys', rbacGuard('admin', 'security:read'), (req: Request, res: Response) => {
    res.json(listApiKeys(tenantIdOf(req)));
  });

  app.post('/v1/security/keys', rbacGuard('admin', 'security:write'), (req: Request, res: Response) => {
    const schema = z.object({
      role: z.enum(['admin', 'operator', 'reviewer', 'node', 'readonly']),
      label: z.string().min(2).max(80),
      expires_in_days: z.number().int().min(1).max(3650).optional(),
      scopes: z.array(z.string().min(1).max(64)).max(32).optional(),
    });
    const parsed = schema.safeParse(req.body || {});
    if (!parsed.success) return res.status(400).json({ detail: 'Valid role and label required' });
    const tenantId = tenantIdOf(req);
    const issued = issueApiKey(parsed.data.role as RbacRole, parsed.data.label, tenantId, {
      expires_in_days: parsed.data.expires_in_days,
      scopes: parsed.data.scopes,
    });
    getAuditLog().record(
      req.auth?.actor_id || 'admin',
      'API_KEY_ISSUED',
      issued.key_id,
      `Role=${issued.role} Scopes=${issued.scopes.join(',')}`,
      'public',
      tenantId
    );
    res.json(issued);
  });

  app.delete('/v1/security/keys/:key_id', rbacGuard('admin', 'security:write'), (req: Request, res: Response) => {
    const tenantId = tenantIdOf(req);
    const ok = revokeApiKey(req.params.key_id, tenantId);
    if (!ok) return res.status(404).json({ detail: 'API key not found' });
    getAuditLog().record(req.auth?.actor_id || 'admin', 'API_KEY_REVOKED', req.params.key_id, 'Revoked key', 'public', tenantId);
    res.json({ revoked: true, key_id: req.params.key_id });
  });

  app.post('/v1/security/scan-prompt', rbacGuard('readonly', 'security:read'), (req: Request, res: Response) => {
    const text = String(req.body?.text || '');
    res.json(detectPromptInjection(text));
  });
}
