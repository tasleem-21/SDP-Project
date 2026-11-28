-- EduAssess Global PostgreSQL Schema Initialization Script
-- Mirrors src/db/schema.ts for standalone Docker / local PostgreSQL deployments

CREATE TABLE IF NOT EXISTS auth_users (
  id SERIAL PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'STUDENT',
  department TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by INTEGER,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_auth_users_role ON auth_users (role);

CREATE TABLE IF NOT EXISTS exam_question_banks (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  subject TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS exam_exams (
  id SERIAL PRIMARY KEY,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  total_marks INTEGER NOT NULL DEFAULT 0,
  passing_marks INTEGER NOT NULL DEFAULT 0,
  start_time TIMESTAMP NOT NULL,
  end_time TIMESTAMP NOT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_by INTEGER NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exam_exams_status ON exam_exams (status);

CREATE TABLE IF NOT EXISTS exam_questions (
  id SERIAL PRIMARY KEY,
  exam_id INTEGER REFERENCES exam_exams(id) ON DELETE CASCADE,
  bank_id INTEGER REFERENCES exam_question_banks(id) ON DELETE SET NULL,
  question_text TEXT NOT NULL,
  question_type TEXT NOT NULL,
  options JSONB NOT NULL DEFAULT '[]'::jsonb,
  correct_answer TEXT NOT NULL,
  marks INTEGER NOT NULL DEFAULT 1,
  order_index INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_exam_questions_exam_id ON exam_questions (exam_id);
CREATE INDEX IF NOT EXISTS idx_exam_questions_bank_id ON exam_questions (bank_id);

CREATE TABLE IF NOT EXISTS submission_attempts (
  id SERIAL PRIMARY KEY,
  exam_id INTEGER NOT NULL,
  exam_title TEXT NOT NULL,
  student_id INTEGER NOT NULL,
  student_name TEXT NOT NULL,
  student_email TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'IN_PROGRESS',
  evaluation_status TEXT NOT NULL DEFAULT 'PENDING',
  started_at TIMESTAMP NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP NOT NULL,
  submitted_at TIMESTAMP,
  served_by_instance TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_submission_exam_student ON submission_attempts (exam_id, student_id);
CREATE INDEX IF NOT EXISTS idx_submission_student_id ON submission_attempts (student_id);
CREATE INDEX IF NOT EXISTS idx_submission_exam_id ON submission_attempts (exam_id);

CREATE TABLE IF NOT EXISTS submission_answers (
  id SERIAL PRIMARY KEY,
  attempt_id INTEGER NOT NULL REFERENCES submission_attempts(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL,
  selected_answer TEXT NOT NULL,
  saved_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_submission_attempt_question ON submission_answers (attempt_id, question_id);

CREATE TABLE IF NOT EXISTS evaluation_results (
  id SERIAL PRIMARY KEY,
  submission_id INTEGER NOT NULL UNIQUE,
  exam_id INTEGER NOT NULL,
  exam_title TEXT NOT NULL,
  student_id INTEGER NOT NULL,
  student_name TEXT NOT NULL,
  student_email TEXT NOT NULL,
  obtained_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
  total_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
  passing_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
  percentage DOUBLE PRECISION NOT NULL DEFAULT 0,
  result_status TEXT NOT NULL DEFAULT 'FAIL',
  grading_status TEXT NOT NULL DEFAULT 'AUTO_GRADED',
  evaluated_by_instance TEXT,
  evaluated_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_evaluation_student_id ON evaluation_results (student_id);
CREATE INDEX IF NOT EXISTS idx_evaluation_exam_id ON evaluation_results (exam_id);

CREATE TABLE IF NOT EXISTS evaluation_question_scores (
  id SERIAL PRIMARY KEY,
  result_id INTEGER NOT NULL REFERENCES evaluation_results(id) ON DELETE CASCADE,
  question_id INTEGER NOT NULL,
  question_text TEXT NOT NULL,
  question_type TEXT NOT NULL,
  student_answer TEXT NOT NULL DEFAULT '',
  correct_answer TEXT NOT NULL,
  max_marks DOUBLE PRECISION NOT NULL,
  awarded_marks DOUBLE PRECISION NOT NULL DEFAULT 0,
  is_correct BOOLEAN NOT NULL DEFAULT FALSE,
  needs_manual_review BOOLEAN NOT NULL DEFAULT FALSE,
  examiner_feedback TEXT
);
CREATE INDEX IF NOT EXISTS idx_eval_scores_result_id ON evaluation_question_scores (result_id);
