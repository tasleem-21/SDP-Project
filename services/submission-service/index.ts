import { and, desc, eq } from 'drizzle-orm';
import express from 'express';
import type { Server } from 'http';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { submissionAnswers, submissionAttempts } from '../../src/db/schema.ts';
import { registerWithEureka, sharedLoadBalancer } from '../shared/eureka-client.ts';
import {
  type AuthenticatedRequest,
  formatZodError,
  getInternalServiceSecret,
  requireJwtAuth,
  requireRoles,
} from '../shared/security.ts';

const startExamSchema = z.object({
  examId: z.coerce.number().int().positive('Valid examId is required'),
});

const saveAnswersSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.coerce.number().int().positive(),
        selectedAnswer: z.string().max(4000),
      }),
    )
    .min(1, 'At least one answer is required'),
});

const submitExamSchema = z.object({
  answers: z
    .array(
      z.object({
        questionId: z.coerce.number().int().positive(),
        selectedAnswer: z.string().max(4000),
      }),
    )
    .optional(),
});

interface ExamPaperResponse {
  exam: {
    id: number;
    title: string;
    subject: string;
    durationMinutes: number;
    totalMarks: number;
    passingMarks: number;
    startTime: string;
    endTime: string;
    status: string;
    instructions: string;
  };
  questions: Array<{
    id: number;
    questionText: string;
    questionType: string;
    options: string[];
    marks: number;
    orderIndex: number;
  }>;
  servedByInstance: string;
}

const DEADLINE_GRACE_MS = 15_000;

export function isWithinSubmissionDeadline(expiresAt: Date, now = new Date()): boolean {
  return now.getTime() <= expiresAt.getTime() + DEADLINE_GRACE_MS;
}

async function fetchStudentPaperFromExamService(examId: number): Promise<ExamPaperResponse> {
  const { response } = await sharedLoadBalancer.callService(
    'EXAM-SERVICE',
    `/internal/exams/${examId}/student-paper`,
    {
      method: 'GET',
      headers: {
        'X-Internal-Service-Token': getInternalServiceSecret(),
      },
    },
  );
  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody.message || `Exam Service returned ${response.status}`);
  }
  return (await response.json()) as ExamPaperResponse;
}

async function triggerEvaluationService(payload: {
  submissionId: number;
  examId: number;
  examTitle: string;
  studentId: number;
  studentName: string;
  studentEmail: string;
  answers: Array<{ questionId: number; selectedAnswer: string }>;
}) {
  const { response, instance } = await sharedLoadBalancer.callService(
    'EVALUATION-SERVICE',
    '/internal/evaluate',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Internal-Service-Token': getInternalServiceSecret(),
      },
      body: JSON.stringify(payload),
      maxRetries: 2,
      timeoutMs: 15_000,
    },
  );

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.message || `Evaluation Service failed (${response.status})`);
  }
  return { evaluation: data.result, evaluatedByInstance: data.evaluatedByInstance || instance.instanceId };
}

export function createSubmissionServiceApp(instanceId = 'submission-service-1', port = 8083) {
  const app = express();
  app.use(express.json());
  const startedAt = Date.now();

  app.get('/health', (_req, res) => {
    res.json({
      service: 'SUBMISSION-SERVICE',
      instanceId,
      port,
      status: 'UP',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/submissions/instance-info', (_req, res) => {
    res.json({
      service: 'SUBMISSION-SERVICE',
      instanceId,
      port,
      timestamp: new Date().toISOString(),
    });
  });

  // STUDENT: list own submissions
  app.get(
    '/api/submissions/my',
    requireJwtAuth,
    requireRoles('STUDENT'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const attempts = await db
          .select()
          .from(submissionAttempts)
          .where(eq(submissionAttempts.studentId, req.authUser!.userId))
          .orderBy(desc(submissionAttempts.startedAt));
        return res.json({ submissions: attempts, servedByInstance: instanceId });
      } catch (error) {
        console.error('[SUBMISSION-SERVICE] /my failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load your submissions.' });
      }
    },
  );

  // EXAMINER / SUPER_ADMIN: list all submissions (optional ?examId=)
  app.get(
    '/api/submissions',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      try {
        const examId = req.query.examId ? Number(req.query.examId) : null;
        const rows =
          examId && Number.isInteger(examId)
            ? await db
                .select()
                .from(submissionAttempts)
                .where(eq(submissionAttempts.examId, examId))
                .orderBy(desc(submissionAttempts.startedAt))
            : await db
                .select()
                .from(submissionAttempts)
                .orderBy(desc(submissionAttempts.startedAt));
        return res.json({ submissions: rows, servedByInstance: instanceId });
      } catch (error) {
        console.error('[SUBMISSION-SERVICE] list submissions failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load submissions.' });
      }
    },
  );

  // STUDENT: start or resume an exam attempt
  app.post(
    '/api/submissions/start',
    requireJwtAuth,
    requireRoles('STUDENT'),
    async (req: AuthenticatedRequest, res) => {
      const parsed = startExamSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }
      const { examId } = parsed.data;
      const student = req.authUser!;

      try {
        // Inter-service REST call to EXAM-SERVICE via Eureka
        const paper = await fetchStudentPaperFromExamService(examId);
        const exam = paper.exam;

        if (exam.status !== 'PUBLISHED') {
          return res.status(400).json({
            error: 'EXAM_UNPUBLISHED',
            message: 'Cannot start an unpublished examination.',
          });
        }

        const now = new Date();
        const startTime = new Date(exam.startTime);
        const endTime = new Date(exam.endTime);
        if (now < startTime) {
          return res.status(400).json({
            error: 'EXAM_NOT_STARTED',
            message: `Examination is not open yet. Starts at ${startTime.toISOString()}.`,
          });
        }
        if (now > endTime) {
          return res.status(400).json({
            error: 'EXAM_CLOSED',
            message: 'This examination window has already closed.',
          });
        }

        // Check existing attempt for (examId, studentId)
        const [existing] = await db
          .select()
          .from(submissionAttempts)
          .where(
            and(
              eq(submissionAttempts.examId, examId),
              eq(submissionAttempts.studentId, student.userId),
            ),
          )
          .limit(1);

        if (existing) {
          if (existing.status === 'SUBMITTED') {
            return res.status(409).json({
              error: 'DUPLICATE_SUBMISSION',
              message: 'You have already submitted this examination.',
              attemptId: existing.id,
            });
          }

          if (existing.status === 'EXPIRED' || !isWithinSubmissionDeadline(existing.expiresAt, now)) {
            if (existing.status !== 'EXPIRED') {
              await db
                .update(submissionAttempts)
                .set({ status: 'EXPIRED' })
                .where(eq(submissionAttempts.id, existing.id));
            }
            return res.status(400).json({
              error: 'ATTEMPT_EXPIRED',
              message: 'Your examination time limit has expired.',
            });
          }

          // Resume active attempt
          const savedAnswers = await db
            .select()
            .from(submissionAnswers)
            .where(eq(submissionAnswers.attemptId, existing.id));

          return res.json({
            resumed: true,
            attempt: existing,
            exam,
            questions: paper.questions,
            savedAnswers,
            remainingSeconds: Math.max(
              0,
              Math.floor((existing.expiresAt.getTime() - now.getTime()) / 1000),
            ),
            examServiceInstance: paper.servedByInstance,
            servedByInstance: instanceId,
          });
        }

        // Create new controlled attempt with backend-calculated deadline
        const durationEnd = new Date(now.getTime() + exam.durationMinutes * 60_000);
        const expiresAt = durationEnd < endTime ? durationEnd : endTime;

        const [created] = await db
          .insert(submissionAttempts)
          .values({
            examId: exam.id,
            examTitle: exam.title,
            studentId: student.userId,
            studentName: student.fullName,
            studentEmail: student.email,
            status: 'IN_PROGRESS',
            evaluationStatus: 'PENDING',
            startedAt: now,
            expiresAt,
            servedByInstance: instanceId,
          })
          .returning();

        return res.status(201).json({
          resumed: false,
          attempt: created,
          exam,
          questions: paper.questions,
          savedAnswers: [],
          remainingSeconds: Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000)),
          examServiceInstance: paper.servedByInstance,
          servedByInstance: instanceId,
        });
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Failed to start examination.';
        console.error('[SUBMISSION-SERVICE] start failed:', error);
        return res.status(502).json({ error: 'START_FAILED', message: msg });
      }
    },
  );

  // Get attempt details (Student owner or Examiner / Super Admin)
  app.get('/api/submissions/:attemptId', requireJwtAuth, async (req: AuthenticatedRequest, res) => {
    const attemptId = Number(req.params.attemptId);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      return res.status(400).json({ error: 'INVALID_ID', message: 'Valid attempt ID required.' });
    }

    try {
      const [attempt] = await db
        .select()
        .from(submissionAttempts)
        .where(eq(submissionAttempts.id, attemptId))
        .limit(1);

      if (!attempt) {
        return res.status(404).json({ error: 'NOT_FOUND', message: 'Submission attempt not found.' });
      }

      if (req.authUser!.role === 'STUDENT' && attempt.studentId !== req.authUser!.userId) {
        return res.status(403).json({
          error: 'FORBIDDEN',
          message: 'You cannot access another student’s examination attempt.',
        });
      }

      const savedAnswers = await db
        .select()
        .from(submissionAnswers)
        .where(eq(submissionAnswers.attemptId, attemptId));

      let paper: ExamPaperResponse | null = null;
      if (attempt.status === 'IN_PROGRESS') {
        paper = await fetchStudentPaperFromExamService(attempt.examId);
      }

      return res.json({
        attempt,
        savedAnswers,
        exam: paper?.exam || null,
        questions: paper?.questions || [],
        remainingSeconds:
          attempt.status === 'IN_PROGRESS'
            ? Math.max(0, Math.floor((attempt.expiresAt.getTime() - Date.now()) / 1000))
            : 0,
        servedByInstance: instanceId,
      });
    } catch (error) {
      console.error('[SUBMISSION-SERVICE] get attempt failed:', error);
      return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load submission.' });
    }
  });

  // STUDENT: save or update answers during an active attempt
  app.put(
    '/api/submissions/:attemptId/answers',
    requireJwtAuth,
    requireRoles('STUDENT'),
    async (req: AuthenticatedRequest, res) => {
      const attemptId = Number(req.params.attemptId);
      if (!Number.isInteger(attemptId) || attemptId <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid attempt ID required.' });
      }
      const parsed = saveAnswersSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }

      try {
        const [attempt] = await db
          .select()
          .from(submissionAttempts)
          .where(eq(submissionAttempts.id, attemptId))
          .limit(1);

        if (!attempt) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Attempt not found.' });
        }
        if (attempt.studentId !== req.authUser!.userId) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not your examination attempt.' });
        }
        if (attempt.status !== 'IN_PROGRESS') {
          return res.status(409).json({
            error: 'ATTEMPT_CLOSED',
            message: 'Answers cannot be modified after submission or expiration.',
          });
        }
        if (!isWithinSubmissionDeadline(attempt.expiresAt)) {
          await db
            .update(submissionAttempts)
            .set({ status: 'EXPIRED' })
            .where(eq(submissionAttempts.id, attemptId));
          return res.status(400).json({
            error: 'DEADLINE_EXCEEDED',
            message: 'Examination time limit has expired. Answers can no longer be saved.',
          });
        }

        const saved = await db.transaction(async (tx) => {
          const results = [];
          for (const item of parsed.data.answers) {
            const [row] = await tx
              .insert(submissionAnswers)
              .values({
                attemptId,
                questionId: item.questionId,
                selectedAnswer: item.selectedAnswer,
                savedAt: new Date(),
              })
              .onConflictDoUpdate({
                target: [submissionAnswers.attemptId, submissionAnswers.questionId],
                set: {
                  selectedAnswer: item.selectedAnswer,
                  savedAt: new Date(),
                },
              })
              .returning();
            results.push(row);
          }
          return results;
        });

        return res.json({
          message: 'Answers saved.',
          savedCount: saved.length,
          answers: saved,
          servedByInstance: instanceId,
        });
      } catch (error) {
        console.error('[SUBMISSION-SERVICE] save answers failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to save answers.' });
      }
    },
  );

  // STUDENT: finalize submission & trigger automated Evaluation Service
  app.post(
    '/api/submissions/:attemptId/submit',
    requireJwtAuth,
    requireRoles('STUDENT'),
    async (req: AuthenticatedRequest, res) => {
      const attemptId = Number(req.params.attemptId);
      if (!Number.isInteger(attemptId) || attemptId <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid attempt ID required.' });
      }
      const parsed = submitExamSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }

      try {
        const [attempt] = await db
          .select()
          .from(submissionAttempts)
          .where(eq(submissionAttempts.id, attemptId))
          .limit(1);

        if (!attempt) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Attempt not found.' });
        }
        if (attempt.studentId !== req.authUser!.userId) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Not your examination attempt.' });
        }
        if (attempt.status === 'SUBMITTED') {
          return res.status(409).json({
            error: 'DUPLICATE_SUBMISSION',
            message: 'This examination has already been submitted.',
          });
        }
        if (attempt.status === 'EXPIRED' || !isWithinSubmissionDeadline(attempt.expiresAt)) {
          await db
            .update(submissionAttempts)
            .set({ status: 'EXPIRED' })
            .where(eq(submissionAttempts.id, attemptId));
          return res.status(400).json({
            error: 'DEADLINE_EXCEEDED',
            message: 'Submission rejected: examination deadline has passed.',
          });
        }

        // Persist any final answers and atomically transition attempt to SUBMITTED
        const { updatedAttempt, allAnswers } = await db.transaction(async (tx) => {
          if (parsed.data.answers && parsed.data.answers.length > 0) {
            for (const item of parsed.data.answers) {
              await tx
                .insert(submissionAnswers)
                .values({
                  attemptId,
                  questionId: item.questionId,
                  selectedAnswer: item.selectedAnswer,
                  savedAt: new Date(),
                })
                .onConflictDoUpdate({
                  target: [submissionAnswers.attemptId, submissionAnswers.questionId],
                  set: {
                    selectedAnswer: item.selectedAnswer,
                    savedAt: new Date(),
                  },
                });
            }
          }

          const [locked] = await tx
            .update(submissionAttempts)
            .set({
              status: 'SUBMITTED',
              submittedAt: new Date(),
              evaluationStatus: 'PENDING',
            })
            .where(
              and(
                eq(submissionAttempts.id, attemptId),
                eq(submissionAttempts.status, 'IN_PROGRESS'),
              ),
            )
            .returning();

          if (!locked) {
            throw new Error('CONCURRENT_SUBMISSION');
          }

          const answers = await tx
            .select()
            .from(submissionAnswers)
            .where(eq(submissionAnswers.attemptId, attemptId));

          return { updatedAttempt: locked, allAnswers: answers };
        });

        // Inter-service REST call: Submission Service -> Evaluation Service via Eureka
        try {
          const { evaluation, evaluatedByInstance } = await triggerEvaluationService({
            submissionId: updatedAttempt.id,
            examId: updatedAttempt.examId,
            examTitle: updatedAttempt.examTitle,
            studentId: updatedAttempt.studentId,
            studentName: updatedAttempt.studentName,
            studentEmail: updatedAttempt.studentEmail,
            answers: allAnswers.map((a) => ({
              questionId: a.questionId,
              selectedAnswer: a.selectedAnswer,
            })),
          });

          const [finalAttempt] = await db
            .update(submissionAttempts)
            .set({ evaluationStatus: 'EVALUATED' })
            .where(eq(submissionAttempts.id, attemptId))
            .returning();

          return res.status(200).json({
            message: 'Examination submitted and evaluated successfully.',
            submission: finalAttempt,
            evaluation,
            evaluatedByInstance,
            servedByInstance: instanceId,
          });
        } catch (evalErr: unknown) {
          await db
            .update(submissionAttempts)
            .set({ evaluationStatus: 'FAILED' })
            .where(eq(submissionAttempts.id, attemptId));
          const evalMsg =
            evalErr instanceof Error ? evalErr.message : 'Automated evaluation service failed.';
          return res.status(502).json({
            error: 'EVALUATION_FAILED',
            message: `Submission recorded, but automated evaluation failed: ${evalMsg}`,
            submissionId: updatedAttempt.id,
          });
        }
      } catch (error: unknown) {
        if (error instanceof Error && error.message === 'CONCURRENT_SUBMISSION') {
          return res.status(409).json({
            error: 'DUPLICATE_SUBMISSION',
            message: 'This examination was already submitted.',
          });
        }
        console.error('[SUBMISSION-SERVICE] submit failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to submit examination.' });
      }
    },
  );

  // Retry evaluation idempotently if initial Evaluation Service call failed
  app.post(
    '/api/submissions/:attemptId/retry-evaluation',
    requireJwtAuth,
    async (req: AuthenticatedRequest, res) => {
      const attemptId = Number(req.params.attemptId);
      if (!Number.isInteger(attemptId) || attemptId <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid attempt ID required.' });
      }
      try {
        const [attempt] = await db
          .select()
          .from(submissionAttempts)
          .where(eq(submissionAttempts.id, attemptId))
          .limit(1);
        if (!attempt) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Attempt not found.' });
        }
        if (req.authUser!.role === 'STUDENT' && attempt.studentId !== req.authUser!.userId) {
          return res.status(403).json({ error: 'FORBIDDEN', message: 'Access denied.' });
        }
        if (attempt.status !== 'SUBMITTED') {
          return res.status(400).json({
            error: 'NOT_SUBMITTED',
            message: 'Only submitted attempts can be evaluated.',
          });
        }

        const allAnswers = await db
          .select()
          .from(submissionAnswers)
          .where(eq(submissionAnswers.attemptId, attemptId));

        const { evaluation, evaluatedByInstance } = await triggerEvaluationService({
          submissionId: attempt.id,
          examId: attempt.examId,
          examTitle: attempt.examTitle,
          studentId: attempt.studentId,
          studentName: attempt.studentName,
          studentEmail: attempt.studentEmail,
          answers: allAnswers.map((a) => ({
            questionId: a.questionId,
            selectedAnswer: a.selectedAnswer,
          })),
        });

        const [updated] = await db
          .update(submissionAttempts)
          .set({ evaluationStatus: 'EVALUATED' })
          .where(eq(submissionAttempts.id, attemptId))
          .returning();

        return res.json({
          message: 'Evaluation completed.',
          submission: updated,
          evaluation,
          evaluatedByInstance,
        });
      } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Retry evaluation failed.';
        return res.status(502).json({ error: 'EVALUATION_FAILED', message: msg });
      }
    },
  );

  return app;
}

export async function startSubmissionService(
  port = Number(process.env.SUBMISSION_SERVICE_PORT || 8083),
  instanceId = process.env.SERVICE_INSTANCE_ID || `submission-service-${port}`,
): Promise<{ server: Server; port: number; stop: () => Promise<void> }> {
  const app = createSubmissionServiceApp(instanceId, port);
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '0.0.0.0', async () => {
      try {
        const reg = await registerWithEureka({
          appName: 'SUBMISSION-SERVICE',
          instanceId,
          host: process.env.SERVICE_HOST || '127.0.0.1',
          port,
          metadata: { domain: 'attempts-answers' },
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

if (process.argv[1] && process.argv[1].endsWith('submission-service/index.ts')) {
  startSubmissionService().then(({ port }) => {
    console.log(`[SUBMISSION-SERVICE] Listening on port ${port}`);
  });
}
