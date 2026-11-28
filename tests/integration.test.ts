import 'dotenv/config';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { eq, inArray } from 'drizzle-orm';
import express from 'express';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiGatewayRouter } from '../services/api-gateway/index.ts';
import { startAuthService } from '../services/auth-service/index.ts';
import { startEurekaServer } from '../services/eureka-server/index.ts';
import { startEvaluationService } from '../services/evaluation-service/index.ts';
import { startExamService } from '../services/exam-service/index.ts';
import { signJwt } from '../services/shared/security.ts';
import { startSubmissionService } from '../services/submission-service/index.ts';
import { db } from '../src/db/index.ts';
import {
  authUsers,
  evaluationResults,
  examExams,
  examQuestionBanks,
  submissionAttempts,
} from '../src/db/schema.ts';

describe('EduAssess Global End-to-End Microservices Integration Tests', () => {
  const stopFns: Array<() => Promise<void>> = [];
  let gatewayServer: Server;
  let gatewayUrl = '';

  const testTag = crypto.randomBytes(4).toString('hex');
  const createdUserIds: number[] = [];
  const createdExamIds: number[] = [];
  const createdBankIds: number[] = [];
  const createdAttemptIds: number[] = [];

  let superAdminToken = '';
  let examinerToken = '';
  let studentToken = '';

  beforeAll(async () => {
    // Use isolated ports so tests never collide with dev server on 3000/8761
    const eurekaPort = 18761;
    process.env.EUREKA_URL = `http://127.0.0.1:${eurekaPort}`;

    const eureka = await startEurekaServer(eurekaPort);
    stopFns.push(eureka.stop);

    const services = await Promise.all([
      startAuthService(18081, 'test-auth-1'),
      startExamService(18082, 'test-exam-1'),
      startExamService(18092, 'test-exam-2'),
      startSubmissionService(18083, 'test-sub-1'),
      startEvaluationService(18084, 'test-eval-1'),
      startEvaluationService(18094, 'test-eval-2'),
    ]);
    services.forEach((s) => stopFns.push(s.stop));

    const gwApp = express();
    gwApp.use('/api', createApiGatewayRouter());
    await new Promise<void>((resolve) => {
      gatewayServer = gwApp.listen(0, '127.0.0.1', () => {
        const addr = gatewayServer.address();
        const port = typeof addr === 'object' && addr ? addr.port : 13000;
        gatewayUrl = `http://127.0.0.1:${port}/api`;
        resolve();
      });
    });

    // Seed an isolated Super Admin test user directly for RBAC testing
    const hash = await bcrypt.hash('SuperAdmin#2026!', 10);
    const [admin] = await db
      .insert(authUsers)
      .values({
        uid: `test-admin-${testTag}`,
        email: `admin-${testTag}@eduassess.test`,
        fullName: 'Test Super Admin',
        passwordHash: hash,
        role: 'SUPER_ADMIN',
        department: 'QA',
        isActive: true,
      })
      .returning();
    createdUserIds.push(admin.id);
    superAdminToken = signJwt({
      userId: admin.id,
      uid: admin.uid,
      email: admin.email,
      fullName: admin.fullName,
      role: 'SUPER_ADMIN',
    }).token;
  }, 30_000);

  afterAll(async () => {
    // Clean up all test rows from PostgreSQL
    if (createdAttemptIds.length > 0) {
      await db
        .delete(evaluationResults)
        .where(inArray(evaluationResults.submissionId, createdAttemptIds));
      await db.delete(submissionAttempts).where(inArray(submissionAttempts.id, createdAttemptIds));
    }
    if (createdExamIds.length > 0) {
      await db.delete(examExams).where(inArray(examExams.id, createdExamIds));
    }
    if (createdBankIds.length > 0) {
      await db.delete(examQuestionBanks).where(inArray(examQuestionBanks.id, createdBankIds));
    }
    if (createdUserIds.length > 0) {
      await db.delete(authUsers).where(inArray(authUsers.id, createdUserIds));
    }

    if (gatewayServer) {
      await new Promise<void>((resolve) => gatewayServer.close(() => resolve()));
    }
    for (const stop of stopFns.reverse()) {
      await stop();
    }
  });

  it('registers all microservices with Eureka and distributes requests via Round-Robin Load Balancer', async () => {
    const regRes = await fetch(`${gatewayUrl}/gateway/registry`, {
      headers: { Authorization: `Bearer ${superAdminToken}` },
    });
    expect(regRes.status).toBe(200);
    const regData = await regRes.json();
    const appNames = regData.eureka.applications.map((a: { name: string }) => a.name);
    expect(appNames).toContain('AUTH-SERVICE');
    expect(appNames).toContain('EXAM-SERVICE');
    expect(appNames).toContain('SUBMISSION-SERVICE');
    expect(appNames).toContain('EVALUATION-SERVICE');

    // Run live load-balance probe across 2 EXAM-SERVICE instances
    const probeRes = await fetch(`${gatewayUrl}/gateway/load-balance-probe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superAdminToken}`,
      },
      body: JSON.stringify({ serviceName: 'EXAM-SERVICE', count: 4 }),
    });
    expect(probeRes.status).toBe(200);
    const probeData = await probeRes.json();
    expect(probeData.distribution['test-exam-1']).toBe(2);
    expect(probeData.distribution['test-exam-2']).toBe(2);
  });

  it('blocks unauthenticated requests at API Gateway with 401', async () => {
    const res = await fetch(`${gatewayUrl}/exams`);
    expect(res.status).toBe(401);
  });

  it('executes full end-to-end SOA workflow: Admin -> Examiner -> Student -> Submission -> Evaluation -> Manual Grade', async () => {
    // 1. Super Admin creates Examiner account
    const createExaminerRes = await fetch(`${gatewayUrl}/auth/examiners`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${superAdminToken}`,
      },
      body: JSON.stringify({
        fullName: 'Dr. Test Examiner',
        email: `examiner-${testTag}@eduassess.test`,
        password: 'ExaminerPass#2026',
        department: 'Microservices',
      }),
    });
    expect(createExaminerRes.status).toBe(201);
    const createdExaminer = await createExaminerRes.json();
    createdUserIds.push(createdExaminer.examiner.id);

    // 2. Examiner logs in through Auth Service via Gateway
    const examinerLoginRes = await fetch(`${gatewayUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `examiner-${testTag}@eduassess.test`,
        password: 'ExaminerPass#2026',
      }),
    });
    expect(examinerLoginRes.status).toBe(200);
    const examinerAuth = await examinerLoginRes.json();
    examinerToken = examinerAuth.accessToken;
    expect(examinerAuth.user.role).toBe('EXAMINER');

    // Negative RBAC test: Examiner cannot access Super Admin users list
    const forbiddenUsersRes = await fetch(`${gatewayUrl}/auth/users`, {
      headers: { Authorization: `Bearer ${examinerToken}` },
    });
    expect(forbiddenUsersRes.status).toBe(403);

    // 3. Student self-registers through Auth Service
    const studentRegRes = await fetch(`${gatewayUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Test Student',
        email: `student-${testTag}@eduassess.test`,
        password: 'StudentPass#2026',
        department: 'CSE',
      }),
    });
    expect(studentRegRes.status).toBe(201);
    const studentAuth = await studentRegRes.json();
    createdUserIds.push(studentAuth.user.id);
    studentToken = studentAuth.accessToken;

    // Negative RBAC test: Student cannot create exams
    const forbiddenExamRes = await fetch(`${gatewayUrl}/exams`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({
        title: 'Unauthorized Exam',
        subject: 'Hack',
        durationMinutes: 10,
        passingMarks: 5,
        startTime: new Date(Date.now() - 60_000).toISOString(),
        endTime: new Date(Date.now() + 3600_000).toISOString(),
      }),
    });
    expect(forbiddenExamRes.status).toBe(403);

    // 4. Examiner creates Question Bank & Exam
    const bankRes = await fetch(`${gatewayUrl}/exams/banks`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({
        name: `SOA Bank ${testTag}`,
        subject: 'SOA Microservices',
      }),
    });
    expect(bankRes.status).toBe(201);
    const bankData = await bankRes.json();
    createdBankIds.push(bankData.bank.id);

    const examRes = await fetch(`${gatewayUrl}/exams`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({
        title: `Integration Exam ${testTag}`,
        subject: '24SDCS03A',
        durationMinutes: 30,
        passingMarks: 12,
        startTime: new Date(Date.now() - 300_000).toISOString(),
        endTime: new Date(Date.now() + 3600_000).toISOString(),
      }),
    });
    expect(examRes.status).toBe(201);
    const examData = await examRes.json();
    const examId = examData.exam.id;
    createdExamIds.push(examId);

    // 5. Examiner adds MCQ, True/False, and Short Answer questions
    const q1Res = await fetch(`${gatewayUrl}/exams/questions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({
        examId,
        bankId: bankData.bank.id,
        questionText: 'Which service handles dynamic service registration?',
        questionType: 'MCQ',
        options: ['Eureka Server', 'Redis Cache', 'Nginx', 'Kafka'],
        correctAnswer: 'Eureka Server',
        marks: 10,
      }),
    });
    expect(q1Res.status).toBe(201);
    const q1 = (await q1Res.json()).question;

    const q2Res = await fetch(`${gatewayUrl}/exams/questions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({
        examId,
        questionText: 'API Gateway routes traffic using lb:// service URIs.',
        questionType: 'TRUE_FALSE',
        correctAnswer: 'True',
        marks: 5,
      }),
    });
    expect(q2Res.status).toBe(201);
    const q2 = (await q2Res.json()).question;

    const q3Res = await fetch(`${gatewayUrl}/exams/questions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({
        examId,
        questionText: 'Why must correct answers be omitted from student DTOs?',
        questionType: 'SHORT_ANSWER',
        correctAnswer: 'To prevent students from inspecting answers in network responses.',
        marks: 5,
      }),
    });
    expect(q3Res.status).toBe(201);
    const q3 = (await q3Res.json()).question;

    // Publish exam
    const pubRes = await fetch(`${gatewayUrl}/exams/${examId}/publish`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${examinerToken}`,
      },
      body: JSON.stringify({ status: 'PUBLISHED' }),
    });
    expect(pubRes.status).toBe(200);

    // 6. CRITICAL SECURITY CHECK: Student fetches exam and must NOT see correctAnswer
    const studentExamRes = await fetch(`${gatewayUrl}/exams/${examId}`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    expect(studentExamRes.status).toBe(200);
    const studentExamData = await studentExamRes.json();
    expect(studentExamData.questions.length).toBe(3);
    for (const q of studentExamData.questions) {
      expect(q.correctAnswer).toBeUndefined();
    }

    // 7. Student starts exam via Submission Service
    const startRes = await fetch(`${gatewayUrl}/submissions/start`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({ examId }),
    });
    expect(startRes.status).toBe(201);
    const startData = await startRes.json();
    const attemptId = startData.attempt.id;
    createdAttemptIds.push(attemptId);

    // 8. Student saves answers
    const saveRes = await fetch(`${gatewayUrl}/submissions/${attemptId}/answers`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({
        answers: [
          { questionId: q1.id, selectedAnswer: 'Eureka Server' },
          { questionId: q2.id, selectedAnswer: 'True' },
          { questionId: q3.id, selectedAnswer: 'Prevents cheating via browser devtools.' },
        ],
      }),
    });
    expect(saveRes.status).toBe(200);

    // 9. Student submits exam -> triggers Submission Service -> Evaluation Service -> Exam Service answer key
    const submitRes = await fetch(`${gatewayUrl}/submissions/${attemptId}/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({}),
    });
    expect(submitRes.status).toBe(200);
    const submitData = await submitRes.json();
    expect(submitData.submission.status).toBe('SUBMITTED');
    expect(submitData.submission.evaluationStatus).toBe('EVALUATED');
    expect(submitData.evaluation.obtainedMarks).toBe(15);
    expect(submitData.evaluation.totalMarks).toBe(20);
    expect(submitData.evaluation.resultStatus).toBe('PASS');
    expect(submitData.evaluation.gradingStatus).toBe('PENDING_MANUAL_REVIEW');

    // 10. Negative test: duplicate submission blocked with 409
    const dupRes = await fetch(`${gatewayUrl}/submissions/${attemptId}/submit`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({}),
    });
    expect(dupRes.status).toBe(409);

    // Negative test: modifying answers after submission blocked with 409
    const lateEditRes = await fetch(`${gatewayUrl}/submissions/${attemptId}/answers`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${studentToken}`,
      },
      body: JSON.stringify({
        answers: [{ questionId: q1.id, selectedAnswer: 'Kafka' }],
      }),
    });
    expect(lateEditRes.status).toBe(409);

    // 11. Examiner manually grades the Short Answer question
    const shortScore = submitData.evaluation.questionScores.find(
      (s: { questionType: string }) => s.questionType === 'SHORT_ANSWER',
    );
    expect(shortScore).toBeDefined();

    const gradeRes = await fetch(
      `${gatewayUrl}/evaluations/${submitData.evaluation.id}/grade-short-answers`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${examinerToken}`,
        },
        body: JSON.stringify({
          grades: [
            {
              questionScoreId: shortScore.id,
              awardedMarks: 5,
              examinerFeedback: 'Clear and accurate security rationale.',
            },
          ],
        }),
      },
    );
    expect(gradeRes.status).toBe(200);
    const gradedData = await gradeRes.json();
    expect(gradedData.result.obtainedMarks).toBe(20);
    expect(gradedData.result.percentage).toBe(100);
    expect(gradedData.result.gradingStatus).toBe('FINALIZED');

    // 12. Student retrieves finalized result
    const myResultsRes = await fetch(`${gatewayUrl}/evaluations/my-results`, {
      headers: { Authorization: `Bearer ${studentToken}` },
    });
    expect(myResultsRes.status).toBe(200);
    const myResultsData = await myResultsRes.json();
    const found = myResultsData.results.find(
      (r: { submissionId: number }) => r.submissionId === attemptId,
    );
    expect(found).toBeDefined();
    expect(found.obtainedMarks).toBe(20);
    expect(found.resultStatus).toBe('PASS');
  }, 30_000);
});
