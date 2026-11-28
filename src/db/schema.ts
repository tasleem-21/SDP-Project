import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

// ============================================================================
// 1. AUTH SERVICE DOMAIN (auth_users)
// ============================================================================
export const authUsers = pgTable(
  'auth_users',
  {
    id: serial('id').primaryKey(),
    uid: text('uid').notNull().unique(),
    email: text('email').notNull().unique(),
    fullName: text('full_name').notNull(),
    passwordHash: text('password_hash'),
    role: text('role').notNull().default('STUDENT'), // SUPER_ADMIN | EXAMINER | STUDENT
    department: text('department'),
    isActive: boolean('is_active').notNull().default(true),
    createdBy: integer('created_by'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_auth_users_role').on(table.role)],
);

// ============================================================================
// 2. EXAM SERVICE DOMAIN (exam_question_banks, exam_exams, exam_questions)
// ============================================================================
export const examQuestionBanks = pgTable('exam_question_banks', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  subject: text('subject').notNull(),
  description: text('description').default('').notNull(),
  createdBy: integer('created_by').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const examExams = pgTable(
  'exam_exams',
  {
    id: serial('id').primaryKey(),
    title: text('title').notNull(),
    description: text('description').default('').notNull(),
    subject: text('subject').notNull(),
    instructions: text('instructions').default('').notNull(),
    durationMinutes: integer('duration_minutes').notNull().default(60),
    totalMarks: integer('total_marks').notNull().default(0),
    passingMarks: integer('passing_marks').notNull().default(0),
    startTime: timestamp('start_time').notNull(),
    endTime: timestamp('end_time').notNull(),
    status: text('status').notNull().default('DRAFT'), // DRAFT | PUBLISHED | ARCHIVED
    createdBy: integer('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('idx_exam_exams_status').on(table.status)],
);

export const examQuestions = pgTable(
  'exam_questions',
  {
    id: serial('id').primaryKey(),
    examId: integer('exam_id').references(() => examExams.id, { onDelete: 'cascade' }),
    bankId: integer('bank_id').references(() => examQuestionBanks.id, { onDelete: 'set null' }),
    questionText: text('question_text').notNull(),
    questionType: text('question_type').notNull(), // MCQ | TRUE_FALSE | SHORT_ANSWER
    options: jsonb('options').$type<string[]>().default([]).notNull(),
    correctAnswer: text('correct_answer').notNull(),
    marks: integer('marks').notNull().default(1),
    orderIndex: integer('order_index').notNull().default(0),
    createdBy: integer('created_by').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_exam_questions_exam_id').on(table.examId),
    index('idx_exam_questions_bank_id').on(table.bankId),
  ],
);

// ============================================================================
// 3. SUBMISSION SERVICE DOMAIN (submission_attempts, submission_answers)
// ============================================================================
export const submissionAttempts = pgTable(
  'submission_attempts',
  {
    id: serial('id').primaryKey(),
    examId: integer('exam_id').notNull(),
    examTitle: text('exam_title').notNull(),
    studentId: integer('student_id').notNull(),
    studentName: text('student_name').notNull(),
    studentEmail: text('student_email').notNull(),
    status: text('status').notNull().default('IN_PROGRESS'), // IN_PROGRESS | SUBMITTED | EXPIRED
    evaluationStatus: text('evaluation_status').notNull().default('PENDING'), // PENDING | EVALUATED | FAILED
    startedAt: timestamp('started_at').defaultNow().notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    submittedAt: timestamp('submitted_at'),
    servedByInstance: text('served_by_instance'),
  },
  (table) => [
    uniqueIndex('uq_submission_exam_student').on(table.examId, table.studentId),
    index('idx_submission_student_id').on(table.studentId),
    index('idx_submission_exam_id').on(table.examId),
  ],
);

export const submissionAnswers = pgTable(
  'submission_answers',
  {
    id: serial('id').primaryKey(),
    attemptId: integer('attempt_id')
      .references(() => submissionAttempts.id, { onDelete: 'cascade' })
      .notNull(),
    questionId: integer('question_id').notNull(),
    selectedAnswer: text('selected_answer').notNull(),
    savedAt: timestamp('saved_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('uq_submission_attempt_question').on(table.attemptId, table.questionId),
  ],
);

// ============================================================================
// 4. EVALUATION SERVICE DOMAIN (evaluation_results, evaluation_question_scores)
// ============================================================================
export const evaluationResults = pgTable(
  'evaluation_results',
  {
    id: serial('id').primaryKey(),
    submissionId: integer('submission_id').notNull().unique(),
    examId: integer('exam_id').notNull(),
    examTitle: text('exam_title').notNull(),
    studentId: integer('student_id').notNull(),
    studentName: text('student_name').notNull(),
    studentEmail: text('student_email').notNull(),
    obtainedMarks: doublePrecision('obtained_marks').notNull().default(0),
    totalMarks: doublePrecision('total_marks').notNull().default(0),
    passingMarks: doublePrecision('passing_marks').notNull().default(0),
    percentage: doublePrecision('percentage').notNull().default(0),
    resultStatus: text('result_status').notNull().default('FAIL'), // PASS | FAIL
    gradingStatus: text('grading_status').notNull().default('AUTO_GRADED'), // AUTO_GRADED | PENDING_MANUAL_REVIEW | FINALIZED
    evaluatedByInstance: text('evaluated_by_instance'),
    evaluatedAt: timestamp('evaluated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_evaluation_student_id').on(table.studentId),
    index('idx_evaluation_exam_id').on(table.examId),
  ],
);

export const evaluationQuestionScores = pgTable(
  'evaluation_question_scores',
  {
    id: serial('id').primaryKey(),
    resultId: integer('result_id')
      .references(() => evaluationResults.id, { onDelete: 'cascade' })
      .notNull(),
    questionId: integer('question_id').notNull(),
    questionText: text('question_text').notNull(),
    questionType: text('question_type').notNull(),
    studentAnswer: text('student_answer').default('').notNull(),
    correctAnswer: text('correct_answer').notNull(),
    maxMarks: doublePrecision('max_marks').notNull(),
    awardedMarks: doublePrecision('awarded_marks').notNull().default(0),
    isCorrect: boolean('is_correct').notNull().default(false),
    needsManualReview: boolean('needs_manual_review').notNull().default(false),
    examinerFeedback: text('examiner_feedback'),
  },
  (table) => [index('idx_eval_scores_result_id').on(table.resultId)],
);

// ============================================================================
// RELATIONS
// ============================================================================
export const examExamsRelations = relations(examExams, ({ many }) => ({
  questions: many(examQuestions),
}));

export const examQuestionBanksRelations = relations(examQuestionBanks, ({ many }) => ({
  questions: many(examQuestions),
}));

export const examQuestionsRelations = relations(examQuestions, ({ one }) => ({
  exam: one(examExams, {
    fields: [examQuestions.examId],
    references: [examExams.id],
  }),
  bank: one(examQuestionBanks, {
    fields: [examQuestions.bankId],
    references: [examQuestionBanks.id],
  }),
}));

export const submissionAttemptsRelations = relations(submissionAttempts, ({ many }) => ({
  answers: many(submissionAnswers),
}));

export const submissionAnswersRelations = relations(submissionAnswers, ({ one }) => ({
  attempt: one(submissionAttempts, {
    fields: [submissionAnswers.attemptId],
    references: [submissionAttempts.id],
  }),
}));

export const evaluationResultsRelations = relations(evaluationResults, ({ many }) => ({
  questionScores: many(evaluationQuestionScores),
}));

export const evaluationQuestionScoresRelations = relations(evaluationQuestionScores, ({ one }) => ({
  result: one(evaluationResults, {
    fields: [evaluationQuestionScores.resultId],
    references: [evaluationResults.id],
  }),
}));
