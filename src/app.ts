import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { getSettings, isProductionEnvironment } from './config.js';
import { registerJwtVerifier } from './security.js';
import { verifyJwt } from './auth.js';
import { observabilityMiddleware } from './observability.js';
import { createRateLimitStore } from './rateLimitStore.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerAuthAndSecurityRoutes } from './routes/auth.js';
import { registerTaskRoutes } from './routes/tasks.js';
import { registerNodeAndUicpRoutes } from './routes/nodes.js';
import { registerIntelligenceRoutes } from './routes/intelligence.js';
import { registerKnowledgeAndMemoryRoutes } from './routes/knowledge.js';
import { registerComputeAndMarketplaceRoutes } from './routes/compute.js';

export function createApp(options?: { regionId?: string }) {
  const settings = getSettings();
  const capturedRegionId = options?.regionId || process.env.MULTI_REGION_ID?.trim() || 'us-central1';
  const app = express();
  app.set('trust proxy', 1);

  registerJwtVerifier((tok) => verifyJwt(tok, 'access'));

  // Strict CSP (iframe-compatible for AI Studio preview, no unsafe-inline scriptSrc)
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", 'https://cdn.tailwindcss.com'],
          scriptSrcAttr: ["'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
          imgSrc: ["'self'", 'data:', 'https:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          baseUri: ["'self'"],
          frameAncestors: ['*'],
        },
      },
      xContentTypeOptions: true,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      frameguard: false,
      crossOriginResourcePolicy: false,
    })
  );

  // Safe CORS policy: never combine wildcard '*' with credentials: true; enforce strict origin list when enabled
  const rawAllowed = (process.env.ALLOWED_ORIGINS || process.env.CORS_ORIGINS || '').trim();
  let effectiveOrigins = settings.cors_origins;
  if (rawAllowed) {
    try {
      const parsed = JSON.parse(rawAllowed);
      if (Array.isArray(parsed)) effectiveOrigins = parsed.map(String);
    } catch {
      effectiveOrigins = rawAllowed.split(',').map((s) => s.trim()).filter(Boolean);
    }
  }
  const hasWildcardCors = effectiveOrigins.includes('*');
  const strictCors =
    process.env.CORS_STRICT === 'true' ||
    settings.cors_strict ||
    (isProductionEnvironment() && !hasWildcardCors);
  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        if (effectiveOrigins.includes(origin)) return callback(null, true);
        if (!strictCors && hasWildcardCors) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS policy'), false);
      },
      credentials: !hasWildcardCors || strictCors,
    })
  );

  app.use(express.json({ limit: '2mb' }));
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));
  app.use(observabilityMiddleware);

  // API v2, /api/v1, and /v1/auth compatibility aliases
  app.use((req: Request, _res: Response, next: NextFunction) => {
    if (req.url.startsWith('/v2/')) {
      req.url = '/v1/' + req.url.slice(4);
    } else if (req.url.startsWith('/api/v1/')) {
      req.url = '/v1/' + req.url.slice(8);
    }
    if (req.url.startsWith('/v1/auth/')) {
      req.url = '/auth/' + req.url.slice(9);
    }
    next();
  });

  if (process.env.NODE_ENV !== 'test') {
    const apiLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 240,
      standardHeaders: true,
      legacyHeaders: false,
      store: createRateLimitStore(`iuin:rl:${capturedRegionId}:`),
      message: { detail: 'Too many requests; rate limit exceeded' },
    });
    app.use('/v1', apiLimiter);
    app.use('/auth', apiLimiter);
  }

  registerSystemRoutes(app, capturedRegionId);
  registerAuthAndSecurityRoutes(app);
  registerTaskRoutes(app);
  registerNodeAndUicpRoutes(app);
  registerIntelligenceRoutes(app);
  registerKnowledgeAndMemoryRoutes(app);
  registerComputeAndMarketplaceRoutes(app);

  // 404 Handler
  app.use((req: Request, res: Response) => {
    res.status(404).json({ detail: 'Not Found', path: req.path });
  });

  // Centralized Error Handler
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err?.type === 'entity.parse.failed' || (err instanceof SyntaxError && 'body' in err)) {
      return res.status(400).json({ detail: 'Malformed JSON request body' });
    }
    if (typeof err?.message === 'string' && err.message.includes('CORS policy')) {
      return res.status(403).json({ detail: err.message });
    }
    console.error('[IUIN Core Error]', err?.message || 'Unexpected error');
    res.status(500).json({ detail: 'Internal Server Error' });
  });

  return app;
}
