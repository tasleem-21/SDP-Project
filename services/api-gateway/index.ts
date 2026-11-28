import cors from 'cors';
import express, { type Request, type Response } from 'express';
import { getEurekaUrl, sharedLoadBalancer } from '../shared/eureka-client.ts';
import {
  type AuthenticatedRequest,
  requireJwtAuth,
  requireRoles,
  verifyJwt,
} from '../shared/security.ts';
import { openApiSpec } from './openapi.ts';

const PUBLIC_GATEWAY_PATHS = new Set([
  '/auth/login',
  '/auth/register',
  '/auth/firebase-login',
  '/auth/bootstrap-status',
  '/auth/bootstrap-admin',
  '/auth/instance-info',
  '/gateway/health',
  '/docs/openapi.json',
]);

interface RouteMapping {
  prefix: string;
  serviceName: string;
}

const ROUTE_MAPPINGS: RouteMapping[] = [
  { prefix: '/auth', serviceName: 'AUTH-SERVICE' },
  { prefix: '/exams', serviceName: 'EXAM-SERVICE' },
  { prefix: '/submissions', serviceName: 'SUBMISSION-SERVICE' },
  { prefix: '/evaluations', serviceName: 'EVALUATION-SERVICE' },
];

export function createApiGatewayRouter() {
  const router = express.Router();

  // Strict origin-checked CORS (never wildcard '*' on authenticated endpoints)
  router.use(
    cors({
      origin: (origin, callback) => {
        if (!origin) return callback(null, true);
        const appUrl = process.env.APP_URL?.replace(/\/+$/, '');
        if (
          origin.startsWith('http://localhost:') ||
          origin.startsWith('http://127.0.0.1:') ||
          (appUrl && origin === appUrl) ||
          origin.endsWith('.run.app')
        ) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by API Gateway CORS policy'));
      },
      credentials: false,
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
      exposedHeaders: ['X-Gateway-Routed-To', 'X-Served-By-Instance'],
    }),
  );

  router.use(express.json({ limit: '2mb' }));

  // Gateway health check
  router.get('/gateway/health', (_req, res) => {
    res.json({
      service: 'API-GATEWAY',
      status: 'UP',
      eurekaUrl: getEurekaUrl(),
      routes: ROUTE_MAPPINGS.map((r) => ({
        path: `/api${r.prefix}/**`,
        target: `lb://${r.serviceName}`,
      })),
      timestamp: new Date().toISOString(),
    });
  });

  // OpenAPI 3.0 specification
  router.get('/docs/openapi.json', (_req, res) => {
    res.json(openApiSpec);
  });

  // Live Eureka Service Registry + Load Balancer distribution stats
  router.get(
    '/gateway/registry',
    requireJwtAuth,
    requireRoles('SUPER_ADMIN', 'EXAMINER'),
    async (_req: AuthenticatedRequest, res: Response) => {
      try {
        const eurekaRes = await fetch(`${getEurekaUrl()}/eureka/apps`);
        if (!eurekaRes.ok) {
          throw new Error(`Eureka Server returned ${eurekaRes.status}`);
        }
        const eurekaData = await eurekaRes.json();
        return res.json({
          gatewayStatus: 'UP',
          eureka: eurekaData,
          loadBalancerDispatchCounts: sharedLoadBalancer.getStats(),
          routes: ROUTE_MAPPINGS.map((r) => ({
            prefix: `/api${r.prefix}`,
            lbUri: `lb://${r.serviceName}`,
          })),
        });
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Unable to reach Eureka Server';
        return res.status(503).json({ error: 'EUREKA_UNAVAILABLE', message: msg });
      }
    },
  );

  // Live Round-Robin Load Balancer Demonstration Probe
  router.post(
    '/gateway/load-balance-probe',
    requireJwtAuth,
    requireRoles('SUPER_ADMIN', 'EXAMINER'),
    async (req: AuthenticatedRequest, res: Response) => {
      const serviceName = String(req.body?.serviceName || 'EXAM-SERVICE').toUpperCase();
      const requestCount = Math.min(Math.max(Number(req.body?.count || 6), 2), 12);

      const allowedServices: Record<string, string> = {
        'EXAM-SERVICE': '/api/exams/instance-info',
        'EVALUATION-SERVICE': '/api/evaluations/instance-info',
        'AUTH-SERVICE': '/api/auth/instance-info',
        'SUBMISSION-SERVICE': '/api/submissions/instance-info',
      };

      const targetPath = allowedServices[serviceName];
      if (!targetPath) {
        return res.status(400).json({
          error: 'INVALID_SERVICE',
          message: `Supported services: ${Object.keys(allowedServices).join(', ')}`,
        });
      }

      try {
        const trace: Array<{
          seq: number;
          instanceId: string;
          port: number;
          status: number;
          latencyMs: number;
        }> = [];
        const distribution: Record<string, number> = {};

        for (let i = 1; i <= requestCount; i++) {
          const t0 = Date.now();
          const { response, instance } = await sharedLoadBalancer.callService(
            serviceName,
            targetPath,
            { method: 'GET' },
          );
          const latencyMs = Date.now() - t0;
          trace.push({
            seq: i,
            instanceId: instance.instanceId,
            port: instance.port,
            status: response.status,
            latencyMs,
          });
          distribution[instance.instanceId] = (distribution[instance.instanceId] || 0) + 1;
        }

        return res.json({
          serviceName,
          lbUri: `lb://${serviceName}`,
          totalRequests: requestCount,
          distribution,
          trace,
        });
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Load balance probe failed.';
        return res.status(503).json({ error: 'PROBE_FAILED', message: msg });
      }
    },
  );

  // Centralized Gateway Proxy with JWT pre-validation & lb://SERVICE-NAME routing
  router.use(async (req: Request, res: Response) => {
    const subPath = req.path; // e.g. /exams/123
    const mapping = ROUTE_MAPPINGS.find(
      (m) => subPath === m.prefix || subPath.startsWith(`${m.prefix}/`),
    );

    if (!mapping) {
      return res.status(404).json({
        error: 'ROUTE_NOT_FOUND',
        message: `No microservice route configured in API Gateway for /api${subPath}`,
      });
    }

    // Gateway-level JWT validation for non-public endpoints
    const isPublic = PUBLIC_GATEWAY_PATHS.has(subPath);
    if (!isPublic) {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({
          error: 'GATEWAY_UNAUTHORIZED',
          message: 'Missing Authorization Bearer JWT token at API Gateway.',
        });
      }
      try {
        verifyJwt(authHeader.slice('Bearer '.length).trim());
      } catch {
        return res.status(401).json({
          error: 'GATEWAY_INVALID_TOKEN',
          message: 'Expired or invalid JWT token rejected by API Gateway.',
        });
      }
    }

    // Forward full /api/... path and query string to discovered load-balanced instance
    const querySuffix = req.originalUrl.includes('?')
      ? req.originalUrl.slice(req.originalUrl.indexOf('?'))
      : '';
    const upstreamPath = `/api${subPath}${querySuffix}`;

    const forwardHeaders: Record<string, string> = {
      Accept: 'application/json',
    };
    if (req.headers.authorization) {
      forwardHeaders.Authorization = req.headers.authorization;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      forwardHeaders['Content-Type'] = 'application/json';
    }

    try {
      const { response, instance } = await sharedLoadBalancer.callService(
        mapping.serviceName,
        upstreamPath,
        {
          method: req.method,
          headers: forwardHeaders,
          body:
            req.method !== 'GET' && req.method !== 'HEAD' && req.body !== undefined
              ? JSON.stringify(req.body)
              : undefined,
        },
      );

      res.setHeader('X-Gateway-Routed-To', `lb://${mapping.serviceName}`);
      res.setHeader('X-Served-By-Instance', `${instance.instanceId}:${instance.port}`);

      const contentType = response.headers.get('content-type') || 'application/json';
      const rawText = await response.text();
      res.status(response.status).setHeader('Content-Type', contentType).send(rawText);
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Upstream microservice unavailable';
      console.error(`[API-GATEWAY] Routing failed for ${mapping.serviceName}:`, error);
      res.status(503).json({
        error: 'SERVICE_UNAVAILABLE',
        message: `Gateway could not reach ${mapping.serviceName}: ${msg}`,
      });
    }
  });

  return router;
}
