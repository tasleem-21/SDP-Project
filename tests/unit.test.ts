import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { evaluateSubmissionAnswers } from '../services/evaluation-service/index.ts';
import { toExaminerQuestionDTO, toStudentQuestionDTO } from '../services/exam-service/index.ts';
import {
  type AuthenticatedRequest,
  requireRoles,
  signJwt,
  verifyJwt,
} from '../services/shared/security.ts';
import { isWithinSubmissionDeadline } from '../services/submission-service/index.ts';

function createMockRes() {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

describe('JWT Authentication & RBAC Unit Tests', () => {
  it('signs and verifies a valid JWT with expected claims', () => {
    const { token, expiresIn } = signJwt({
      userId: 42,
      uid: 'local:user-42',
      email: 'student@eduassess.org',
      fullName: 'Priya Verma',
      role: 'STUDENT',
    });

    expect(token).toBeTruthy();
    expect(expiresIn).toBeGreaterThanOrEqual(60);

    const verified = verifyJwt(token);
    expect(verified.userId).toBe(42);
    expect(verified.email).toBe('student@eduassess.org');
    expect(verified.role).toBe('STUDENT');
  });

  it('rejects a tampered JWT token', () => {
    const { token } = signJwt({
      userId: 1,
      uid: 'local:1',
      email: 'admin@eduassess.org',
      fullName: 'Admin',
      role: 'SUPER_ADMIN',
    });
    const tampered = `${token.slice(0, -4)}AAAA`;
    expect(() => verifyJwt(tampered)).toThrow();
  });

  it('blocks STUDENT from accessing EXAMINER/SUPER_ADMIN protected endpoints', () => {
    const middleware = requireRoles('EXAMINER', 'SUPER_ADMIN');
    const req = {
      authUser: {
        userId: 10,
        uid: 'local:10',
        email: 's@eduassess.org',
        fullName: 'Student',
        role: 'STUDENT',
      },
    } as AuthenticatedRequest;
    const res = createMockRes();
    const next = vi.fn();

    middleware(req, res as unknown as Response, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it('blocks EXAMINER from accessing SUPER_ADMIN-only endpoints', () => {
    const middleware = requireRoles('SUPER_ADMIN');
    const req = {
      authUser: {
        userId: 20,
        uid: 'local:20',
        email: 'examiner@eduassess.org',
        fullName: 'Examiner',
        role: 'EXAMINER',
      },
    } as AuthenticatedRequest;
    const res = createMockRes();
    const next = vi.fn();

    middleware(req, res as unknown as Response, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(403);
  });

  it('allows authorized role through RBAC middleware', () => {
    const middleware = requireRoles('EXAMINER', 'SUPER_ADMIN');
    const req = {
      authUser: {
        userId: 20,
        uid: 'local:20',
        email: 'examiner@eduassess.org',
        fullName: 'Examiner',
        role: 'EXAMINER',
      },
    } as AuthenticatedRequest;
    const res = createMockRes();
    const next = vi.fn();

    middleware(req, res as unknown as Response, next);
    expect(next).toHaveBeenCalledOnce();
  });
});

describe('Exam Service DTO Security Unit Tests', () => {
  const dbQuestion = {
    id: 7,
    examId: 2,
    bankId: 1,
    questionText: 'Which component provides service discovery in SOA?',
    questionType: 'MCQ',
    options: ['Eureka Server', 'SMTP Relay', 'CSS Grid', 'LocalStorage'],
    correctAnswer: 'Eureka Server',
    marks: 5,
    orderIndex: 0,
    createdBy: 2,
    createdAt: new Date(),
  };

  it('strips correctAnswer from Student DTO', () => {
    const dto = toStudentQuestionDTO(dbQuestion);
    expect(dto.questionText).toBe(dbQuestion.questionText);
    expect(dto.options).toEqual(dbQuestion.options);
    expect('correctAnswer' in dto).toBe(false);
  });

  it('preserves correctAnswer in Examiner DTO', () => {
    const dto = toExaminerQuestionDTO(dbQuestion);
    expect(dto.correctAnswer).toBe('Eureka Server');
  });
});

describe('Submission Service Deadline Enforcement Unit Tests', () => {
  it('accepts submissions before expiration', () => {
    const expiresAt = new Date(Date.now() + 60_000);
    expect(isWithinSubmissionDeadline(expiresAt, new Date())).toBe(true);
  });

  it('rejects submissions well past deadline', () => {
    const expiresAt = new Date(Date.now() - 60_000);
    expect(isWithinSubmissionDeadline(expiresAt, new Date())).toBe(false);
  });
});

describe('Evaluation Service Automated Scoring Unit Tests', () => {
  const sampleQuestions = [
    {
      id: 101,
      questionText: 'What is API Gateway used for?',
      questionType: 'MCQ',
      correctAnswer: 'Centralized routing and load balancing',
      marks: 10,
    },
    {
      id: 102,
      questionText: 'JWT tokens should be signed with a secret.',
      questionType: 'TRUE_FALSE',
      correctAnswer: 'True',
      marks: 5,
    },
    {
      id: 103,
      questionText: 'Explain idempotency in evaluation microservices.',
      questionType: 'SHORT_ANSWER',
      correctAnswer: 'Prevent duplicate score calculations for the same submission ID.',
      marks: 5,
    },
  ];

  it('evaluates MCQ and True/False accurately and flags Short Answer for manual review', () => {
    const result = evaluateSubmissionAnswers(
      sampleQuestions,
      [
        { questionId: 101, selectedAnswer: 'Centralized routing and load balancing' },
        { questionId: 102, selectedAnswer: 'true' },
        { questionId: 103, selectedAnswer: 'Uses unique submission_id constraint.' },
      ],
      12,
    );

    expect(result.obtainedMarks).toBe(15);
    expect(result.totalMarks).toBe(20);
    expect(result.percentage).toBe(75);
    expect(result.resultStatus).toBe('PASS');
    expect(result.gradingStatus).toBe('PENDING_MANUAL_REVIEW');
    expect(result.questionScores[0].isCorrect).toBe(true);
    expect(result.questionScores[1].isCorrect).toBe(true);
    expect(result.questionScores[2].needsManualReview).toBe(true);
  });

  it('marks FAIL and AUTO_GRADED when objective exam falls below passing marks', () => {
    const objectiveOnly = sampleQuestions.slice(0, 2);
    const result = evaluateSubmissionAnswers(
      objectiveOnly,
      [
        { questionId: 101, selectedAnswer: 'Wrong Option' },
        { questionId: 102, selectedAnswer: 'False' },
      ],
      10,
    );

    expect(result.obtainedMarks).toBe(0);
    expect(result.totalMarks).toBe(15);
    expect(result.percentage).toBe(0);
    expect(result.resultStatus).toBe('FAIL');
    expect(result.gradingStatus).toBe('AUTO_GRADED');
  });
});
