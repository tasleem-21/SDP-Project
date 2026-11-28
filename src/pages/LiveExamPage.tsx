import { ArrowLeft, ArrowRight, Check, Clock, Save, Send } from 'lucide-react';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ResultDetailModal } from '../components/ResultDetailModal';
import { api, extractApiError } from '../services/api';
import type { ExamDTO, QuestionDTO, SavedAnswerDTO, SubmissionAttemptDTO } from '../types';

function formatSeconds(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = clamped % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
}

export const LiveExamPage: React.FC = () => {
  const { attemptId } = useParams<{ attemptId: string }>();
  const navigate = useNavigate();

  const [attempt, setAttempt] = useState<SubmissionAttemptDTO | null>(null);
  const [exam, setExam] = useState<ExamDTO | null>(null);
  const [questions, setQuestions] = useState<QuestionDTO[]>([]);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [currentIndex, setCurrentIndex] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(0);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState(false);
  const [submittedResultId, setSubmittedResultId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const autoSubmittedRef = useRef(false);
  const answersRef = useRef<Record<number, string>>({});
  answersRef.current = answers;

  useEffect(() => {
    if (!attemptId) return;
    let active = true;
    setLoading(true);
    setError(null);

    api
      .get<{
        attempt: SubmissionAttemptDTO;
        exam: ExamDTO | null;
        questions: QuestionDTO[];
        savedAnswers: SavedAnswerDTO[];
        remainingSeconds: number;
      }>(`/submissions/${attemptId}`)
      .then((res) => {
        if (!active) return;
        const data = res.data;
        setAttempt(data.attempt);
        setExam(data.exam);
        setQuestions(data.questions || []);
        setRemainingSeconds(data.remainingSeconds || 0);
        const initial: Record<number, string> = {};
        for (const sa of data.savedAnswers || []) {
          initial[sa.questionId] = sa.selectedAnswer;
        }
        setAnswers(initial);
        if (data.attempt.status === 'SUBMITTED') {
          setSubmittedResultId(data.attempt.id);
        }
      })
      .catch((err) => {
        if (active) setError(extractApiError(err, 'Unable to load examination attempt.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [attemptId]);

  const handleFinalSubmit = useCallback(async () => {
    if (!attemptId || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const payloadAnswers = Object.entries(answersRef.current)
        .filter(([, val]) => val !== '')
        .map(([qId, selectedAnswer]) => ({
          questionId: Number(qId),
          selectedAnswer,
        }));

      await api.post(`/submissions/${attemptId}/submit`, {
        answers: payloadAnswers,
      });
      setConfirmSubmitOpen(false);
      setSubmittedResultId(Number(attemptId));
    } catch (err) {
      setError(extractApiError(err, 'Failed to submit examination.'));
    } finally {
      setSubmitting(false);
    }
  }, [attemptId, submitting]);

  // Countdown timer synced from backend expiresAt
  useEffect(() => {
    if (!attempt || attempt.status !== 'IN_PROGRESS' || submittedResultId) return;
    const expiresMs = new Date(attempt.expiresAt).getTime();

    const interval = setInterval(() => {
      const secsLeft = Math.max(0, Math.floor((expiresMs - Date.now()) / 1000));
      setRemainingSeconds(secsLeft);
      if (secsLeft <= 0 && !autoSubmittedRef.current) {
        autoSubmittedRef.current = true;
        handleFinalSubmit();
      }
    }, 1000);

    return () => clearInterval(interval);
  }, [attempt, submittedResultId, handleFinalSubmit]);

  const persistAnswer = async (questionId: number, selectedAnswer: string) => {
    if (!attemptId) return;
    setSaving(true);
    setError(null);
    try {
      await api.put(`/submissions/${attemptId}/answers`, {
        answers: [{ questionId, selectedAnswer }],
      });
      setLastSavedAt(new Date().toLocaleTimeString());
    } catch (err) {
      setError(extractApiError(err, 'Failed to save answer.'));
    } finally {
      setSaving(false);
    }
  };

  const handleSelectChoice = (questionId: number, value: string) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    persistAnswer(questionId, value);
  };

  const handleSaveCurrentQuestion = async () => {
    const q = questions[currentIndex];
    if (!q) return;
    const val = answers[q.id] ?? '';
    await persistAnswer(q.id, val);
  };

  const currentQuestion = questions[currentIndex];
  const answeredCount = questions.filter((q) => (answers[q.id] || '').trim().length > 0).length;
  const isUrgent = remainingSeconds > 0 && remainingSeconds <= 300;

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-8">
        <p className="text-sm text-slate-600">Loading examination session...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Focused Exam Header */}
      <header className="sticky top-0 z-20 bg-white border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-bold text-slate-900 truncate">
            {exam?.title || attempt?.examTitle || 'Live Examination'}
          </p>
          <p className="text-xs text-slate-500 truncate">
            {exam?.subject || 'Assessment'} · Attempt #{attemptId} · {answeredCount}/
            {questions.length} answered
          </p>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <div
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 font-mono text-sm font-semibold tabular-nums ${
              isUrgent
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-slate-200 bg-slate-50 text-slate-900'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>{formatSeconds(remainingSeconds)}</span>
          </div>

          <button
            type="button"
            disabled={submitting || Boolean(submittedResultId)}
            onClick={() => setConfirmSubmitOpen(true)}
            className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="w-4 h-4" />
            <span>Submit Exam</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-[1280px] w-full mx-auto p-4 sm:p-8">
        {error && (
          <div
            role="alert"
            className="mb-6 rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {submittedResultId ? (
          <div className="bg-white border border-slate-200 rounded-lg p-8 max-w-xl mx-auto text-center space-y-4">
            <h1 className="text-xl font-bold text-slate-900">Examination Submitted</h1>
            <p className="text-sm text-slate-600">
              Your answers have been locked and processed by the Evaluation Service.
            </p>
            <div className="pt-2 flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => navigate('/student')}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Back to Dashboard
              </button>
            </div>
          </div>
        ) : currentQuestion ? (
          <div className="grid lg:grid-cols-12 gap-6 items-start">
            {/* Left Question Panel */}
            <section className="lg:col-span-8 bg-white border border-slate-200 rounded-lg p-6 sm:p-8 space-y-6">
              <div className="flex items-center justify-between gap-4 border-b border-slate-200 pb-4">
                <p className="text-xs font-medium text-slate-500">
                  Question {currentIndex + 1} of {questions.length} ·{' '}
                  {currentQuestion.questionType.replace('_', ' ')} ·{' '}
                  <span className="font-mono tabular-nums">{currentQuestion.marks} marks</span>
                </p>
                <span className="text-xs text-slate-500">
                  {saving
                    ? 'Saving...'
                    : lastSavedAt
                      ? `Saved at ${lastSavedAt}`
                      : 'Auto-save ready'}
                </span>
              </div>

              <h1 className="text-lg font-semibold text-slate-900 leading-relaxed">
                {currentQuestion.questionText}
              </h1>

              {/* Answer Input by Question Type */}
              {(currentQuestion.questionType === 'MCQ' ||
                currentQuestion.questionType === 'TRUE_FALSE') && (
                <div className="space-y-3">
                  {(currentQuestion.questionType === 'TRUE_FALSE'
                    ? ['True', 'False']
                    : currentQuestion.options
                  ).map((option, idx) => {
                    const selected = answers[currentQuestion.id] === option;
                    return (
                      <label
                        key={idx}
                        className={`flex items-center gap-3.5 rounded-md border p-4 cursor-pointer transition-colors ${
                          selected
                            ? 'border-blue-700 bg-blue-50/60 text-slate-900'
                            : 'border-slate-200 bg-white hover:bg-slate-50 text-slate-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`q-${currentQuestion.id}`}
                          checked={selected}
                          onChange={() => handleSelectChoice(currentQuestion.id, option)}
                          className="h-4 w-4 text-blue-700"
                        />
                        <span className="text-sm font-medium">{option}</span>
                      </label>
                    );
                  })}
                </div>
              )}

              {currentQuestion.questionType === 'SHORT_ANSWER' && (
                <div className="space-y-3">
                  <label
                    htmlFor="short-answer-input"
                    className="block text-xs font-medium text-slate-600"
                  >
                    Write your response below and click Save Answer
                  </label>
                  <textarea
                    id="short-answer-input"
                    rows={6}
                    value={answers[currentQuestion.id] || ''}
                    onChange={(e) =>
                      setAnswers((prev) => ({
                        ...prev,
                        [currentQuestion.id]: e.target.value,
                      }))
                    }
                    onBlur={handleSaveCurrentQuestion}
                    placeholder="Type your detailed answer..."
                    className="block w-full rounded-md border border-slate-300 bg-white p-3.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              )}

              {/* Navigation Footer */}
              <div className="pt-6 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Previous</span>
                </button>

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleSaveCurrentQuestion}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Save className="w-4 h-4" />
                    <span>Save Answer</span>
                  </button>

                  {currentIndex < questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentIndex((i) => Math.min(questions.length - 1, i + 1))
                      }
                      className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
                    >
                      <span>Next</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmSubmitOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800"
                    >
                      <span>Review & Submit</span>
                      <Send className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Right Question Palette */}
            <aside className="lg:col-span-4 bg-white border border-slate-200 rounded-lg p-6 space-y-5">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">Question Navigator</h2>
                <p className="mt-1 text-xs text-slate-500">
                  {answeredCount} answered · {questions.length - answeredCount} remaining
                </p>
              </div>

              <div className="grid grid-cols-5 gap-2">
                {questions.map((q, idx) => {
                  const isCurrent = idx === currentIndex;
                  const isAnswered = (answers[q.id] || '').trim().length > 0;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setCurrentIndex(idx)}
                      className={`h-10 rounded-md border text-xs font-mono font-semibold tabular-nums flex items-center justify-center gap-0.5 transition-colors ${
                        isCurrent
                          ? 'border-blue-700 bg-blue-700 text-white'
                          : isAnswered
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>{idx + 1}</span>
                      {isAnswered && !isCurrent && <Check className="w-3 h-3" />}
                    </button>
                  );
                })}
              </div>

              <div className="pt-4 border-t border-slate-200 text-xs text-slate-500 space-y-1.5">
                <p>Current question: Blue</p>
                <p>Saved answer: Emerald</p>
                <p>Unanswered: Neutral white</p>
              </div>
            </aside>
          </div>
        ) : (
          <div className="bg-white border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-600">
            This examination has no questions available.
          </div>
        )}
      </main>

      <ConfirmDialog
        open={confirmSubmitOpen}
        title="Submit Examination"
        message={`You have answered ${answeredCount} of ${questions.length} questions. Once submitted, your responses are locked and immediately evaluated. Continue?`}
        confirmLabel="Confirm Submission"
        busy={submitting}
        onConfirm={handleFinalSubmit}
        onCancel={() => setConfirmSubmitOpen(false)}
      />

      <ResultDetailModal
        submissionId={submittedResultId}
        onClose={() => {
          setSubmittedResultId(null);
          navigate('/student');
        }}
      />
    </div>
  );
};
