export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'EduAssess Global — Distributed Examination & Automated Evaluation API',
    version: '1.0.0',
    description:
      'PS012 SOA Microservices API routed via centralized API Gateway with Eureka Service Discovery, Round-Robin Load Balancing, JWT RBAC security, and PostgreSQL persistence.',
  },
  servers: [{ url: '/api', description: 'API Gateway' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  paths: {
    '/auth/bootstrap-status': {
      get: {
        tags: ['Auth Service'],
        summary: 'Check whether an initial Super Admin account exists',
        responses: { '200': { description: 'Bootstrap status' } },
      },
    },
    '/auth/bootstrap-admin': {
      post: {
        tags: ['Auth Service'],
        summary: 'One-time first-run Super Admin setup (locks once claimed)',
        responses: { '201': { description: 'Super Admin initialized with JWT' }, '409': { description: 'Already initialized' } },
      },
    },
    '/auth/register': {
      post: {
        tags: ['Auth Service'],
        summary: 'Register a new Student account (BCrypt + JWT)',
        responses: { '201': { description: 'Student registered' }, '409': { description: 'Email already exists' } },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth Service'],
        summary: 'Authenticate with email and password and receive JWT access token',
        responses: { '200': { description: 'Authenticated with Bearer JWT' }, '401': { description: 'Invalid credentials' } },
      },
    },
    '/auth/firebase-login': {
      post: {
        tags: ['Auth Service'],
        summary: 'Authenticate via Firebase Google Sign-In ID token and mint platform JWT',
        responses: { '200': { description: 'Authenticated with Bearer JWT' } },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth Service'],
        security: [{ bearerAuth: [] }],
        summary: 'Get authenticated user profile',
        responses: { '200': { description: 'User profile' } },
      },
    },
    '/auth/users': {
      get: {
        tags: ['Auth Service'],
        security: [{ bearerAuth: [] }],
        summary: '[SUPER_ADMIN] List all platform users (filterable by role)',
        responses: { '200': { description: 'User list' }, '403': { description: 'Forbidden' } },
      },
    },
    '/auth/examiners': {
      post: {
        tags: ['Auth Service'],
        security: [{ bearerAuth: [] }],
        summary: '[SUPER_ADMIN] Create an Examiner account',
        responses: { '201': { description: 'Examiner created' } },
      },
    },
    '/auth/examiners/{id}': {
      put: {
        tags: ['Auth Service'],
        security: [{ bearerAuth: [] }],
        summary: '[SUPER_ADMIN] Update examiner details or reset password',
        responses: { '200': { description: 'Examiner updated' } },
      },
      delete: {
        tags: ['Auth Service'],
        security: [{ bearerAuth: [] }],
        summary: '[SUPER_ADMIN] Delete an examiner account',
        responses: { '200': { description: 'Examiner deleted' } },
      },
    },
    '/auth/examiners/{id}/status': {
      patch: {
        tags: ['Auth Service'],
        security: [{ bearerAuth: [] }],
        summary: '[SUPER_ADMIN] Activate or deactivate an examiner account',
        responses: { '200': { description: 'Status updated' } },
      },
    },
    '/exams': {
      get: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: 'List examinations (Students see published exams only; Examiners/Admins see all)',
        responses: { '200': { description: 'Exam list with X-Served-By-Instance header' } },
      },
      post: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] Create a new examination',
        responses: { '201': { description: 'Exam created' } },
      },
    },
    '/exams/{id}': {
      get: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: 'Get examination details and questions (correctAnswer stripped for Students)',
        responses: { '200': { description: 'Exam and DTO-filtered questions' } },
      },
      put: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] Update examination configuration',
        responses: { '200': { description: 'Exam updated' } },
      },
      delete: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] Delete an examination',
        responses: { '200': { description: 'Exam deleted' } },
      },
    },
    '/exams/{id}/publish': {
      patch: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] Publish, unpublish, or archive an examination',
        responses: { '200': { description: 'Exam status updated' } },
      },
    },
    '/exams/banks/all': {
      get: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] List all question banks with their questions',
        responses: { '200': { description: 'Question banks' } },
      },
    },
    '/exams/banks': {
      post: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] Create a question bank',
        responses: { '201': { description: 'Question bank created' } },
      },
    },
    '/exams/questions': {
      post: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] Create an MCQ, True/False, or Short Answer question',
        responses: { '201': { description: 'Question created and exam totalMarks updated' } },
      },
    },
    '/exams/{id}/assign-questions': {
      post: {
        tags: ['Exam Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] Assign bank questions to an examination',
        responses: { '201': { description: 'Questions assigned' } },
      },
    },
    '/submissions/start': {
      post: {
        tags: ['Submission Service'],
        security: [{ bearerAuth: [] }],
        summary: '[STUDENT] Start or resume an exam attempt (validates window via Exam Service)',
        responses: { '201': { description: 'Attempt created with backend deadline' }, '409': { description: 'Already submitted' } },
      },
    },
    '/submissions/{attemptId}/answers': {
      put: {
        tags: ['Submission Service'],
        security: [{ bearerAuth: [] }],
        summary: '[STUDENT] Save or update answers within backend deadline',
        responses: { '200': { description: 'Answers saved' }, '400': { description: 'Deadline exceeded' } },
      },
    },
    '/submissions/{attemptId}/submit': {
      post: {
        tags: ['Submission Service'],
        security: [{ bearerAuth: [] }],
        summary: '[STUDENT] Finalize submission and trigger Evaluation Service via Eureka',
        responses: { '200': { description: 'Submitted and evaluated' }, '502': { description: 'Evaluation failed' } },
      },
    },
    '/submissions/my': {
      get: {
        tags: ['Submission Service'],
        security: [{ bearerAuth: [] }],
        summary: '[STUDENT] List own examination attempts and statuses',
        responses: { '200': { description: 'Student submissions' } },
      },
    },
    '/submissions': {
      get: {
        tags: ['Submission Service'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] List all student submissions across exams',
        responses: { '200': { description: 'All submissions' } },
      },
    },
    '/evaluations/my-results': {
      get: {
        tags: ['Evaluation Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[STUDENT] View evaluated examination results',
        responses: { '200': { description: 'Student results' } },
      },
    },
    '/evaluations/submission/{submissionId}': {
      get: {
        tags: ['Evaluation Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: 'Retrieve detailed question-level evaluation scorecard by submission ID',
        responses: { '200': { description: 'Detailed evaluation result' } },
      },
    },
    '/evaluations/{resultId}/grade-short-answers': {
      put: {
        tags: ['Evaluation Service (Load Balanced)'],
        security: [{ bearerAuth: [] }],
        summary: '[EXAMINER, SUPER_ADMIN] Manually grade short-answer questions and recalculate score',
        responses: { '200': { description: 'Score recalculated and finalized' } },
      },
    },
    '/gateway/registry': {
      get: {
        tags: ['API Gateway & Eureka'],
        security: [{ bearerAuth: [] }],
        summary: '[SUPER_ADMIN, EXAMINER] Inspect live Eureka registry instances and Load Balancer counts',
        responses: { '200': { description: 'Eureka registry snapshot' } },
      },
    },
    '/gateway/load-balance-probe': {
      post: {
        tags: ['API Gateway & Eureka'],
        security: [{ bearerAuth: [] }],
        summary: '[SUPER_ADMIN, EXAMINER] Execute live round-robin probe across replicated microservice instances',
        responses: { '200': { description: 'Per-instance request distribution trace' } },
      },
    },
  },
};
