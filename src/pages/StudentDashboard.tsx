import { Award, BookOpen, Clock, FileCheck2, Play, RefreshCw, X } from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Layout, type NavItem } from '../components/Layout';
import { ResultDetailModal } from '../components/ResultDetailModal';
import { api, extractApiError } from '../services/api';
import type { EvaluationResultDTO, ExamDTO, SubmissionAttemptDTO } from '../types';

const NAV_ITEMS: NavItem[] = [
  { id: 'available', label: 'Available Exams', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'submissions', label: 'My Attempts', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'results', label: 'My Results', icon: <Award className="w-4 h-4" /> },
];

export const StudentDashboard: React.FC = () => {
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState('available');
  const [exams, setExams] = useState<ExamDTO[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionAttemptDTO[]>([]);
  const [results, setResults] = useState<EvaluationResultDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedExamForStart, setSelectedExamForStart] = useState<ExamDTO | null>(null);
  const [startingExam, setStartingExam] = useState(false);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [examsRes, subsRes, evalsRes] = await Promise.all([
        api.get<{ exams: ExamDTO[] }>('/exams'),
        api.get<{ submissions: SubmissionAttemptDTO[] }>('/submissions/my'),
        api.get<{ results: EvaluationResultDTO[] }>('/evaluations/my-results'),
      ]);
      setExams(examsRes.data.exams || []);
      setSubmissions(subsRes.data.submissions || []);
      setResults(evalsRes.data.results || []);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load examinations.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const attemptByExamId = useMemo(() => {
    const map = new Map<number, SubmissionAttemptDTO>();
    for (const s of submissions) {
      map.set(s.examId, s);
    }
    return map;
  }, [submissions]);

  const handleStartExam = async (exam: ExamDTO) => {
    setStartingExam(true);
    setError(null);
    try {
      const res = await api.post<{ attempt: SubmissionAttemptDTO }>('/submissions/start', {
        examId: exam.id,
      });
      setSelectedExamForStart(null);
      navigate(`/exam/${res.data.attempt.id}`);
    } catch (err) {
      setError(extractApiError(err, 'Could not start examination.'));
    } finally {
      setStartingExam(false);
    }
  };

  const handleRetryEvaluation = async (attemptId: number) => {
    setRetryingId(attemptId);
    setError(null);
    setNotice(null);
    try {
      await api.post(`/submissions/${attemptId}/retry-evaluation`);
      setNotice('Evaluation completed successfully.');
      await loadAll();
    } catch (err) {
      setError(extractApiError(err, 'Retry evaluation failed.'));
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <Layout
      sectionTitle="Student Portal"
      navItems={NAV_ITEMS}
      activeTab={activeTab}
      onSelectTab={setActiveTab}
    >
      {error && (
        <div
          role="alert"
          className="mb-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </div>
      )}
      {notice && (
        <div className="mb-6 rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {notice}
        </div>
      )}

      {activeTab === 'available' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Available Examinations</h1>
            <p className="mt-1 text-sm text-slate-600">
              Published examinations open for your account. Timers and deadlines are strictly
              enforced on the server.
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            {exams.map((exam) => {
              const attempt = attemptByExamId.get(exam.id);
              const now = Date.now();
              const startMs = new Date(exam.startTime).getTime();
              const endMs = new Date(exam.endTime).getTime();
              const isOpen = now >= startMs && now <= endMs;
              const isUpcoming = now < startMs;

              return (
                <article
                  key={exam.id}
                  className="bg-white border border-slate-200 rounded-lg p-6 flex flex-col justify-between gap-5"
                >
                  <div>
                    <p className="text-xs text-slate-500">
                      {exam.subject} ·{' '}
                      <span className="font-mono tabular-nums">{exam.durationMinutes} min</span> ·{' '}
                      <span className="font-mono tabular-nums">{exam.questionCount ?? 0}</span>{' '}
                      questions ·{' '}
                      <span className="font-mono tabular-nums">{exam.totalMarks}</span> marks
                    </p>
                    <h2 className="mt-2 text-lg font-bold text-slate-900">{exam.title}</h2>
                    {exam.description && (
                      <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                        {exam.description}
                      </p>
                    )}
                    <p className="mt-3 text-xs text-slate-500 font-mono tabular-nums">
                      Window: {new Date(exam.startTime).toLocaleString()} –{' '}
                      {new Date(exam.endTime).toLocaleString()}
                    </p>
                  </div>

                  <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
                    <span className="text-xs font-medium text-slate-600">
                      {attempt?.status === 'SUBMITTED'
                        ? 'Submitted'
                        : attempt?.status === 'IN_PROGRESS'
                          ? 'Attempt in progress'
                          : attempt?.status === 'EXPIRED'
                            ? 'Attempt expired'
                            : isUpcoming
                              ? 'Upcoming'
                              : isOpen
                                ? 'Open now'
                                : 'Window closed'}
                    </span>

                    {attempt?.status === 'SUBMITTED' ? (
                      <button
                        type="button"
                        onClick={() => setSelectedSubmissionId(attempt.id)}
                        className="rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        View Result
                      </button>
                    ) : attempt?.status === 'IN_PROGRESS' ? (
                      <button
                        type="button"
                        onClick={() => navigate(`/exam/${attempt.id}`)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Resume Exam</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={!isOpen || attempt?.status === 'EXPIRED'}
                        onClick={() => setSelectedExamForStart(exam)}
                        className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>View Instructions & Start</span>
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
            {!loading && exams.length === 0 && (
              <div className="md:col-span-2 bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
                No published examinations are currently available. Check back once an examiner
                publishes an exam.
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'submissions' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">My Examination Attempts</h1>
            <p className="mt-1 text-sm text-slate-600">
              Track active attempts, submission timestamps, and evaluation pipeline status.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Examination</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Evaluation</th>
                    <th className="px-6 py-3">Started At</th>
                    <th className="px-6 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {submissions.map((sub) => (
                    <tr key={sub.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3 font-medium text-slate-900">{sub.examTitle}</td>
                      <td className="px-6 py-3 text-xs font-semibold text-slate-700">
                        {sub.status.replace('_', ' ')}
                      </td>
                      <td className="px-6 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            sub.evaluationStatus === 'EVALUATED'
                              ? 'text-emerald-700'
                              : sub.evaluationStatus === 'FAILED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {sub.evaluationStatus}
                        </span>
                      </td>
                      <td className="px-6 py-3 font-mono text-xs tabular-nums text-slate-500">
                        {new Date(sub.startedAt).toLocaleString()}
                      </td>
                      <td className="px-6 py-3 text-right">
                        {sub.status === 'IN_PROGRESS' && (
                          <button
                            type="button"
                            onClick={() => navigate(`/exam/${sub.id}`)}
                            className="text-xs font-medium text-blue-700 hover:underline"
                          >
                            Resume
                          </button>
                        )}
                        {sub.status === 'SUBMITTED' && sub.evaluationStatus === 'EVALUATED' && (
                          <button
                            type="button"
                            onClick={() => setSelectedSubmissionId(sub.id)}
                            className="text-xs font-medium text-blue-700 hover:underline"
                          >
                            View Scorecard
                          </button>
                        )}
                        {sub.status === 'SUBMITTED' && sub.evaluationStatus === 'FAILED' && (
                          <button
                            type="button"
                            disabled={retryingId === sub.id}
                            onClick={() => handleRetryEvaluation(sub.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-amber-700 hover:underline"
                          >
                            <RefreshCw className="w-3.5 h-3.5" />
                            <span>Retry Evaluation</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {!loading && submissions.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-6 py-10 text-center text-slate-500">
                        You have not started any examinations yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'results' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">My Results</h1>
            <p className="mt-1 text-sm text-slate-600">
              Verified evaluation scores and question-level performance reviews.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Examination</th>
                    <th className="px-6 py-3 text-right">Score</th>
                    <th className="px-6 py-3 text-right">Percentage</th>
                    <th className="px-6 py-3">Verdict</th>
                    <th className="px-6 py-3">Grading State</th>
                    <th className="px-6 py-3 text-right">Scorecard</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {results.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3 font-medium text-slate-900">{r.examTitle}</td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-900">
                        {r.obtainedMarks} / {r.totalMarks}
                      </td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-700">
                        {r.percentage.toFixed(1)}%
                      </td>
                      <td className="px-6 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            r.resultStatus === 'PASS' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {r.resultStatus}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-xs text-slate-600">
                        {r.gradingStatus === 'PENDING_MANUAL_REVIEW'
                          ? 'Awaiting short-answer review'
                          : r.gradingStatus === 'FINALIZED'
                            ? 'Finalized'
                            : 'Auto-graded'}
                      </td>
                      <td className="px-6 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedSubmissionId(r.submissionId)}
                          className="text-xs font-medium text-blue-700 hover:underline"
                        >
                          View Scorecard
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!loading && results.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                        No evaluated results yet. Complete an examination to view your scorecard.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Exam Instructions Pre-Start Dialog */}
      {selectedExamForStart && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">{selectedExamForStart.title}</h3>
              <button
                type="button"
                onClick={() => setSelectedExamForStart(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="mt-1 text-xs text-slate-500">
              {selectedExamForStart.subject} · {selectedExamForStart.durationMinutes} minutes ·{' '}
              {selectedExamForStart.totalMarks} total marks · {selectedExamForStart.passingMarks}{' '}
              passing marks
            </p>

            <div className="mt-5 rounded-md border border-slate-200 bg-slate-50 p-4 space-y-2 text-sm text-slate-700">
              <p className="font-semibold text-slate-900 flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-700" />
                <span>Examination Instructions</span>
              </p>
              <p className="leading-relaxed whitespace-pre-wrap">
                {selectedExamForStart.instructions ||
                  'Answer all questions within the allotted time limit. Once submitted, answers are locked and sent automatically to the Evaluation Service.'}
              </p>
              <ul className="list-disc list-inside text-xs text-slate-600 space-y-1 pt-2">
                <li>Only one attempt is permitted per student for this examination.</li>
                <li>The countdown timer is enforced by the backend Submission Service.</li>
                <li>Answers cannot be edited after final submission or deadline expiry.</li>
              </ul>
            </div>

            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={startingExam}
                onClick={() => setSelectedExamForStart(null)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={startingExam}
                onClick={() => handleStartExam(selectedExamForStart)}
                className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {startingExam ? 'Starting...' : 'Begin Examination'}
              </button>
            </div>
          </div>
        </div>
      )}

      <ResultDetailModal
        submissionId={selectedSubmissionId}
        onClose={() => setSelectedSubmissionId(null)}
      />
    </Layout>
  );
};
