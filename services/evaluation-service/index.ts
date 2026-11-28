import { asc, desc, eq } from 'drizzle-orm';
import express from 'express';
import type { Server } from 'http';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { evaluationQuestionScores, evaluationResults } from '../../src/db/schema.ts';
import { registerWithEureka, sharedLoadBalancer } from '../shared/eureka-client.ts';
import {
  type AuthenticatedRequest,
  formatZodError,
  getInternalServiceSecret,
  requireInternalService,
  requireJwtAuth,
  requireRoles,
} from '../shared/security.ts';

export interface AnswerKeyQuestion {
  id: number;
  questionText: string;
  questionType: 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER' | string;
  correctAnswer: string;
  marks: number;
}

export interface ComputedQuestionScore {
  questionId: number;
  questionText: string;
  questionType: string;
  studentAnswer: string;
  correctAnswer: string;
  maxMarks: number;
  awardedMarks: number;
  isCorrect: boolean;
  needsManualReview: boolean;
}

export interface ComputedEvaluationSummary {
  obtainedMarks: number;
  totalMarks: number;
  passingMarks: number;
  percentage: number;
  resultStatus: 'PASS' | 'FAIL';
  gradingStatus: 'AUTO_GRADED' | 'PENDING_MANUAL_REVIEW';
  questionScores: ComputedQuestionScore[];
}

// Pure deterministic scoring engine (tested directly by unit tests + used by HTTP handler)
export function evaluateSubmissionAnswers(
  questions: AnswerKeyQuestion[],
  answers: Array<{ questionId: number; selectedAnswer: string }>,
  passingMarks: number,
): ComputedEvaluationSummary {
  const answerMap = new Map<number, string>();
  for (const ans of answers) {
    answerMap.set(Number(ans.questionId), String(ans.selectedAnswer ?? '').trim());
  }

  let obtainedMarks = 0;
  let totalMarks = 0;
  let hasManualReview = false;

  const questionScores: ComputedQuestionScore[] = questions.map((q) => {
    const maxMarks = Number(q.marks || 0);
    totalMarks += maxMarks;
    const studentAnswer = answerMap.get(q.id) ?? '';
    const expected = String(q.correctAnswer ?? '').trim();

    if (q.questionType === 'SHORT_ANSWER') {
      hasManualReview = true;
      return {
        questionId: q.id,
        questionText: q.questionText,
        questionType: q.questionType,
        studentAnswer,
        correctAnswer: expected,
        maxMarks,
        awardedMarks: 0,
        isCorrect: false,
        needsManualReview: true,
      };
    }

    const isCorrect =
      q.questionType === 'TRUE_FALSE'
        ? studentAnswer.toLowerCase() === expected.toLowerCase()
        : studentAnswer === expected;

    const awardedMarks = isCorrect ? maxMarks : 0;
    obtainedMarks += awardedMarks;

    return {
      questionId: q.id,
      questionText: q.questionText,
      questionType: q.questionType,
      studentAnswer,
      correctAnswer: expected,
      maxMarks,
      awardedMarks,
      isCorrect,
      needsManualReview: false,
    };
  });

  const percentage =
    totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 10_000) / 100 : 0;
  const resultStatus: 'PASS' | 'FAIL' = obtainedMarks >= passingMarks ? 'PASS' : 'FAIL';
  const gradingStatus = hasManualReview ? 'PENDING_MANUAL_REVIEW' : 'AUTO_GRADED';

  return {
    obtainedMarks,
    totalMarks,
    passingMarks,
    percentage,
    resultStatus,
    gradingStatus,
    questionScores,
  };
}

const evaluateRequestSchema = z.object({
  submissionId: z.coerce.number().int().positive(),
  examId: z.coerce.number().int().positive(),
  examTitle: z.string().min(1),
  studentId: z.coerce.number().int().positive(),
  studentName: z.string().min(1),
  studentEmail: z.string().email(),
  answers: z.array(
    z.object({
      questionId: z.coerce.number().int().positive(),
      selectedAnswer: z.string(),
    }),
  ),
});

const manualGradeSchema = z.object({
  grades: z
    .array(
      z.object({
        questionScoreId: z.coerce.number().int().positive(),
        awardedMarks: z.coerce.number().min(0),
        examinerFeedback: z.string().max(1000).optional(),
      }),
    )
    .min(1),
});

async function fetchAnswerKeyFromExamService(examId: number) {
  const { response } = await sharedLoadBalancer.callService(
    'EXAM-SERVICE',
    `/internal/exams/${examId}/answer-key`,
    {
      method: 'GET',
      headers: {
        'X-Internal-Service-Token': getInternalServiceSecret(),
      },
      maxRetries: 2,
    },
  );
  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody.message || `Exam Service answer-key returned ${response.status}`);
  }
  return (await response.json()) as {
    exam: { id: number; title: string; passingMarks: number; totalMarks: number };
    questions: AnswerKeyQuestion[];
    servedByInstance: string;
  };
}

export function createEvaluationServiceApp(instanceId = 'evaluation-service-1', port = 8084) {
  const app = express();
  app.use(express.json());
  const startedAt = Date.now();

  app.get('/health', (_req, res) => {
    res.json({
      service: 'EVALUATION-SERVICE',
      instanceId,
      port,
      status: 'UP',
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
    });
  });

  app.get('/api/evaluations/instance-info', (_req, res) => {
    res.json({
      service: 'EVALUATION-SERVICE',
      instanceId,
      port,
      timestamp: new Date().toISOString(),
    });
  });

  // INTERNAL: Called by Submission Service via Eureka to evaluate a submission idempotently
  app.post('/internal/evaluate', requireInternalService, async (req, res) => {
    const parsed = evaluateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
    }
    const payload = parsed.data;

    try {
      // Idempotency guarantee: never evaluate the same submission twice
      const [existing] = await db
        .select()
        .from(evaluationResults)
        .where(eq(evaluationResults.submissionId, payload.submissionId))
        .limit(1);

      if (existing) {
        const scores = await db
          .select()
          .from(evaluationQuestionScores)
          .where(eq(evaluationQuestionScores.resultId, existing.id))
          .orderBy(asc(evaluationQuestionScores.id));
        return res.json({
          idempotentHit: true,
          result: { ...existing, questionScores: scores },
          evaluatedByInstance: existing.evaluatedByInstance || instanceId,
        });
      }

      // Retrieve secure answer key from Exam Service via Eureka
      const answerKey = await fetchAnswerKeyFromExamService(payload.examId);
      const computed = evaluateSubmissionAnswers(
        answerKey.questions,
        payload.answers,
        Number(answerKey.exam.passingMarks || 0),
      );

      const saved = await db.transaction(async (tx) => {
        const [resultRow] = await tx
          .insert(evaluationResults)
          .values({
            submissionId: payload.submissionId,
            examId: payload.examId,
            examTitle: payload.examTitle,
            studentId: payload.studentId,
            studentName: payload.studentName,
            studentEmail: payload.studentEmail,
            obtainedMarks: computed.obtainedMarks,
            totalMarks: computed.totalMarks,
            passingMarks: computed.passingMarks,
            percentage: computed.percentage,
            resultStatus: computed.resultStatus,
            gradingStatus: computed.gradingStatus,
            evaluatedByInstance: instanceId,
          })
          .returning();

        const scoreRows =
          computed.questionScores.length > 0
            ? await tx
                .insert(evaluationQuestionScores)
                .values(
                  computed.questionScores.map((s) => ({
                    resultId: resultRow.id,
                    questionId: s.questionId,
                    questionText: s.questionText,
                    questionType: s.questionType,
                    studentAnswer: s.studentAnswer,
                    correctAnswer: s.correctAnswer,
                    maxMarks: s.maxMarks,
                    awardedMarks: s.awardedMarks,
                    isCorrect: s.isCorrect,
                    needsManualReview: s.needsManualReview,
                  })),
                )
                .returning()
            : [];

        return { ...resultRow, questionScores: scoreRows };
      });

      return res.status(201).json({
        idempotentHit: false,
        result: saved,
        evaluatedByInstance: instanceId,
      });
    } catch (error: unknown) {
      const msg = error instanceof Error ? error.message : 'Automated evaluation failed.';
      console.error('[EVALUATION-SERVICE] /internal/evaluate failed:', error);
      return res.status(502).json({ error: 'EVALUATION_ERROR', message: msg });
    }
  });

  // STUDENT: view own results
  app.get(
    '/api/evaluations/my-results',
    requireJwtAuth,
    requireRoles('STUDENT'),
    async (req: AuthenticatedRequest, res) => {
      try {
        const results = await db
          .select()
          .from(evaluationResults)
          .where(eq(evaluationResults.studentId, req.authUser!.userId))
          .orderBy(desc(evaluationResults.evaluatedAt));
        return res.json({ results, servedByInstance: instanceId });
      } catch (error) {
        console.error('[EVALUATION-SERVICE] my-results failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load results.' });
      }
    },
  );

  // Get detailed result by submission ID (Owner Student, Examiner, or Super Admin)
  app.get(
    '/api/evaluations/submission/:submissionId',
    requireJwtAuth,
    async (req: AuthenticatedRequest, res) => {
      const submissionId = Number(req.params.submissionId);
      if (!Number.isInteger(submissionId) || submissionId <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid submission ID required.' });
      }
      try {
        const [result] = await db
          .select()
          .from(evaluationResults)
          .where(eq(evaluationResults.submissionId, submissionId))
          .limit(1);

        if (!result) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Evaluation result not found.' });
        }

        if (req.authUser!.role === 'STUDENT' && result.studentId !== req.authUser!.userId) {
          return res.status(403).json({
            error: 'FORBIDDEN',
            message: 'You cannot view another student’s evaluation result.',
          });
        }

        const scores = await db
          .select()
          .from(evaluationQuestionScores)
          .where(eq(evaluationQuestionScores.resultId, result.id))
          .orderBy(asc(evaluationQuestionScores.id));

        return res.json({
          result: { ...result, questionScores: scores },
          servedByInstance: instanceId,
        });
      } catch (error) {
        console.error('[EVALUATION-SERVICE] by submission failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load evaluation.' });
      }
    },
  );

  // EXAMINER / SUPER_ADMIN: results by exam
  app.get(
    '/api/evaluations/exam/:examId',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      const examId = Number(req.params.examId);
      if (!Number.isInteger(examId) || examId <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid exam ID required.' });
      }
      try {
        const results = await db
          .select()
          .from(evaluationResults)
          .where(eq(evaluationResults.examId, examId))
          .orderBy(desc(evaluationResults.evaluatedAt));
        return res.json({ results, servedByInstance: instanceId });
      } catch (error) {
        console.error('[EVALUATION-SERVICE] by exam failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load exam results.' });
      }
    },
  );

  // EXAMINER / SUPER_ADMIN: all platform evaluation results
  app.get(
    '/api/evaluations',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (_req, res) => {
      try {
        const results = await db
          .select()
          .from(evaluationResults)
          .orderBy(desc(evaluationResults.evaluatedAt));
        return res.json({ results, servedByInstance: instanceId });
      } catch (error) {
        console.error('[EVALUATION-SERVICE] list results failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to load evaluation results.' });
      }
    },
  );

  // EXAMINER / SUPER_ADMIN: manually grade short-answer questions & recalculate total/pass-fail
  app.put(
    '/api/evaluations/:resultId/grade-short-answers',
    requireJwtAuth,
    requireRoles('EXAMINER', 'SUPER_ADMIN'),
    async (req, res) => {
      const resultId = Number(req.params.resultId);
      if (!Number.isInteger(resultId) || resultId <= 0) {
        return res.status(400).json({ error: 'INVALID_ID', message: 'Valid result ID required.' });
      }
      const parsed = manualGradeSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'VALIDATION_ERROR', message: formatZodError(parsed.error) });
      }

      try {
        const [result] = await db
          .select()
          .from(evaluationResults)
          .where(eq(evaluationResults.id, resultId))
          .limit(1);
        if (!result) {
          return res.status(404).json({ error: 'NOT_FOUND', message: 'Evaluation result not found.' });
        }

        const existingScores = await db
          .select()
          .from(evaluationQuestionScores)
          .where(eq(evaluationQuestionScores.resultId, resultId));

        const scoreById = new Map(existingScores.map((s) => [s.id, s]));
        for (const grade of parsed.data.grades) {
          const target = scoreById.get(grade.questionScoreId);
          if (!target) {
            return res.status(400).json({
              error: 'INVALID_SCORE_ID',
              message: `Question score ${grade.questionScoreId} does not belong to result ${resultId}.`,
            });
          }
          if (grade.awardedMarks > target.maxMarks) {
            return res.status(400).json({
              error: 'MARKS_EXCEED_MAX',
              message: `Awarded marks (${grade.awardedMarks}) cannot exceed max marks (${target.maxMarks}).`,
            });
          }
        }

        const updated = await db.transaction(async (tx) => {
          for (const grade of parsed.data.grades) {
            const target = scoreById.get(grade.questionScoreId)!;
            await tx
              .update(evaluationQuestionScores)
              .set({
                awardedMarks: grade.awardedMarks,
                isCorrect: grade.awardedMarks >= target.maxMarks * 0.5 && grade.awardedMarks > 0,
                needsManualReview: false,
                examinerFeedback: grade.examinerFeedback ?? null,
              })
              .where(eq(evaluationQuestionScores.id, grade.questionScoreId));
          }

          const refreshedScores = await tx
            .select()
            .from(evaluationQuestionScores)
            .where(eq(evaluationQuestionScores.resultId, resultId))
            .orderBy(asc(evaluationQuestionScores.id));

          const obtainedMarks = refreshedScores.reduce((acc, s) => acc + Number(s.awardedMarks || 0), 0);
          const totalMarks = refreshedScores.reduce((acc, s) => acc + Number(s.maxMarks || 0), 0);
          const percentage =
            totalMarks > 0 ? Math.round((obtainedMarks / totalMarks) * 10_000) / 100 : 0;
          const resultStatus = obtainedMarks >= result.passingMarks ? 'PASS' : 'FAIL';
          const remainingManual = refreshedScores.some((s) => s.needsManualReview);

          const [updatedResult] = await tx
            .update(evaluationResults)
            .set({
              obtainedMarks,
              totalMarks,
              percentage,
              resultStatus,
              gradingStatus: remainingManual ? 'PENDING_MANUAL_REVIEW' : 'FINALIZED',
            })
            .where(eq(evaluationResults.id, resultId))
            .returning();

          return { ...updatedResult, questionScores: refreshedScores };
        });

        return res.json({
          message: 'Manual grading saved and score recalculated.',
          result: updated,
          servedByInstance: instanceId,
        });
      } catch (error) {
        console.error('[EVALUATION-SERVICE] manual grading failed:', error);
        return res.status(500).json({ error: 'INTERNAL_ERROR', message: 'Failed to save manual grades.' });
      }
    },
  );

  return app;
}

export async function startEvaluationService(
  port = Number(process.env.EVALUATION_SERVICE_PORT || 8084),
  instanceId = process.env.SERVICE_INSTANCE_ID || `evaluation-service-${port}`,
): Promise<{ server: Server; port: number; stop: () => Promise<void> }> {
  const app = createEvaluationServiceApp(instanceId, port);
  return new Promise((resolve, reject) => {
    const server = app.listen(port, '0.0.0.0', async () => {
      try {
        const reg = await registerWithEureka({
          appName: 'EVALUATION-SERVICE',
          instanceId,
          host: process.env.SERVICE_HOST || '127.0.0.1',
          port,
          metadata: { domain: 'automated-evaluation' },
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

if (process.argv[1] && process.argv[1].endsWith('evaluation-service/index.ts')) {
  startEvaluationService().then(({ port }) => {
    console.log(`[EVALUATION-SERVICE] Listening on port ${port}`);
  });
}
