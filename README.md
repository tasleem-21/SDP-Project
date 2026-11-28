# EduAssess Global — Distributed Online Examination & Automated Evaluation Engine

**Course:** 24SDCS03A – SOA Programming and Microservices  
**Problem Statement:** PS012 – Distributed Online Examination & Automated Evaluation Engine  
**Team:** PS12-S-59-07

---

## System Architecture

```
Student / Examiner / Super Admin
               |
               v
      React + TypeScript SPA
    (Axios JWT Bearer Interceptor)
               |
               v
         API Gateway (/api)
    [JWT Filter · CORS · Round-Robin LB]
               |
      +--------+------------------+-------------------+
      |                           |                   |
      v (lb://AUTH-SERVICE)       v (lb://EXAM-SERVICE) v (lb://SUBMISSION-SERVICE)
 Auth Service (8081)       Exam Service #1 (8082)   Submission Service (8083)
                           Exam Service #2 (8092)             |
                                  ^                           | (Eureka REST)
                                  | (Internal Answer Key)     v (lb://EVALUATION-SERVICE)
                                  +------------------- Evaluation Service #1 (8084)
                                                       Evaluation Service #2 (8094)

All 6 business service instances register with and send heartbeats to:
  Eureka Service Registry (Port 8761)
```

---

## Microservices Overview

1. **Eureka Service Registry (`services/eureka-server`)** — Port `8761`
   - Dynamic instance registration (`POST /eureka/apps/:appName`), 15-second heartbeat renewals (`PUT`), deregistration (`DELETE`), discovery (`GET`), and 45-second stale-lease eviction.
2. **API Gateway (`services/api-gateway`)** — Port `3000` (unified) / `8080` (Docker)
   - Centralized `/api/*` routing via `lb://SERVICE-NAME` resolved dynamically through Eureka.
   - Round-Robin Load Balancing across replicated instances (`exam-service-1` & `exam-service-2`, `evaluation-service-1` & `evaluation-service-2`).
   - Gateway-level JWT validation, origin-restricted CORS, OpenAPI 3.0 spec (`/api/docs/openapi.json`), and live Load Balancer probe (`/api/gateway/load-balance-probe`).
3. **Auth Service (`services/auth-service`)** — Port `8081`
   - Role-Based Access Control (`SUPER_ADMIN`, `EXAMINER`, `STUDENT`).
   - BCrypt password hashing + HS256 JWT issuance + Firebase Google Sign-In verification.
   - First-run one-time Super Admin bootstrap (`/api/auth/bootstrap-admin`) that permanently locks once claimed.
4. **Exam Service (`services/exam-service`)** — Ports `8082`, `8092`
   - Examinations CRUD, publishing checks, reusable Question Banks, and MCQ / True-False / Short Answer questions.
   - **DTO Security Boundary:** Student-facing endpoints use `toStudentQuestionDTO` which strips `correctAnswer`; Examiners receive `toExaminerQuestionDTO`; Evaluation Service retrieves answer keys exclusively through the internal token-protected `/internal/exams/:id/answer-key` endpoint.
5. **Submission Service (`services/submission-service`)** — Port `8083`
   - Backend-enforced examination windows and deadlines (`expiresAt`), single-attempt unique constraint `(exam_id, student_id)`, atomic answer persistence, duplicate-submission prevention, and automatic REST invocation of Evaluation Service with bounded retry and explicit failure propagation.
6. **Evaluation Service (`services/evaluation-service`)** — Ports `8084`, `8094`
   - Idempotent evaluation keyed by unique `submission_id`.
   - Automatic grading for `MCQ` and `TRUE_FALSE`, manual review support for `SHORT_ANSWER` with instant recalculation of obtained marks, percentage, and `PASS`/`FAIL` status.

---

## Database Architecture (PostgreSQL + Drizzle ORM)

Logical database-per-service ownership in `src/db/schema.ts` (and `db/init.sql` for standalone Docker):

- **Auth Service:** `auth_users`
- **Exam Service:** `exam_question_banks`, `exam_exams`, `exam_questions`
- **Submission Service:** `submission_attempts`, `submission_answers`
- **Evaluation Service:** `evaluation_results`, `evaluation_question_scores`

No microservice directly queries tables owned by another microservice; all cross-domain reads (e.g., Submission -> Exam paper, Evaluation -> Exam answer key) execute over authenticated REST calls discovered through Eureka.

---

## Running Locally & Testing

```bash
# Install dependencies
npm install

# Run full-stack application (Eureka + 6 Microservice instances + API Gateway + React Frontend on port 3000)
npm run dev

# Run Unit & End-to-End Microservices Integration Tests
npm test

# Type-check and build production frontend
npm run lint
npm run build
```

## Docker Compose Deployment

Configure environment variables from `.env.example` into `.env` (including `SQL_USER`, `SQL_PASSWORD`, `JWT_SECRET`, and `INTERNAL_SERVICE_SECRET`), then run:

```bash
# Build and start PostgreSQL, Eureka, API Gateway, all microservices (with 2x Exam & 2x Evaluation replicas), and React frontend
docker compose up --build

# View logs for a specific service
docker compose logs -f api-gateway

# Rebuild a single service
docker compose up --build -d exam-service-1

# Stop all containers
docker compose down
```

---

## Documentation & Artifacts

- **REST API Reference:** `docs/API_DOCUMENTATION.md`
- **OpenAPI 3.0 Spec (Live):** `GET /api/docs/openapi.json`
- **Postman Collection:** `docs/EduAssess_Global.postman_collection.json`
- **Database Schema & Init Script:** `src/db/schema.ts` and `db/init.sql`
