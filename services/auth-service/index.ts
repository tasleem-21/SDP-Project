import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { desc, eq } from 'drizzle-orm';
import express from 'express';
import type { Server } from 'http';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { authUsers } from '../../src/db/schema.ts';
import { adminAuth } from '../../src/lib/firebase-admin.ts';
import { registerWithEureka } from '../shared/eureka-client.ts';
import {
  type AuthenticatedRequest,
  type UserRole,
  formatZodError,
  requireJwtAuth,
  requireRoles,
  signJwt,
} from '../shared/security.ts';

const OWNER_ADMIN_EMAIL = 'shaikhumiraatasleem212005@gmail.com';

const registerStudentSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
  email: z.string().trim().email('Valid email address required').max(180),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
  department: z.string().trim().max(120).optional(),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email address required'),
  password: z.string().min(1, 'Password is required'),
});

const bootstrapAdminSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  password: z.string().min(8, 'Admin password must be at least 8 characters').max(128),
});

const createExaminerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  password: z.string().min(8, 'Examiner password must be at least 8 characters').max(128),
  department: z.string().trim().max(120).optional(),
});

const updateExaminerSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().max(180).optional(),
  department: z.string().trim().max(120).optional(),
  password: z.string().min(8).max(128).optional(),
  isActive: z.boolean().optional(),
});

export function toSafeUserDTO(user: typeof authUsers.$inferSelect) {
  return {
    id: user.id,
    uid: user.uid,
    email: user.email,
    fullName: user.fullName,
    role: user.role as UserRole,
    department: user.department || '',
    isActive: user.isActive,
    createdBy: user.createdBy,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function createAuthServiceApp(instanceId = 'auth-service-1', port = 8081) {
  const app = express();
  app.use(express.json());
  const startedAt = Date.now();

  app.get('/health', (_req, res) => {
    res.json({
      service: 'AUTH-SERVICE',
      instanceId,
      port,
      status: 'UP',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/auth/instance-info', (_req, res) => {
    res.json({
      service: 'AUTH-SERVICE',
      instanceId,
      port,
      timestamp: new Date().toISOString(),
    });
  });

  // Check if initial Super Admin setup is still needed
  app.get('/api/auth/bootstrap-status', async (_req, res) => {
    try {
      const existingAdmins = await db
        .select({ id: authUsers.id })
        .from(authUsers)
        .where(eq(authUsers.role, 'SUPER_ADMIN'))
        .limit(1);
      const envPasswordConfigured = Boolean(
        process.env.SUPER_ADMIN_EMAIL && process.env.SUPER_ADMIN_PASSWORD,
      );
      res.json({
        hasSuperAdmin: existingAdmins.length > 0,
        envPasswordConfigured,
      });
    } catch (error) {
      console.error('[AUTH-SERVICE] bootstrap-status failed:', error);
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to verify bootstrap state.' });
    }
  });

  // First-run one-time Super Admin claim (locks permanently once a Super Admin exists)
  app.post('/api/auth/bootstrap-admin', async (req, res) => {
    const parsed = bootstrapAdminSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
    }

    try {
      const existingAdmins = await db
        .select({ id: authUsers.id })
        .from(authUsers)
        .where(eq(authUsers.role, 'SUPER_ADMIN'))
        .limit(1);

      if (existingAdmins.length > 0) {
        return res.status(409).json({
          error: 'ALREADY_INITIALIZED',
          message: 'A Super Admin account has already been configured.',
        });
      }

      const normalizedEmail = parsed.data.email.toLowerCase();
      const passwordHash = await bcrypt.hash(parsed.data.password, 10);
      const uid = `local:${crypto.randomUUID()}`;

      const [created] = await db
        .insert(authUsers)
        .values({
          uid,
          email: normalizedEmail,
          fullName: parsed.data.fullName,
          passwordHash,
          role: 'SUPER_ADMIN',
          department: 'Platform Administration',
          isActive: true,
        })
        .returning();

      const { token, expiresIn } = signJwt({
        userId: created.id,
        uid: created.uid,
        email: created.email,
        fullName: created.fullName,
        role: 'SUPER_ADMIN',
      });

      return res.status(201).json({
        accessToken: token,
        tokenType: 'Bearer',
        expiresIn,
        user: toSafeUserDTO(created),
      });
    } catch (error: unknown) {
      console.error('[AUTH-SERVICE] bootstrap-admin failed:', error);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to initialize Super Admin.' });
    }
  });

  // Student self-registration
  app.post('/api/auth/register', async (req, res) => {
    const parsed = registerStudentSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
    }

    try {
      const normalizedEmail = parsed.data.email.toLowerCase();
      const existing = await db
        .select({ id: authUsers.id })
        .from(authUsers)
        .where(eq(authUsers.email, normalizedEmail))
        .limit(1);

      if (existing.length > 0) {
        return res.status(409).json({
          error: 'EMAIL_EXISTS',
          message: 'An account with this email already exists.',
        });
      }

      const passwordHash = await bcrypt.hash(parsed.data.password, 10);
      const uid = `local:${crypto.randomUUID()}`;

      const [created] = await db
        .insert(authUsers)
        .values({
          uid,
          email: normalizedEmail,
          fullName: parsed.data.fullName,
          passwordHash,
          role: 'STUDENT',
          department: parsed.data.department || 'Computer Science',
          isActive: true,
        })
        .returning();

      const { token, expiresIn } = signJwt({
        userId: created.id,
        uid: created.uid,
        email: created.email,
        fullName: created.fullName,
        role: 'STUDENT',
      });

      return res.status(201).json({
        accessToken: token,
        tokenType: 'Bearer',
        expiresIn,
        user: toSafeUserDTO(created),
      });
    } catch (error) {
      console.error('[AUTH-SERVICE] register failed:', error);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Registration failed.' });
    }
  });

  // Email + BCrypt Password Login
  app.post('/api/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
    }

    try {
      const normalizedEmail = parsed.data.email.toLowerCase();

      // Check optional environment-configured Super Admin override
      const envAdminEmail = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
      const envAdminPassword = process.env.SUPER_ADMIN_PASSWORD?.trim();
      if (envAdminEmail && envAdminPassword && normalizedEmail === envAdminEmail) {
        const a = Buffer.from(parsed.data.password, 'utf8');
        const b = Buffer.from(envAdminPassword, 'utf8');
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          const passwordHash = await bcrypt.hash(envAdminPassword, 10);
          const [adminUser] = await db
            .insert(authUsers)
            .values({
              uid: `env-admin:${normalizedEmail}`,
              email: normalizedEmail,
              fullName: 'Super Administrator',
              passwordHash,
              role: 'SUPER_ADMIN',
              department: 'Platform Administration',
              isActive: true,
            })
            .onConflictDoUpdate({
              target: authUsers.email,
              set: { role: 'SUPER_ADMIN', isActive: true, updatedAt: new Date() },
            })
            .returning();

          const { token, expiresIn } = signJwt({
            userId: adminUser.id,
            uid: adminUser.uid,
            email: adminUser.email,
            fullName: adminUser.fullName,
            role: 'SUPER_ADMIN',
          });
          return res.json({
            accessToken: token,
            tokenType: 'Bearer',
            expiresIn,
            user: toSafeUserDTO(adminUser),
          });
        }
      }

      const [user] = await db
        .select()
        .from(authUsers)
        .where(eq(authUsers.email, normalizedEmail))
        .limit(1);

      if (!user || !user.passwordHash) {
        return res.status(401).json({
          error: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        });
      }

      if (!user.isActive) {
        return res.status(403).json({
          error: 'ACCOUNT_DEACTIVATED',
          message: 'Your account has been deactivated by an administrator.',
        });
      }

      const valid = await bcrypt.compare(parsed.data.password, user.passwordHash);
      if (!valid) {
        return res.status(401).json({
          error: 'INVALID_CREDENTIALS',
          message: 'Invalid email or password.',
        });
      }

      const { token, expiresIn } = signJwt({
        userId: user.id,
        uid: user.uid,
        email: user.email,
        fullName: user.fullName,
        role: user.role as UserRole,
      });

      return res.json({
        accessToken: token,
        tokenType: 'Bearer',
        expiresIn,
        user: toSafeUserDTO(user),
      });
    } catch (error) {
      console.error('[AUTH-SERVICE] login failed:', error);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Authentication failed.' });
    }
  });

  // Firebase Google Sign-In verification + PostgreSQL upsert + platform JWT mint
  app.post('/api/auth/firebase-login', async (req, res) => {
    const idToken = typeof req.body?.idToken === 'string' ? req.body.idToken.trim() : '';
    if (!idToken) {
      return res.status(400).json({
        error: 'MISSING_TOKEN',
        message: 'Firebase ID token is required.',
      });
    }

    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      const email = (decoded.email || '').toLowerCase();
      if (!email) {
        return res.status(400).json({
          error: 'MISSING_EMAIL',
          message: 'Google account must provide a verified email address.',
        });
      }
      const fullName = decoded.name || email.split('@')[0];

      // Determine role: preserve existing role if user exists; otherwise grant SUPER_ADMIN to project owner or first user
      const existingByEmail = await db
        .select()
        .from(authUsers)
        .where(eq(authUsers.email, email))
        .limit(1);

      let userRecord: typeof authUsers.$inferSelect;

      if (existingByEmail.length > 0) {
        const existing = existingByEmail[0];
        if (!existing.isActive) {
          return res.status(403).json({
            error: 'ACCOUNT_DEACTIVATED',
            message: 'Your account has been deactivated.',
          });
        }
        const [updated] = await db
          .update(authUsers)
          .set({
            uid: decoded.uid,
            fullName: existing.fullName || fullName,
            updatedAt: new Date(),
          })
          .where(eq(authUsers.id, existing.id))
          .returning();
        userRecord = updated;
      } else {
        const anyAdmin = await db
          .select({ id: authUsers.id })
          .from(authUsers)
          .where(eq(authUsers.role, 'SUPER_ADMIN'))
          .limit(1);
        const assignedRole: UserRole =
          email === OWNER_ADMIN_EMAIL || anyAdmin.length === 0 ? 'SUPER_ADMIN' : 'STUDENT';

        const [inserted] = await db
          .insert(authUsers)
          .values({
            uid: decoded.uid,
            email,
            fullName,
            role: assignedRole,
            department: assignedRole === 'SUPER_ADMIN' ? 'Platform Administration' : 'General Studies',
            isActive: true,
          })
          .onConflictDoUpdate({
            target: authUsers.uid,
            set: { email, fullName, updatedAt: new Date() },
          })
          .returning();
        userRecord = inserted;
      }

      const { token, expiresIn } = signJwt({
        userId: userRecord.id,
        uid: userRecord.uid,
        email: userRecord.email,
        fullName: userRecord.fullName,
        role: userRecord.role as UserRole,
      });

      return res.json({
        accessToken: token,
        tokenType: 'Bearer',
        expiresIn,
        user: toSafeUserDTO(userRecord),
      });
    } catch (error) {
      console.error('[AUTH-SERVICE] firebase-login failed:', error);
      return res.status(401).json({
        error: 'INVALID_FIREBASE_TOKEN',
        message: 'Google authentication could not be verified.',
      });
    }
  });

  // Current authenticated user profile
  app.get('/api/auth/me', requireJwtAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const [user] = await db
        .select()
        .from(authUsers)
        .where(eq(authUsers.id, req.authUser!.userId))
        .limit(1);
      if (!user) {
        return res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User record not found.' });
      }
      return res.json({ user: toSafeUserDTO(user) });
    } catch (error) {
      console.error('[AUTH-SERVICE] /me failed:', error);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load profile.' });
    }
  });

  // SUPER_ADMIN: list all users (filterable by ?role=EXAMINER|STUDENT|SUPER_ADMIN)
  app.get(
    '/api/auth/users',
    requireJwtAuth,
    requireRoles('SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const roleFilter = typeof req.query.role === 'string' ? req.query.role.toUpperCase() : '';
        const rows = roleFilter
          ? await db
              .select()
              .from(authUsers)
              .where(eq(authUsers.role, roleFilter))
              .orderBy(desc(authUsers.createdAt))
          : await db.select().from(authUsers).orderBy(desc(authUsers.createdAt));

        return res.json({ users: rows.map(toSafeUserDTO) });
      } catch (error) {
        console.error('[AUTH-SERVICE] list users failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to retrieve users.' });
      }
    },
  );

  // SUPER_ADMIN: create examiner account
  app.post(
    '/api/auth/examiners',
    requireJwtAuth,
    requireRoles('SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = createExaminerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }

      try {
        const normalizedEmail = parsed.data.email.toLowerCase();
        const existing = await db
          .select({ id: authUsers.id })
          .from(authUsers)
          .where(eq(authUsers.email, normalizedEmail))
          .limit(1);

        if (existing.length > 0) {
          return res.status(409).json({
            error: 'EMAIL_EXISTS',
            message: 'A user with this email already exists.',
          });
        }

        const passwordHash = await bcrypt.hash(parsed.data.password, 10);
        const [examiner] = await db
          .insert(authUsers)
          .values({
            uid: `local:${crypto.randomUUID()}`,
            email: normalizedEmail,
            fullName: parsed.data.fullName,
            passwordHash,
            role: 'EXAMINER',
            department: parsed.data.department || 'Academic Examinations',
            isActive: true,
            createdBy: req.authUser!.userId,
          })
          .returning();

        return res.status(201).json({
          message: 'Examiner account created.',
          examiner: toSafeUserDTO(examiner),
        });
      } catch (error) {
        console.error('[AUTH-SERVICE] create examiner failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to create examiner.' });
      }
    },
  );

  // SUPER_ADMIN: update examiner account
  app.put(
    '/api/auth/examiners/:id',
    requireJwtAuth,
    requireRoles('SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid examiner ID required.' });
      }
      const parsed = updateExaminerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }

      try {
        const [existing] = await db
          .select()
          .from(authUsers)
          .where(eq(authUsers.id, id))
          .limit(1);

        if (!existing || existing.role !== 'EXAMINER') {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Examiner not found.' });
        }

        const updatePayload: Partial<typeof authUsers.$inferInsert> = {
          updatedAt: new Date(),
        };
        if (parsed.data.fullName !== undefined) updatePayload.fullName = parsed.data.fullName;
        if (parsed.data.email !== undefined) updatePayload.email = parsed.data.email.toLowerCase();
        if (parsed.data.department !== undefined) updatePayload.department = parsed.data.department;
        if (parsed.data.isActive !== undefined) updatePayload.isActive = parsed.data.isActive;
        if (parsed.data.password) {
          updatePayload.passwordHash = await bcrypt.hash(parsed.data.password, 10);
        }

        const [updated] = await db
          .update(authUsers)
          .set(updatePayload)
          .where(eq(authUsers.id, id))
          .returning();

        return res.json({ message: 'Examiner updated.', examiner: toSafeUserDTO(updated) });
      } catch (error) {
        console.error('[AUTH-SERVICE] update examiner failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to update examiner.' });
      }
    },
  );

  // SUPER_ADMIN: toggle examiner status
  app.patch(
    '/api/auth/examiners/:id/status',
    requireJwtAuth,
    requireRoles('SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid examiner ID required.' });
      }
      const isActive = Boolean(req.body?.isActive);

      try {
        const [existing] = await db
          .select()
          .from(authUsers)
          .where(eq(authUsers.id, id))
          .limit(1);

        if (!existing || existing.role !== 'EXAMINER') {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Examiner not found.' });
        }

        const [updated] = await db
          .update(authUsers)
          .set({ isActive, updatedAt: new Date() })
          .where(eq(authUsers.id, id))
          .returning();

        return res.json({
          message: isActive ? 'Examiner activated.' : 'Examiner deactivated.',
          examiner: toSafeUserDTO(updated),
        });
      } catch (error) {
        console.error('[AUTH-SERVICE] toggle status failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to update status.' });
      }
    },
  );

  // SUPER_ADMIN: delete examiner
  app.delete(
    '/api/auth/examiners/:id',
    requireJwtAuth,
    requireRoles('SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid examiner ID required.' });
      }
      try {
        const [existing] = await db
          .select()
          .from(authUsers)
          .where(eq(authUsers.id, id))
          .limit(1);

        if (!existing || existing.role !== 'EXAMINER') {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Examiner not found.' });
        }

        await db.delete(authUsers).where(eq(authUsers.id, id));
        return res.json({ message: 'Examiner account deleted.', id });
      } catch (error) {
        console.error('[AUTH-SERVICE] delete examiner failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to delete examiner.' });
      }
    },
  );

  return app;
}

export async function startAuthService(
  port = Number(process.env.AUTH_SERVICE_PORT || 8081),
  instanceId = process.env.SERVICE_INSTANCE_ID || `auth-service-${port}`,
): Promise<{ server: Server; port: number; stop: () => Promise<void> }> {
  const app = createAuthServiceApp(instanceId, port);
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '0.0.0.0', async () => {
      try {
        const reg = await registerWithEureka({
          appName: 'AUTH-SERVICE',
          instanceId,
          host: process.env.SERVICE_HOST || '127.0.0.1',
          port,
          metadata: { domain: 'authentication-rbac' },
        });
        resolve({
          server,
          port,
          stop: async () => {
            await reg.stop();
            await new Promise<void>((done) => server.close(() => done()));
          },
        });
      } catch (err) {
        server.close();
        reject(err);
      }
    });
    server.on('error', reject);
  });
}

if (process.argv[1] && process.argv[1].endsWith('auth-service/index.ts')) {
  startAuthService().then(({ port }) => {
    console.log(`[AUTH-SERVICE] Listening on port ${port}`);
  });
}
