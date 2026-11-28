import { CheckCircle2, X, XCircle } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { api, extractApiError } from '../services/api';
import type { EvaluationResultDTO } from '../types';

interface ResultDetailModalProps {
  submissionId: number | null;
  canGradeShortAnswers?: boolean;
  onClose: () => void;
  onGraded?: (updated: EvaluationResultDTO) => void;
}

export const ResultDetailModal: React.FC<ResultDetailModalProps> = ({
  submissionId,
  canGradeShortAnswers = false,
  onClose,
  onGraded,
}) => {
  const [result, setResult] = useState<EvaluationResultDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingGrades, setSavingGrades] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [draftMarks, setDraftMarks] = useState<Record<number, string>>({});
  const [draftFeedback, setDraftFeedback] = useState<Record<number, string>>({});

  useEffect(() => {
    if (!submissionId) {
      setResult(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    setSaveMessage(null);
    api
      .get<{ result: EvaluationResultDTO }>(`/evaluations/submission/${submissionId}`)
      .then((res) => {
        if (!active) return;
        const data = res.data.result;
        setResult(data);
        const marksInit: Record<number, string> = {};
        const fbInit: Record<number, string> = {};
        for (const qs of data.questionScores || []) {
          if (qs.questionType === 'SHORT_ANSWER') {
            marksInit[qs.id] = String(qs.awardedMarks);
            fbInit[qs.id] = qs.examinerFeedback || '';
          }
        }
        setDraftMarks(marksInit);
        setDraftFeedback(fbInit);
      })
      .catch((err) => {
        if (active) setError(extractApiError(err, 'Unable to load evaluation scorecard.'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [submissionId]);

  if (!submissionId) return null;

  const shortAnswerScores = (result?.questionScores || []).filter(
    (s) => s.questionType === 'SHORT_ANSWER',
  );

  const handleSaveManualGrades = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result || shortAnswerScores.length === 0) return;
    setSavingGrades(true);
    setError(null);
    setSaveMessage(null);
    try {
      const grades = shortAnswerScores.map((s) => ({
        questionScoreId: s.id,
        awardedMarks: Number(draftMarks[s.id] ?? 0),
        examinerFeedback: draftFeedback[s.id] || '',
      }));
      const res = await api.put<{ result: EvaluationResultDTO }>(
        `/evaluations/${result.id}/grade-short-answers`,
        { grades },
      );
      setResult(res.data.result);
      setSaveMessage('Manual grades saved and final score recalculated.');
      if (onGraded) onGraded(res.data.result);
    } catch (err) {
      setError(extractApiError(err, 'Failed to save manual grades.'));
    } finally {
      setSavingGrades(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <div>
            <h3 className="text-lg font-bold text-slate-900">
              {result ? result.examTitle : 'Evaluation Scorecard'}
            </h3>
            {result && (
              <p className="mt-0.5 text-xs text-slate-500">
                {result.studentName} ({result.studentEmail}) · Submission #{result.submissionId} ·
                Evaluated by {result.evaluatedByInstance || 'evaluation-service'}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-500 hover:text-slate-900"
            aria-label="Close scorecard"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {loading && <p className="text-sm text-slate-500">Loading evaluation scorecard...</p>}
          {error && (
            <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}
          {saveMessage && (
            <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              {saveMessage}
            </div>
          )}

          {result && (
            <>
              {/* Score Summary Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 border border-slate-200 rounded-md p-4 bg-slate-50">
                <div>
                  <p className="text-xs text-slate-500">Score Obtained</p>
                  <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                    {result.obtainedMarks} / {result.totalMarks}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Percentage</p>
                  <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                    {result.percentage.toFixed(1)}%
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Passing Threshold</p>
                  <p className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
                    {result.passingMarks} marks
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Result Verdict</p>
                  <p
                    className={`mt-1 text-xl font-bold ${
                      result.resultStatus === 'PASS' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {result.resultStatus}
                  </p>
                  <p className="text-xs text-slate-500">
                    {result.gradingStatus === 'PENDING_MANUAL_REVIEW'
                      ? 'Awaiting short-answer review'
                      : result.gradingStatus === 'FINALIZED'
                        ? 'Finalized by examiner'
                        : 'Auto-graded'}
                  </p>
                </div>
              </div>

              {/* Per-Question Evaluation Breakdown */}
              <form onSubmit={handleSaveManualGrades} className="space-y-4">
                <h4 className="text-sm font-semibold text-slate-900">
                  Question-by-Question Breakdown
                </h4>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {(result.questionScores || []).map((qs, idx) => (
                    <div key={qs.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <p className="text-xs text-slate-500">
                            Question {idx + 1} · {qs.questionType.replace('_', ' ')} · Max{' '}
                            <span className="font-mono tabular-nums">{qs.maxMarks}</span> marks
                          </p>
                          <p className="mt-1 text-sm font-medium text-slate-900">
                            {qs.questionText}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 font-mono tabular-nums text-sm font-semibold">
                          {qs.needsManualReview ? (
                            <span className="text-amber-700">Pending Review</span>
                          ) : qs.isCorrect ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700">
                              <CheckCircle2 className="w-4 h-4" />
                              {qs.awardedMarks}/{qs.maxMarks}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-red-700">
                              <XCircle className="w-4 h-4" />
                              {qs.awardedMarks}/{qs.maxMarks}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="grid sm:grid-cols-2 gap-3 text-xs">
                        <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                          <span className="text-slate-500 block">Student Response</span>
                          <span className="mt-1 block text-slate-900 font-medium whitespace-pre-wrap">
                            {qs.studentAnswer || '(No answer submitted)'}
                          </span>
                        </div>
                        <div className="bg-slate-50 border border-slate-200 rounded p-2.5">
                          <span className="text-slate-500 block">Expected / Reference Answer</span>
                          <span className="mt-1 block text-slate-900 font-medium whitespace-pre-wrap">
                            {qs.correctAnswer}
                          </span>
                        </div>
                      </div>

                      {qs.examinerFeedback && !canGradeShortAnswers && (
                        <p className="text-xs text-slate-600">
                          Examiner feedback: {qs.examinerFeedback}
                        </p>
                      )}

                      {canGradeShortAnswers && qs.questionType === 'SHORT_ANSWER' && (
                        <div className="pt-2 grid sm:grid-cols-3 gap-3 items-end">
                          <div>
                            <label className="block text-xs font-medium text-slate-700">
                              Awarded Marks (0 – {qs.maxMarks})
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={qs.maxMarks}
                              step="0.5"
                              required
                              value={draftMarks[qs.id] ?? String(qs.awardedMarks)}
                              onChange={(e) =>
                                setDraftMarks((prev) => ({ ...prev, [qs.id]: e.target.value }))
                              }
                              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div className="sm:col-span-2">
                            <label className="block text-xs font-medium text-slate-700">
                              Examiner Feedback (Optional)
                            </label>
                            <input
                              type="text"
                              value={draftFeedback[qs.id] ?? ''}
                              onChange={(e) =>
                                setDraftFeedback((prev) => ({ ...prev, [qs.id]: e.target.value }))
                              }
                              placeholder="Notes on completeness or reasoning"
                              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {canGradeShortAnswers && shortAnswerScores.length > 0 && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingGrades}
                      className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      {savingGrades ? 'Saving Grades...' : 'Save Short-Answer Grades & Recalculate'}
                    </button>
                  </div>
                )}
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
