import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { ZodError } from 'zod';

export type UserRole = 'SUPER_ADMIN' | 'EXAMINER' | 'STUDENT';

export interface AuthTokenPayload {
  userId: number;
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
}

export interface AuthenticatedRequest extends Request {
  authUser?: AuthTokenPayload;
}

declare global {
  // eslint-disable-next-line no-var
  var __eduAssessJwtSecret: string | undefined;
  // eslint-disable-next-line no-var
  var __eduAssessInternalSecret: string | undefined;
}

export function getJwtSecret(): string {
  if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
    return process.env.JWT_SECRET.trim();
  }
  if (!global.__eduAssessJwtSecret) {
    global.__eduAssessJwtSecret = crypto.randomBytes(32).toString('hex');
  }
  return global.__eduAssessJwtSecret;
}

export function getInternalServiceSecret(): string {
  if (
    process.env.INTERNAL_SERVICE_SECRET &&
    process.env.INTERNAL_SERVICE_SECRET.trim().length >= 16
  ) {
    return process.env.INTERNAL_SERVICE_SECRET.trim();
  }
  if (!global.__eduAssessInternalSecret) {
    global.__eduAssessInternalSecret = crypto.randomBytes(32).toString('hex');
  }
  return global.__eduAssessInternalSecret;
}

export function getJwtExpirationSeconds(): number {
  const parsed = Number(process.env.JWT_EXPIRATION_SECONDS);
  if (Number.isFinite(parsed) && parsed >= 60) {
    return Math.floor(parsed);
  }
  return 3600;
}

export function signJwt(payload: AuthTokenPayload): { token: string; expiresIn: number } {
  const expiresIn = getJwtExpirationSeconds();
  const token = jwt.sign(payload, getJwtSecret(), {
    algorithm: 'HS256',
    expiresIn,
    issuer: 'eduassess-auth-service',
  });
  return { token, expiresIn };
}

export function verifyJwt(token: string): AuthTokenPayload {
  const decoded = jwt.verify(token, getJwtSecret(), {
    algorithms: ['HS256'],
    issuer: 'eduassess-auth-service',
  });
  if (typeof decoded !== 'object' || decoded === null) {
    throw new Error('Invalid token payload');
  }
  const data = decoded as jwt.JwtPayload & AuthTokenPayload;
  if (!data.userId || !data.email || !data.role) {
    throw new Error('Malformed token claims');
  }
  return {
    userId: Number(data.userId),
    uid: String(data.uid || ''),
    email: String(data.email),
    fullName: String(data.fullName || ''),
    role: data.role as UserRole,
  };
}

export function requireJwtAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return res.status(401).json({
      error: 'UNAUTHORIZED',
      message: 'Missing or malformed Authorization Bearer token.',
    });
  }
  const token = header.slice('Bearer '.length).trim();
  try {
    req.authUser = verifyJwt(token);
    return next();
  } catch (err: unknown) {
    const isExpired = err instanceof jwt.TokenExpiredError;
    return res.status(401).json({
      error: isExpired ? 'TOKEN_EXPIRED' : 'INVALID_TOKEN',
      message: isExpired
        ? 'Session token has expired. Please sign in again.'
        : 'Invalid authentication token.',
    });
  }
}

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({
        error: 'UNAUTHORIZED',
        message: 'Authentication required.',
      });
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      return res.status(403).json({
        error: 'FORBIDDEN',
        message: `Access denied. Required role: ${allowedRoles.join(' or ')}.`,
      });
    }
    return next();
  };
}

export function requireInternalService(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  const provided = req.headers['x-internal-service-token'];
  if (typeof provided !== 'string' || !provided) {
    return res.status(401).json({
      error: 'UNAUTHORIZED_INTERNAL',
      message: 'Internal service authentication token required.',
    });
  }
  const expected = getInternalServiceSecret();
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({
      error: 'FORBIDDEN_INTERNAL',
      message: 'Invalid internal service token.',
    });
  }
  return next();
}

export function formatZodError(error: ZodError): string {
  return error.issues
    .map((issue) => {
      const path = issue.path.length > 0 ? `${issue.path.join('.')}: ` : '';
      return `${path}${issue.message}`;
    })
    .join('; ');
}
