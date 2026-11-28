export type UserRole = 'SUPER_ADMIN' | 'EXAMINER' | 'STUDENT';

export interface UserDTO {
  id: number;
  uid: string;
  email: string;
  fullName: string;
  role: UserRole;
  department: string;
  isActive: boolean;
  createdBy: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface AuthResponse {
  accessToken: string;
  tokenType: 'Bearer';
  expiresIn: number;
  user: UserDTO;
}

export type QuestionType = 'MCQ' | 'TRUE_FALSE' | 'SHORT_ANSWER';
export type ExamStatus = 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';

export interface ExamDTO {
  id: number;
  title: string;
  description: string;
  subject: string;
  instructions: string;
  durationMinutes: number;
  totalMarks: number;
  passingMarks: number;
  startTime: string;
  endTime: string;
  status: ExamStatus;
  createdBy: number;
  createdAt: string;
  updatedAt: string;
  questionCount?: number;
}

export interface QuestionDTO {
  id: number;
  examId: number | null;
  bankId: number | null;
  questionText: string;
  questionType: QuestionType;
  options: string[];
  correctAnswer?: string; // Present ONLY for EXAMINER / SUPER_ADMIN; never for STUDENT
  marks: number;
  orderIndex: number;
}

export interface QuestionBankDTO {
  id: number;
  name: string;
  subject: string;
  description: string;
  createdBy: number;
  createdAt: string;
  questionCount: number;
  questions: QuestionDTO[];
}

export interface SubmissionAttemptDTO {
  id: number;
  examId: number;
  examTitle: string;
  studentId: number;
  studentName: string;
  studentEmail: string;
  status: 'IN_PROGRESS' | 'SUBMITTED' | 'EXPIRED';
  evaluationStatus: 'PENDING' | 'EVALUATED' | 'FAILED';
  startedAt: string;
  expiresAt: string;
  submittedAt: string | null;
  servedByInstance: string | null;
}

export interface SavedAnswerDTO {
  id: number;
  attemptId: number;
  questionId: number;
  selectedAnswer: string;
  savedAt: string;
}

export interface QuestionScoreDTO {
  id: number;
  resultId: number;
  questionId: number;
  questionText: string;
  questionType: QuestionType;
  studentAnswer: string;
  correctAnswer: string;
  maxMarks: number;
  awardedMarks: number;
  isCorrect: boolean;
  needsManualReview: boolean;
  examinerFeedback: string | null;
}

export interface EvaluationResultDTO {
  id: number;
  submissionId: number;
  examId: number;
  examTitle: string;
  studentId: number;
  studentName: string;
  studentEmail: string;
  obtainedMarks: number;
  totalMarks: number;
  passingMarks: number;
  percentage: number;
  resultStatus: 'PASS' | 'FAIL';
  gradingStatus: 'AUTO_GRADED' | 'PENDING_MANUAL_REVIEW' | 'FINALIZED';
  evaluatedByInstance: string | null;
  evaluatedAt: string;
  questionScores?: QuestionScoreDTO[];
}

export interface EurekaInstanceDTO {
  instanceId: string;
  appName: string;
  host: string;
  port: number;
  healthUrl: string;
  status: 'UP' | 'DOWN';
  registeredAt: string;
  lastHeartbeatAt: string;
  metadata?: Record<string, string>;
}

export interface EurekaRegistryResponse {
  gatewayStatus: string;
  eureka: {
    eurekaServer: string;
    uptimeSeconds: number;
    applications: Array<{
      name: string;
      instanceCount: number;
      instances: EurekaInstanceDTO[];
    }>;
  };
  loadBalancerDispatchCounts: Record<string, number>;
  routes: Array<{ prefix: string; lbUri: string }>;
}

export interface LoadBalanceProbeResponse {
  serviceName: string;
  lbUri: string;
  totalRequests: number;
  distribution: Record<string, number>;
  trace: Array<{
    seq: number;
    instanceId: string;
    port: number;
    status: number;
    latencyMs: number;
  }>;
}
