import { asc, desc, eq, inArray } from 'drizzle-orm';
import express from 'express';
import type { Server } from 'http';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { examExams, examQuestionBanks, examQuestions } from '../../src/db/schema.ts';
import { registerWithEureka } from '../shared/eureka-client.ts';
import {
  type AuthenticatedRequest,
  formatZodError,
  requireInternalService,
  requireJwtAuth,
  requireRoles,
} from '../shared/security.ts';

const createExamSchema = z.object({
  title: z.string().trim().min(3, 'Exam title must be at least 3 characters').max(200),
  description: z.string().trim().max(2000).optional().default(''),
  subject: z.string().trim().min(2, 'Subject is required').max(120),
  instructions: z.string().trim().max(4000).optional().default(''),
  durationMinutes: z.coerce.number().int().min(1).max(480),
  passingMarks: z.coerce.number().int().min(0),
  startTime: z.string().datetime({ message: 'Valid ISO startTime is required' }),
  endTime: z.string().datetime({ message: 'Valid ISO endTime is required' }),
});

const updateExamSchema = createExamSchema.partial();

const createBankSchema = z.object({
  name: z.string().trim().min(2).max(160),
  subject: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).optional().default(''),
});

const createQuestionSchema = z.object({
  examId: z.coerce.number().int().positive().nullable().optional(),
  bankId: z.coerce.number().int().positive().nullable().optional(),
  questionText: z.string().trim().min(3, 'Question text is required').max(2000),
  questionType: z.enum(['MCQ', 'TRUE_FALSE', 'SHORT_ANSWER']),
  options: z.array(z.string().trim().min(1)).optional().default([]),
  correctAnswer: z.string().trim().min(1, 'Correct answer or reference answer is required').max(1000),
  marks: z.coerce.number().int().min(1).max(100),
  orderIndex: z.coerce.number().int().min(0).optional().default(0),
});

const updateQuestionSchema = createQuestionSchema.partial();

const assignQuestionsSchema = z.object({
  questionIds: z.array(z.coerce.number().int().positive()).min(1, 'Select at least one question'),
});

// CRITICAL SECURITY DTO: Strips correctAnswer for student-facing APIs
export function toStudentQuestionDTO(q: typeof examQuestions.$inferSelect) {
  return {
    id: q.id,
    examId: q.examId,
    bankId: q.bankId,
    questionText: q.questionText,
    questionType: q.questionType,
    options: q.options,
    marks: q.marks,
    orderIndex: q.orderIndex,
  };
}

export function toExaminerQuestionDTO(q: typeof examQuestions.$inferSelect) {
  return {
    id: q.id,
    examId: q.examId,
    bankId: q.bankId,
    questionText: q.questionText,
    questionType: q.questionType,
    options: q.options,
    correctAnswer: q.correctAnswer,
    marks: q.marks,
    orderIndex: q.orderIndex,
    createdBy: q.createdBy,
    createdAt: q.createdAt,
  };
}

async function recalculateExamTotalMarks(examId: number): Promise<number> {
  const questions = await db
    .select({ marks: examQuestions.marks })
    .from(examQuestions)
    .where(eq(examQuestions.examId, examId));
  const totalMarks = questions.reduce((sum, q) => sum + Number(q.marks || 0), 0);
  await db
    .update(examExams)
    .set({ totalMarks, updatedAt: new Date() })
    .where(eq(examExams.id, examId));
  return totalMarks;
}

export function createExamServiceApp(instanceId = 'exam-service-1', port = 8082) {
  const app = express();
  app.use(express.json());
  const startedAt = Date.now();

  app.get('/health', (_req, res) => {
    res.json({
      service: 'EXAM-SERVICE',
      instanceId,
      port,
      status: 'UP',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/exams/instance-info', (_req, res) => {
    res.json({
      service: 'EXAM-SERVICE',
      instanceId,
      port,
      timestamp: new Date().toISOString(),
    });
  });

  // --------------------------------------------------------------------------
  // QUESTION BANKS (EXAMINER / SUPER_ADMIN)
  // --------------------------------------------------------------------------
  app.get(
    '/api/exams/banks/all',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (_req, res) => {
      try {
        const banks = await db
          .select()
          .from(examQuestionBanks)
          .orderBy(desc(examQuestionBanks.createdAt));
        const allQuestions = await db
          .select()
          .from(examQuestions)
          .orderBy(asc(examQuestions.id));

        const banksWithQuestions = banks.map((bank) => {
          const questions = allQuestions
            .filter((q) => q.bankId === bank.id)
            .map(toExaminerQuestionDTO);
          return {
            ...bank,
            questionCount: questions.length,
            questions,
          };
        });

        res.json({ banks: banksWithQuestions, servedByInstance: instanceId });
      } catch (error) {
        console.error('[EXAM-SERVICE] list banks failed:', error);
        res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load question banks.' });
      }
    },
  );

  app.post(
    '/api/exams/banks',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = createBankSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }
      try {
        const [bank] = await db
          .insert(examQuestionBanks)
          .values({
            name: parsed.data.name,
            subject: parsed.data.subject,
            description: parsed.data.description,
            createdBy: req.authUser!.userId,
          })
          .returning();
        return res.status(201).json({ bank, servedByInstance: instanceId });
      } catch (error) {
        console.error('[EXAM-SERVICE] create bank failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to create question bank.' });
      }
    },
  );

  app.delete(
    '/api/exams/banks/:id',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid bank ID required.' });
      }
      try {
        const deleted = await db
          .delete(examQuestionBanks)
          .where(eq(examQuestionBanks.id, id))
          .returning();
        if (deleted.length === 0) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Question bank not found.' });
        }
        return res.json({ message: 'Question bank deleted.', id });
      } catch (error) {
        console.error('[EXAM-SERVICE] delete bank failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to delete question bank.' });
      }
    },
  );

  // --------------------------------------------------------------------------
  // QUESTIONS CRUD (EXAMINER / SUPER_ADMIN)
  // --------------------------------------------------------------------------
  app.post(
    '/api/exams/questions',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = createQuestionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }
      const data = parsed.data;

      if (data.questionType === 'MCQ' && data.options.length < 2) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'MCQ questions must include at least 2 options.',
        });
      }
      if (data.questionType === 'MCQ' && !data.options.includes(data.correctAnswer)) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Correct answer must match one of the provided MCQ options.',
        });
      }

      const normalizedOptions =
        data.questionType === 'TRUE_FALSE'
          ? ['True', 'False']
          : data.questionType === 'SHORT_ANSWER'
            ? []
            : data.options;

      try {
        const [question] = await db
          .insert(examQuestions)
          .values({
            examId: data.examId ?? null,
            bankId: data.bankId ?? null,
            questionText: data.questionText,
            questionType: data.questionType,
            options: normalizedOptions,
            correctAnswer: data.correctAnswer,
            marks: data.marks,
            orderIndex: data.orderIndex,
            createdBy: req.authUser!.userId,
          })
          .returning();

        if (question.examId) {
          await recalculateExamTotalMarks(question.examId);
        }

        return res.status(201).json({
          question: toExaminerQuestionDTO(question),
          servedByInstance: instanceId,
        });
      } catch (error) {
        console.error('[EXAM-SERVICE] create question failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to create question.' });
      }
    },
  );

  app.put(
    '/api/exams/questions/:id',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid question ID required.' });
      }
      const parsed = updateQuestionSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }

      try {
        const [existing] = await db
          .select()
          .from(examQuestions)
          .where(eq(examQuestions.id, id))
          .limit(1);
        if (!existing) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Question not found.' });
        }

        const nextType = parsed.data.questionType ?? existing.questionType;
        const nextOptions =
          nextType === 'TRUE_FALSE'
            ? ['True', 'False']
            : nextType === 'SHORT_ANSWER'
              ? []
              : (parsed.data.options ?? existing.options);
        const nextCorrect = parsed.data.correctAnswer ?? existing.correctAnswer;

        if (nextType === 'MCQ' && !nextOptions.includes(nextCorrect)) {
          return res.status(400).json({
            error: 'VALIDATION_ERROR',
            message: 'Correct answer must match one of the MCQ options.',
          });
        }

        const [updated] = await db
          .update(examQuestions)
          .set({
            questionText: parsed.data.questionText ?? existing.questionText,
            questionType: nextType,
            options: nextOptions,
            correctAnswer: nextCorrect,
            marks: parsed.data.marks ?? existing.marks,
            orderIndex: parsed.data.orderIndex ?? existing.orderIndex,
          })
          .where(eq(examQuestions.id, id))
          .returning();

        if (updated.examId) {
          await recalculateExamTotalMarks(updated.examId);
        }

        return res.json({
          question: toExaminerQuestionDTO(updated),
          servedByInstance: instanceId,
        });
      } catch (error) {
        console.error('[EXAM-SERVICE] update question failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to update question.' });
      }
    },
  );

  app.delete(
    '/api/exams/questions/:id',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid question ID required.' });
      }
      try {
        const [deleted] = await db
          .delete(examQuestions)
          .where(eq(examQuestions.id, id))
          .returning();
        if (!deleted) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Question not found.' });
        }
        if (deleted.examId) {
          await recalculateExamTotalMarks(deleted.examId);
        }
        return res.json({ message: 'Question deleted.', id });
      } catch (error) {
        console.error('[EXAM-SERVICE] delete question failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to delete question.' });
      }
    },
  );

  // --------------------------------------------------------------------------
  // EXAMS CRUD & PUBLISHING
  // --------------------------------------------------------------------------
  app.get('/api/exams', requireJwtAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const isStudent = req.authUser!.role === 'STUDENT';
      const exams = isStudent
        ? await db
            .select()
            .from(examExams)
            .where(eq(examExams.status, 'PUBLISHED'))
            .orderBy(desc(examExams.createdAt))
        : await db.select().from(examExams).orderBy(desc(examExams.createdAt));

      const allExamQuestions = await db
        .select({ examId: examQuestions.examId, id: examQuestions.id })
        .from(examQuestions);

      const counts = new Map<number, number>();
      for (const q of allExamQuestions) {
        if (q.examId) {
          counts.set(q.examId, (counts.get(q.examId) || 0) + 1);
        }
      }

      res.json({
        exams: exams.map((exam) => ({
          ...exam,
          questionCount: counts.get(exam.id) || 0,
        })),
        servedByInstance: instanceId,
      });
    } catch (error) {
      console.error('[EXAM-SERVICE] list exams failed:', error);
      res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load examinations.' });
    }
  });

  app.get('/api/exams/:id', requireJwtAuth, async (req: AuthenticatedRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'INVALID_ID', message: 'Valid exam ID required.' });
    }

    try {
      const [exam] = await db.select().from(examExams).where(eq(examExams.id, id)).limit(1);
      if (!exam) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
      }

      const isStudent = req.authUser!.role === 'STUDENT';
      if (isStudent && exam.status !== 'PUBLISHED') {
        return res.status(403).json({
          error: 'EXAM_NOT_PUBLISHED',
          message: 'This examination is not currently published.',
        });
      }

      const questions = await db
        .select()
        .from(examQuestions)
        .where(eq(examQuestions.examId, id))
        .orderBy(asc(examQuestions.orderIndex), asc(examQuestions.id));

      return res.json({
        exam: {
          ...exam,
          questionCount: questions.length,
        },
        // CRITICAL SECURITY: Students never receive correctAnswer!
        questions: isStudent
          ? questions.map(toStudentQuestionDTO)
          : questions.map(toExaminerQuestionDTO),
        servedByInstance: instanceId,
      });
    } catch (error) {
      console.error('[EXAM-SERVICE] get exam failed:', error);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load examination.' });
    }
  });

  app.post(
    '/api/exams',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = createExamSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }
      const start = new Date(parsed.data.startTime);
      const end = new Date(parsed.data.endTime);
      if (end <= start) {
        return res.status(400).json({
          error: 'INVALID_WINDOW',
          message: 'Examination endTime must be after startTime.',
        });
      }

      try {
        const [exam] = await db
          .insert(examExams)
          .values({
            title: parsed.data.title,
            description: parsed.data.description,
            subject: parsed.data.subject,
            instructions: parsed.data.instructions,
            durationMinutes: parsed.data.durationMinutes,
            totalMarks: 0,
            passingMarks: parsed.data.passingMarks,
            startTime: start,
            endTime: end,
            status: 'DRAFT',
            createdBy: req.authUser!.userId,
          })
          .returning();

        return res.status(201).json({ exam, servedByInstance: instanceId });
      } catch (error) {
        console.error('[EXAM-SERVICE] create exam failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to create examination.' });
      }
    },
  );

  app.put(
    '/api/exams/:id',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid exam ID required.' });
      }
      const parsed = updateExamSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }

      try {
        const [existing] = await db.select().from(examExams).where(eq(examExams.id, id)).limit(1);
        if (!existing) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
        }

        const startTime = parsed.data.startTime ? new Date(parsed.data.startTime) : existing.startTime;
        const endTime = parsed.data.endTime ? new Date(parsed.data.endTime) : existing.endTime;
        if (endTime <= startTime) {
          return res.status(400).json({
            error: 'INVALID_WINDOW',
            message: 'Examination endTime must be after startTime.',
          });
        }

        const [updated] = await db
          .update(examExams)
          .set({
            title: parsed.data.title ?? existing.title,
            description: parsed.data.description ?? existing.description,
            subject: parsed.data.subject ?? existing.subject,
            instructions: parsed.data.instructions ?? existing.instructions,
            durationMinutes: parsed.data.durationMinutes ?? existing.durationMinutes,
            passingMarks: parsed.data.passingMarks ?? existing.passingMarks,
            startTime,
            endTime,
            updatedAt: new Date(),
          })
          .where(eq(examExams.id, id))
          .returning();

        return res.json({ exam: updated, servedByInstance: instanceId });
      } catch (error) {
        console.error('[EXAM-SERVICE] update exam failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to update examination.' });
      }
    },
  );

  app.patch(
    '/api/exams/:id/publish',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid exam ID required.' });
      }
      const nextStatus = String(req.body?.status || 'PUBLISHED').toUpperCase();
      if (!['DRAFT', 'PUBLISHED', 'ARCHIVED'].includes(nextStatus)) {
        return res.status(400).json({
          error: 'VALIDATION_ERROR',
          message: 'Status must be DRAFT, PUBLISHED, or ARCHIVED.',
        });
      }

      try {
        const [existing] = await db.select().from(examExams).where(eq(examExams.id, id)).limit(1);
        if (!existing) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
        }

        if (nextStatus === 'PUBLISHED') {
          const totalMarks = await recalculateExamTotalMarks(id);
          if (totalMarks <= 0) {
            return res.status(400).json({
              error: 'NO_QUESTIONS',
              message: 'Cannot publish an examination with zero questions.',
            });
          }
          if (existing.passingMarks > totalMarks) {
            return res.status(400).json({
              error: 'INVALID_PASSING_MARKS',
              message: `Passing marks (${existing.passingMarks}) cannot exceed total marks (${totalMarks}).`,
            });
          }
        }

        const [updated] = await db
          .update(examExams)
          .set({ status: nextStatus, updatedAt: new Date() })
          .where(eq(examExams.id, id))
          .returning();

        return res.json({ exam: updated, servedByInstance: instanceId });
      } catch (error) {
        console.error('[EXAM-SERVICE] publish exam failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to update exam status.' });
      }
    },
  );

  app.post(
    '/api/exams/:id/assign-questions',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req: AuthenticatedRequest, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid exam ID required.' });
      }
      const parsed = assignQuestionsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }

      try {
        const [exam] = await db.select().from(examExams).where(eq(examExams.id, id)).limit(1);
        if (!exam) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
        }

        const sourceQuestions = await db
          .select()
          .from(examQuestions)
          .where(inArray(examQuestions.id, parsed.data.questionIds));

        if (sourceQuestions.length === 0) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'No matching source questions found.' });
        }

        const existingCount = (
          await db
            .select({ id: examQuestions.id })
            .from(examQuestions)
            .where(eq(examQuestions.examId, id))
        ).length;

        const inserted = await db
          .insert(examQuestions)
          .values(
            sourceQuestions.map((q, idx) => ({
              examId: id,
              bankId: q.bankId,
              questionText: q.questionText,
              questionType: q.questionType,
              options: q.options,
              correctAnswer: q.correctAnswer,
              marks: q.marks,
              orderIndex: existingCount + idx,
              createdBy: req.authUser!.userId,
            })),
          )
          .returning();

        const totalMarks = await recalculateExamTotalMarks(id);
        return res.status(201).json({
          assignedCount: inserted.length,
          totalMarks,
          questions: inserted.map(toExaminerQuestionDTO),
          servedByInstance: instanceId,
        });
      } catch (error) {
        console.error('[EXAM-SERVICE] assign questions failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to assign questions.' });
      }
    },
  );

  app.delete(
    '/api/exams/:id',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid exam ID required.' });
      }
      try {
        const [deleted] = await db.delete(examExams).where(eq(examExams.id, id)).returning();
        if (!deleted) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
        }
        return res.json({ message: 'Examination deleted.', id });
      } catch (error) {
        console.error('[EXAM-SERVICE] delete exam failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to delete examination.' });
      }
    },
  );

  // --------------------------------------------------------------------------
  // INTERNAL SERVICE-TO-SERVICE ENDPOINTS (Secured by X-Internal-Service-Token)
  // --------------------------------------------------------------------------
  app.get('/internal/exams/:id/student-paper', requireInternalService, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'INVALID_ID', message: 'Invalid exam ID.' });
    }
    try {
      const [exam] = await db.select().from(examExams).where(eq(examExams.id, id)).limit(1);
      if (!exam) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
      }
      const questions = await db
        .select()
        .from(examQuestions)
        .where(eq(examQuestions.examId, id))
        .orderBy(asc(examQuestions.orderIndex), asc(examQuestions.id));

      return res.json({
        exam,
        questions: questions.map(toStudentQuestionDTO),
        servedByInstance: instanceId,
      });
    } catch (error) {
      console.error('[EXAM-SERVICE] internal student-paper failed:', error);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to fetch exam paper.' });
    }
  });

  app.get('/internal/exams/:id/answer-key', requireInternalService, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'INVALID_ID', message: 'Invalid exam ID.' });
    }
    try {
      const [exam] = await db.select().from(examExams).where(eq(examExams.id, id)).limit(1);
      if (!exam) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Examination not found.' });
      }
      const questions = await db
        .select()
        .from(examQuestions)
        .where(eq(examQuestions.examId, id))
        .orderBy(asc(examQuestions.orderIndex), asc(examQuestions.id));

      return res.json({
        exam,
        questions: questions.map(toExaminerQuestionDTO),
        servedByInstance: instanceId,
      });
    } catch (error) {
      console.error('[EXAM-SERVICE] internal answer-key failed:', error);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to fetch answer key.' });
    }
  });

  return app;
}

export async function startExamService(
  port = Number(process.env.EXAM_SERVICE_PORT || 8082),
  instanceId = process.env.SERVICE_INSTANCE_ID || `exam-service-${port}`,
): Promise<{ server: Server; port: number; stop: () => Promise<void> }> {
  const app = createExamServiceApp(instanceId, port);
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '0.0.0.0', async () => {
      try {
        const reg = await registerWithEureka({
          appName: 'EXAM-SERVICE',
          instanceId,
          host: process.env.SERVICE_HOST || '127.0.0.1',
          port,
          metadata: { domain: 'exams-question-banks' },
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

if (process.argv[1] && process.argv[1].endsWith('exam-service/index.ts')) {
  startExamService().then(({ port }) => {
    console.log(`[EXAM-SERVICE] Listening on port ${port}`);
  });
}
