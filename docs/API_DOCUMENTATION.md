# EduAssess Global — REST API Documentation

Base URL (through centralized API Gateway): `/api`
OpenAPI 3.0 JSON Specification: `GET /api/docs/openapi.json`
Postman Collection: `docs/EduAssess_Global.postman_collection.json`

All protected requests must include:
```http
Authorization: Bearer <JWT_ACCESS_TOKEN>
```

Every proxied response includes load-balancer headers:
- `X-Gateway-Routed-To: lb://<SERVICE-NAME>`
- `X-Served-By-Instance: <instanceId>:<port>`

---

## 1. Auth Service (`lb://AUTH-SERVICE`)

| Method | Endpoint | Auth | Required Role | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/auth/bootstrap-status` | Public | Any | Checks if an initial Super Admin exists |
| `POST` | `/api/auth/bootstrap-admin` | Public (one-time) | Any | Claims the initial Super Admin account (locks permanently after first claim) |
| `POST` | `/api/auth/register` | Public | Any | Registers a new Student account (BCrypt password hashing + JWT) |
| `POST` | `/api/auth/login` | Public | Any | Authenticates email/password and returns signed Bearer JWT |
| `POST` | `/api/auth/firebase-login` | Public | Any | Verifies Firebase Google ID token, upserts PostgreSQL user, returns Bearer JWT |
| `GET` | `/api/auth/me` | JWT | Any authenticated | Returns current user profile |
| `GET` | `/api/auth/users` | JWT | `SUPER_ADMIN` | Lists all users (supports `?role=EXAMINER\|STUDENT\|SUPER_ADMIN`) |
| `POST` | `/api/auth/examiners` | JWT | `SUPER_ADMIN` | Creates an Examiner account with BCrypt-hashed credentials |
| `PUT` | `/api/auth/examiners/:id` | JWT | `SUPER_ADMIN` | Updates Examiner details or resets password |
| `PATCH` | `/api/auth/examiners/:id/status` | JWT | `SUPER_ADMIN` | Activates or deactivates an Examiner account |
| `DELETE` | `/api/auth/examiners/:id` | JWT | `SUPER_ADMIN` | Deletes an Examiner account |

## 2. Exam Service (`lb://EXAM-SERVICE` — 2 Load-Balanced Instances)

| Method | Endpoint | Auth | Required Role | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/exams` | JWT | Any authenticated | Lists published exams (Student) or all exams (Examiner/Admin) |
| `GET` | `/api/exams/:id` | JWT | Any authenticated | Exam details + questions (`correctAnswer` stripped for Students) |
| `POST` | `/api/exams` | JWT | `EXAMINER`, `SUPER_ADMIN` | Creates a draft examination |
| `PUT` | `/api/exams/:id` | JWT | `EXAMINER`, `SUPER_ADMIN` | Updates exam schedule, duration, passing marks, instructions |
| `PATCH` | `/api/exams/:id/publish` | JWT | `EXAMINER`, `SUPER_ADMIN` | Publishes (`PUBLISHED`), unpublishes (`DRAFT`), or archives (`ARCHIVED`) |
| `DELETE` | `/api/exams/:id` | JWT | `EXAMINER`, `SUPER_ADMIN` | Deletes an examination and cascades its assigned questions |
| `GET` | `/api/exams/banks/all` | JWT | `EXAMINER`, `SUPER_ADMIN` | Lists all question banks and their questions |
| `POST` | `/api/exams/banks` | JWT | `EXAMINER`, `SUPER_ADMIN` | Creates a question bank |
| `DELETE` | `/api/exams/banks/:id` | JWT | `EXAMINER`, `SUPER_ADMIN` | Deletes a question bank |
| `POST` | `/api/exams/questions` | JWT | `EXAMINER`, `SUPER_ADMIN` | Creates MCQ, True/False, or Short Answer question and recalculates exam `totalMarks` |
| `PUT` | `/api/exams/questions/:id` | JWT | `EXAMINER`, `SUPER_ADMIN` | Updates question and recalculates exam `totalMarks` |
| `DELETE` | `/api/exams/questions/:id` | JWT | `EXAMINER`, `SUPER_ADMIN` | Deletes question and recalculates exam `totalMarks` |
| `POST` | `/api/exams/:id/assign-questions` | JWT | `EXAMINER`, `SUPER_ADMIN` | Assigns questions from question banks into an exam |
| `GET` | `/api/exams/instance-info` | JWT | Any authenticated | Returns serving instance ID & port to demonstrate load balancing |

## 3. Submission Service (`lb://SUBMISSION-SERVICE`)

| Method | Endpoint | Auth | Required Role | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `POST` | `/api/submissions/start` | JWT | `STUDENT` | Validates window via Exam Service and starts/resumes single controlled attempt |
| `GET` | `/api/submissions/:attemptId` | JWT | Owner `STUDENT`, `EXAMINER`, `SUPER_ADMIN` | Returns attempt state, saved answers, and remaining server-calculated seconds |
| `PUT` | `/api/submissions/:attemptId/answers` | JWT | Owner `STUDENT` | Saves or updates answers within backend deadline |
| `POST` | `/api/submissions/:attemptId/submit` | JWT | Owner `STUDENT` | Locks attempt atomically and invokes Evaluation Service via Eureka |
| `POST` | `/api/submissions/:attemptId/retry-evaluation` | JWT | Owner `STUDENT`, `EXAMINER`, `SUPER_ADMIN` | Idempotently retries evaluation if Evaluation Service failed |
| `GET` | `/api/submissions/my` | JWT | `STUDENT` | Lists student’s own examination attempts |
| `GET` | `/api/submissions` | JWT | `EXAMINER`, `SUPER_ADMIN` | Lists all student submissions (optional `?examId=`) |

## 4. Evaluation Service (`lb://EVALUATION-SERVICE` — 2 Load-Balanced Instances)

| Method | Endpoint | Auth | Required Role | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/evaluations/my-results` | JWT | `STUDENT` | Lists evaluated results for logged-in student |
| `GET` | `/api/evaluations/submission/:submissionId` | JWT | Owner `STUDENT`, `EXAMINER`, `SUPER_ADMIN` | Returns question-by-question evaluated scorecard |
| `GET` | `/api/evaluations/exam/:examId` | JWT | `EXAMINER`, `SUPER_ADMIN` | Returns all evaluated results for a specific exam |
| `GET` | `/api/evaluations` | JWT | `EXAMINER`, `SUPER_ADMIN` | Returns all platform evaluation results |
| `PUT` | `/api/evaluations/:resultId/grade-short-answers` | JWT | `EXAMINER`, `SUPER_ADMIN` | Awards marks & feedback for short answers and recalculates total, %, and PASS/FAIL |

## 5. API Gateway & Eureka Operations

| Method | Endpoint | Auth | Required Role | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/api/gateway/health` | Public | Any | Gateway health and configured `lb://` routes |
| `GET` | `/api/gateway/registry` | JWT | `SUPER_ADMIN`, `EXAMINER` | Live Eureka registered instances and Load Balancer dispatch counts |
| `POST` | `/api/gateway/load-balance-probe` | JWT | `SUPER_ADMIN`, `EXAMINER` | Fires N round-robin requests to replicated service instances and returns trace |

## Standard Error Responses

- `400 Bad Request`: Validation error, invalid window, or deadline exceeded (`VALIDATION_ERROR`, `DEADLINE_EXCEEDED`).
- `401 Unauthorized`: Missing, invalid, or expired JWT (`UNAUTHORIZED`, `TOKEN_EXPIRED`, `GATEWAY_UNAUTHORIZED`).
- `403 Forbidden`: Role or resource ownership violation (`FORBIDDEN`).
- `404 Not Found`: Requested resource does not exist (`NOT_FOUND`).
- `409 Conflict`: Duplicate email or duplicate exam submission (`EMAIL_EXISTS`, `DUPLICATE_SUBMISSION`).
- `502 Bad Gateway`: Downstream inter-service evaluation failure (`EVALUATION_FAILED`).
- `503 Service Unavailable`: No healthy instances registered in Eureka (`SERVICE_UNAVAILABLE`).
