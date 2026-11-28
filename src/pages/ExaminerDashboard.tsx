import {
  Activity,
  Award,
  BookOpen,
  Database,
  FileCheck2,
  LayoutDashboard,
  ListChecks,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Layout, type NavItem } from '../components/Layout';
import { ResultDetailModal } from '../components/ResultDetailModal';
import { api, extractApiError } from '../services/api';
import type {
  EvaluationResultDTO,
  ExamDTO,
  QuestionBankDTO,
  QuestionDTO,
  QuestionType,
  SubmissionAttemptDTO,
} from '../types';
import { ArchitectureMonitor } from './ArchitectureMonitor';

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'exams', label: 'Examinations', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'banks', label: 'Question Banks', icon: <Database className="w-4 h-4" /> },
  { id: 'submissions', label: 'Submissions', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'results', label: 'Results & Grading', icon: <Award className="w-4 h-4" /> },
  { id: 'architecture', label: 'SOA & Eureka', icon: <Activity className="w-4 h-4" /> },
];

function toDatetimeLocalValue(iso?: string, offsetHours = 0): string {
  const date = iso ? new Date(iso) : new Date(Date.now() + offsetHours * 3600_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export const ExaminerDashboard: React.FC = () => {
  const [activeTab, setActiveTab] = useState('overview');
  const [exams, setExams] = useState<ExamDTO[]>([]);
  const [banks, setBanks] = useState<QuestionBankDTO[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionAttemptDTO[]>([]);
  const [results, setResults] = useState<EvaluationResultDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Exam create/edit modal
  const [examModalOpen, setExamModalOpen] = useState(false);
  const [editingExam, setEditingExam] = useState<ExamDTO | null>(null);
  const [examTitle, setExamTitle] = useState('');
  const [examSubject, setExamSubject] = useState('');
  const [examDescription, setExamDescription] = useState('');
  const [examInstructions, setExamInstructions] = useState('');
  const [examDuration, setExamDuration] = useState('45');
  const [examPassing, setExamPassing] = useState('10');
  const [examStart, setExamStart] = useState('');
  const [examEnd, setExamEnd] = useState('');
  const [savingExam, setSavingExam] = useState(false);

  // Exam question manager drawer/modal
  const [managingExam, setManagingExam] = useState<ExamDTO | null>(null);
  const [examQuestions, setExamQuestions] = useState<QuestionDTO[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState(false);

  // Question create/edit form (shared for both Exam & Question Bank)
  const [questionModalOpen, setQuestionModalOpen] = useState(false);
  const [questionTarget, setQuestionTarget] = useState<{ examId?: number; bankId?: number }>({});
  const [editingQuestion, setEditingQuestion] = useState<QuestionDTO | null>(null);
  const [qText, setQText] = useState('');
  const [qType, setQType] = useState<QuestionType>('MCQ');
  const [qOptions, setQOptions] = useState<string[]>(['', '', '', '']);
  const [qCorrect, setQCorrect] = useState('');
  const [qMarks, setQMarks] = useState('5');
  const [savingQuestion, setSavingQuestion] = useState(false);

  // Import from bank modal
  const [importBankOpen, setImportBankOpen] = useState(false);
  const [selectedBankQuestionIds, setSelectedBankQuestionIds] = useState<number[]>([]);
  const [importingQuestions, setImportingQuestions] = useState(false);

  // Create bank modal
  const [bankModalOpen, setBankModalOpen] = useState(false);
  const [bankName, setBankName] = useState('');
  const [bankSubject, setBankSubject] = useState('');
  const [bankDescription, setBankDescription] = useState('');
  const [savingBank, setSavingBank] = useState(false);

  // Confirm delete & scorecard
  const [confirmAction, setConfirmAction] = useState<{
    title: string;
    message: string;
    onConfirm: () => Promise<void>;
  } | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [examsRes, banksRes, subsRes, evalsRes] = await Promise.all([
        api.get<{ exams: ExamDTO[] }>('/exams'),
        api.get<{ banks: QuestionBankDTO[] }>('/exams/banks/all'),
        api.get<{ submissions: SubmissionAttemptDTO[] }>('/submissions'),
        api.get<{ results: EvaluationResultDTO[] }>('/evaluations'),
      ]);
      setExams(examsRes.data.exams || []);
      setBanks(banksRes.data.banks || []);
      setSubmissions(subsRes.data.submissions || []);
      setResults(evalsRes.data.results || []);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load examiner workspace.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const loadExamQuestions = async (examId: number) => {
    setLoadingQuestions(true);
    try {
      const res = await api.get<{ exam: ExamDTO; questions: QuestionDTO[] }>(`/exams/${examId}`);
      setManagingExam(res.data.exam);
      setExamQuestions(res.data.questions || []);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load examination questions.'));
    } finally {
      setLoadingQuestions(false);
    }
  };

  const openCreateExam = () => {
    setEditingExam(null);
    setExamTitle('');
    setExamSubject('');
    setExamDescription('');
    setExamInstructions(
      'Read each question carefully. Answers are auto-saved and evaluated upon submission.',
    );
    setExamDuration('30');
    setExamPassing('5');
    setExamStart(toDatetimeLocalValue(undefined, -1));
    setExamEnd(toDatetimeLocalValue(undefined, 72));
    setExamModalOpen(true);
  };

  const openEditExam = (exam: ExamDTO) => {
    setEditingExam(exam);
    setExamTitle(exam.title);
    setExamSubject(exam.subject);
    setExamDescription(exam.description);
    setExamInstructions(exam.instructions);
    setExamDuration(String(exam.durationMinutes));
    setExamPassing(String(exam.passingMarks));
    setExamStart(toDatetimeLocalValue(exam.startTime));
    setExamEnd(toDatetimeLocalValue(exam.endTime));
    setExamModalOpen(true);
  };

  const handleSaveExam = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingExam(true);
    setError(null);
    setNotice(null);
    try {
      const payload = {
        title: examTitle,
        subject: examSubject,
        description: examDescription,
        instructions: examInstructions,
        durationMinutes: Number(examDuration),
        passingMarks: Number(examPassing),
        startTime: new Date(examStart).toISOString(),
        endTime: new Date(examEnd).toISOString(),
      };
      if (editingExam) {
        await api.put(`/exams/${editingExam.id}`, payload);
        setNotice(`Examination "${examTitle}" updated.`);
      } else {
        await api.post('/exams', payload);
        setNotice(`Examination "${examTitle}" created as draft.`);
      }
      setExamModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(extractApiError(err, 'Failed to save examination.'));
    } finally {
      setSavingExam(false);
    }
  };

  const handlePublishToggle = async (exam: ExamDTO) => {
    const nextStatus = exam.status === 'PUBLISHED' ? 'DRAFT' : 'PUBLISHED';
    setError(null);
    setNotice(null);
    try {
      await api.patch(`/exams/${exam.id}/publish`, { status: nextStatus });
      setNotice(
        `Examination "${exam.title}" is now ${nextStatus === 'PUBLISHED' ? 'Published' : 'Draft'}.`,
      );
      await loadAll();
    } catch (err) {
      setError(extractApiError(err, 'Failed to change examination status.'));
    }
  };

  const openQuestionModal = (
    target: { examId?: number; bankId?: number },
    existing?: QuestionDTO,
  ) => {
    setQuestionTarget(target);
    if (existing) {
      setEditingQuestion(existing);
      setQText(existing.questionText);
      setQType(existing.questionType);
      setQOptions(
        existing.questionType === 'MCQ'
          ? [...existing.options, '', '', '', ''].slice(0, Math.max(4, existing.options.length))
          : ['', '', '', ''],
      );
      setQCorrect(existing.correctAnswer || '');
      setQMarks(String(existing.marks));
    } else {
      setEditingQuestion(null);
      setQText('');
      setQType('MCQ');
      setQOptions(['', '', '', '']);
      setQCorrect('');
      setQMarks('5');
    }
    setQuestionModalOpen(true);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingQuestion(true);
    setError(null);
    setNotice(null);
    try {
      const cleanedOptions = qType === 'MCQ' ? qOptions.map((o) => o.trim()).filter(Boolean) : [];
      const payload = {
        examId: questionTarget.examId ?? null,
        bankId: questionTarget.bankId ?? null,
        questionText: qText,
        questionType: qType,
        options: cleanedOptions,
        correctAnswer: qCorrect,
        marks: Number(qMarks),
      };
      if (editingQuestion) {
        await api.put(`/exams/questions/${editingQuestion.id}`, payload);
        setNotice('Question updated.');
      } else {
        await api.post('/exams/questions', payload);
        setNotice('Question added.');
      }
      setQuestionModalOpen(false);
      await loadAll();
      if (managingExam) {
        await loadExamQuestions(managingExam.id);
      }
    } catch (err) {
      setError(extractApiError(err, 'Failed to save question.'));
    } finally {
      setSavingQuestion(false);
    }
  };

  const handleAssignFromBank = async () => {
    if (!managingExam || selectedBankQuestionIds.length === 0) return;
    setImportingQuestions(true);
    setError(null);
    try {
      await api.post(`/exams/${managingExam.id}/assign-questions`, {
        questionIds: selectedBankQuestionIds,
      });
      setNotice(`Assigned ${selectedBankQuestionIds.length} question(s) to ${managingExam.title}.`);
      setImportBankOpen(false);
      setSelectedBankQuestionIds([]);
      await loadAll();
      await loadExamQuestions(managingExam.id);
    } catch (err) {
      setError(extractApiError(err, 'Failed to assign questions from bank.'));
    } finally {
      setImportingQuestions(false);
    }
  };

  const handleCreateBank = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBank(true);
    setError(null);
    try {
      await api.post('/exams/banks', {
        name: bankName,
        subject: bankSubject,
        description: bankDescription,
      });
      setNotice(`Question bank "${bankName}" created.`);
      setBankModalOpen(false);
      setBankName('');
      setBankSubject('');
      setBankDescription('');
      await loadAll();
    } catch (err) {
      setError(extractApiError(err, 'Failed to create question bank.'));
    } finally {
      setSavingBank(false);
    }
  };

  const executeConfirm = async () => {
    if (!confirmAction) return;
    setConfirmBusy(true);
    try {
      await confirmAction.onConfirm();
      setConfirmAction(null);
    } catch (err) {
      setError(extractApiError(err, 'Operation failed.'));
    } finally {
      setConfirmBusy(false);
    }
  };

  const pendingManualReviews = results.filter(
    (r) => r.gradingStatus === 'PENDING_MANUAL_REVIEW',
  ).length;

  return (
    <Layout
      sectionTitle="Examiner"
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

      {activeTab === 'overview' && (
        <div className="space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Examiner Workspace</h1>
              <p className="mt-1 text-sm text-slate-600">
                Author examinations, maintain question banks, monitor submissions, and grade short
                answers.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateExam}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Create Examination</span>
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Total Examinations</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {exams.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {exams.filter((e) => e.status === 'PUBLISHED').length} published
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Question Banks</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {banks.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {banks.reduce((sum, b) => sum + b.questionCount, 0)} reusable questions
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Student Submissions</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {submissions.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {submissions.filter((s) => s.status === 'IN_PROGRESS').length} in progress
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Pending Short-Answer Review</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-700">
                {pendingManualReviews}
              </p>
              <p className="mt-1 text-xs text-slate-500">{results.length} total evaluated</p>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Recent Examinations</h2>
              <button
                type="button"
                onClick={() => setActiveTab('exams')}
                className="text-xs font-medium text-blue-700 hover:underline"
              >
                Manage all
              </button>
            </div>
            <div className="divide-y divide-slate-200">
              {exams.slice(0, 5).map((exam) => (
                <div
                  key={exam.id}
                  className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-semibold text-slate-900">{exam.title}</p>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {exam.subject} · {exam.durationMinutes} min · {exam.questionCount ?? 0}{' '}
                      questions · {exam.totalMarks} marks (pass {exam.passingMarks}) ·{' '}
                      <span
                        className={
                          exam.status === 'PUBLISHED'
                            ? 'text-emerald-700 font-semibold'
                            : 'text-amber-700 font-semibold'
                        }
                      >
                        {exam.status}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => loadExamQuestions(exam.id)}
                      className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                    >
                      Manage Questions
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePublishToggle(exam)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      {exam.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                    </button>
                  </div>
                </div>
              ))}
              {!loading && exams.length === 0 && (
                <div className="px-6 py-10 text-center text-sm text-slate-500">
                  No examinations yet. Click “Create Examination” to author your first assessment.
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {activeTab === 'exams' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Examinations</h1>
              <p className="mt-1 text-sm text-slate-600">
                Create, edit, configure questions, and publish examinations for students.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateExam}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Create Examination</span>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Examination</th>
                    <th className="px-6 py-3">Subject</th>
                    <th className="px-6 py-3 text-right">Duration</th>
                    <th className="px-6 py-3 text-right">Questions / Marks</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {exams.map((exam) => (
                    <tr key={exam.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3">
                        <p className="font-medium text-slate-900">{exam.title}</p>
                        <p className="text-xs text-slate-500">
                          {new Date(exam.startTime).toLocaleDateString()} –{' '}
                          {new Date(exam.endTime).toLocaleDateString()}
                        </p>
                      </td>
                      <td className="px-6 py-3 text-slate-600">{exam.subject}</td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-700">
                        {exam.durationMinutes} min
                      </td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-900">
                        {exam.questionCount ?? 0} Q · {exam.totalMarks} pts
                      </td>
                      <td className="px-6 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            exam.status === 'PUBLISHED' ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {exam.status}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-right">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => loadExamQuestions(exam.id)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                          >
                            <ListChecks className="w-3.5 h-3.5" />
                            <span>Questions</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditExam(exam)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-blue-700"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handlePublishToggle(exam)}
                            className="text-xs font-medium text-emerald-700 hover:underline whitespace-nowrap"
                          >
                            {exam.status === 'PUBLISHED' ? 'Unpublish' : 'Publish'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmAction({
                                title: 'Delete Examination',
                                message: `Delete "${exam.title}" and all its assigned questions?`,
                                onConfirm: async () => {
                                  await api.delete(`/exams/${exam.id}`);
                                  setNotice(`Deleted "${exam.title}".`);
                                  await loadAll();
                                },
                              })
                            }
                            className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!loading && exams.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                        No examinations created yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'banks' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Question Banks</h1>
              <p className="mt-1 text-sm text-slate-600">
                Build reusable subject-wise libraries of MCQ, True/False, and Short Answer items.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setBankModalOpen(true)}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Create Question Bank</span>
            </button>
          </div>

          <div className="space-y-4">
            {banks.map((bank) => (
              <section
                key={bank.id}
                className="bg-white border border-slate-200 rounded-lg overflow-hidden"
              >
                <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-slate-900">{bank.name}</h2>
                    <p className="text-xs text-slate-500">
                      {bank.subject} · {bank.questionCount} question(s)
                      {bank.description ? ` · ${bank.description}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => openQuestionModal({ bankId: bank.id })}
                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Question</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setConfirmAction({
                          title: 'Delete Question Bank',
                          message: `Delete question bank "${bank.name}"?`,
                          onConfirm: async () => {
                            await api.delete(`/exams/banks/${bank.id}`);
                            setNotice(`Deleted bank "${bank.name}".`);
                            await loadAll();
                          },
                        })
                      }
                      className="text-xs font-medium text-red-700 hover:underline"
                    >
                      Delete Bank
                    </button>
                  </div>
                </div>
                <div className="divide-y divide-slate-200">
                  {bank.questions.map((q, idx) => (
                    <div
                      key={q.id}
                      className="px-6 py-3.5 flex items-start justify-between gap-4 text-sm"
                    >
                      <div className="space-y-1">
                        <p className="text-xs text-slate-500">
                          #{idx + 1} · {q.questionType.replace('_', ' ')} ·{' '}
                          <span className="font-mono tabular-nums">{q.marks} marks</span>
                        </p>
                        <p className="font-medium text-slate-900">{q.questionText}</p>
                        <p className="text-xs text-emerald-700">
                          Correct Answer: {q.correctAnswer}
                        </p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => openQuestionModal({ bankId: bank.id }, q)}
                          className="text-xs font-medium text-slate-700 hover:text-blue-700"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              title: 'Delete Question',
                              message: 'Remove this question from the question bank?',
                              onConfirm: async () => {
                                await api.delete(`/exams/questions/${q.id}`);
                                setNotice('Question deleted.');
                                await loadAll();
                              },
                            })
                          }
                          className="text-xs font-medium text-red-700 hover:underline"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                  {bank.questions.length === 0 && (
                    <p className="px-6 py-6 text-xs text-slate-500">
                      No questions in this bank yet. Click “Add Question” above.
                    </p>
                  )}
                </div>
              </section>
            ))}
            {!loading && banks.length === 0 && (
              <div className="bg-white border border-slate-200 rounded-lg p-10 text-center text-sm text-slate-500">
                No question banks created yet. Click “Create Question Bank” to get started.
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'submissions' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Student Submissions</h1>
            <p className="mt-1 text-sm text-slate-600">
              Monitor live attempts, submission timestamps, and evaluation pipeline status.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Attempt</th>
                    <th className="px-6 py-3">Student</th>
                    <th className="px-6 py-3">Examination</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Evaluation</th>
                    <th className="px-6 py-3 text-right">Submitted At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {submissions.map((s) => (
                    <tr key={s.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3 font-mono text-xs text-slate-500">#{s.id}</td>
                      <td className="px-6 py-3">
                        <p className="font-medium text-slate-900">{s.studentName}</p>
                        <p className="text-xs text-slate-500">{s.studentEmail}</p>
                      </td>
                      <td className="px-6 py-3 text-slate-700">{s.examTitle}</td>
                      <td className="px-6 py-3 text-xs font-semibold text-slate-700">
                        {s.status.replace('_', ' ')}
                      </td>
                      <td className="px-6 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            s.evaluationStatus === 'EVALUATED'
                              ? 'text-emerald-700'
                              : s.evaluationStatus === 'FAILED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {s.evaluationStatus}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-right font-mono text-xs tabular-nums text-slate-500">
                        {s.submittedAt ? new Date(s.submittedAt).toLocaleString() : 'Active'}
                      </td>
                    </tr>
                  ))}
                  {!loading && submissions.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-10 text-center text-slate-500">
                        No submissions yet.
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
            <h1 className="text-2xl font-bold text-slate-900">Results & Short-Answer Grading</h1>
            <p className="mt-1 text-sm text-slate-600">
              Review automated scores and grade open-ended short-answer submissions.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Student</th>
                    <th className="px-6 py-3">Examination</th>
                    <th className="px-6 py-3 text-right">Marks</th>
                    <th className="px-6 py-3 text-right">Percentage</th>
                    <th className="px-6 py-3">Verdict</th>
                    <th className="px-6 py-3">Grading State</th>
                    <th className="px-6 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {results.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3">
                        <p className="font-medium text-slate-900">{r.studentName}</p>
                        <p className="text-xs text-slate-500">{r.studentEmail}</p>
                      </td>
                      <td className="px-6 py-3 text-slate-700">{r.examTitle}</td>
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
                        {r.gradingStatus === 'PENDING_MANUAL_REVIEW' ? (
                          <span className="font-semibold text-amber-700">Needs Manual Grade</span>
                        ) : (
                          r.gradingStatus.replace('_', ' ')
                        )}
                      </td>
                      <td className="px-6 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedSubmissionId(r.submissionId)}
                          className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                        >
                          {r.gradingStatus === 'PENDING_MANUAL_REVIEW' ? 'Grade Now' : 'View Details'}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!loading && results.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-6 py-10 text-center text-slate-500">
                        No evaluated results yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'architecture' && <ArchitectureMonitor />}

      {/* Create / Edit Exam Modal */}
      {examModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editingExam ? 'Edit Examination' : 'Create Examination'}
              </h3>
              <button
                type="button"
                onClick={() => setExamModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveExam} className="mt-5 space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Title</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={examTitle}
                    onChange={(e) => setExamTitle(e.target.value)}
                    placeholder="SOA & Microservices Midterm"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Subject</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    value={examSubject}
                    onChange={(e) => setExamSubject(e.target.value)}
                    placeholder="24SDCS03A Microservices"
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Description</label>
                <textarea
                  rows={2}
                  value={examDescription}
                  onChange={(e) => setExamDescription(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Student Instructions
                </label>
                <textarea
                  rows={2}
                  value={examInstructions}
                  onChange={(e) => setExamInstructions(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Duration (minutes)
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={480}
                    value={examDuration}
                    onChange={(e) => setExamDuration(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Passing Marks</label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={examPassing}
                    onChange={(e) => setExamPassing(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Start Window</label>
                  <input
                    type="datetime-local"
                    required
                    value={examStart}
                    onChange={(e) => setExamStart(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">End Window</label>
                  <input
                    type="datetime-local"
                    required
                    value={examEnd}
                    onChange={(e) => setExamEnd(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setExamModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingExam}
                  className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {savingExam ? 'Saving...' : editingExam ? 'Save Changes' : 'Create Examination'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manage Exam Questions Modal */}
      {managingExam && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Questions — {managingExam.title}
                </h3>
                <p className="text-xs text-slate-500">
                  {examQuestions.length} question(s) · Total Marks:{' '}
                  <span className="font-mono tabular-nums">{managingExam.totalMarks}</span> ·
                  Passing:{' '}
                  <span className="font-mono tabular-nums">{managingExam.passingMarks}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBankQuestionIds([]);
                    setImportBankOpen(true);
                  }}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  Import from Bank
                </button>
                <button
                  type="button"
                  onClick={() => openQuestionModal({ examId: managingExam.id })}
                  className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Question</span>
                </button>
                <button
                  type="button"
                  onClick={() => setManagingExam(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
              {loadingQuestions ? (
                <p className="text-sm text-slate-500">Loading questions...</p>
              ) : examQuestions.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-10">
                  No questions added yet. Add a question directly or import from a question bank.
                </p>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                  {examQuestions.map((q, idx) => (
                    <div key={q.id} className="p-4 flex items-start justify-between gap-4">
                      <div className="space-y-1.5">
                        <p className="text-xs text-slate-500">
                          Q{idx + 1} · {q.questionType.replace('_', ' ')} ·{' '}
                          <span className="font-mono tabular-nums">{q.marks} marks</span>
                        </p>
                        <p className="text-sm font-medium text-slate-900">{q.questionText}</p>
                        {q.options.length > 0 && (
                          <ul className="text-xs text-slate-600 list-disc list-inside space-y-0.5">
                            {q.options.map((opt, oi) => (
                              <li
                                key={oi}
                                className={
                                  opt === q.correctAnswer ? 'font-semibold text-emerald-700' : ''
                                }
                              >
                                {opt} {opt === q.correctAnswer ? '(Correct)' : ''}
                              </li>
                            ))}
                          </ul>
                        )}
                        {q.questionType === 'SHORT_ANSWER' && (
                          <p className="text-xs text-slate-600">
                            Reference Answer: <span className="font-medium">{q.correctAnswer}</span>
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <button
                          type="button"
                          onClick={() => openQuestionModal({ examId: managingExam.id }, q)}
                          className="text-xs font-medium text-slate-700 hover:text-blue-700"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfirmAction({
                              title: 'Delete Question',
                              message: 'Remove this question from the examination?',
                              onConfirm: async () => {
                                await api.delete(`/exams/questions/${q.id}`);
                                setNotice('Question removed.');
                                await loadAll();
                                await loadExamQuestions(managingExam.id);
                              },
                            })
                          }
                          className="text-xs font-medium text-red-700 hover:underline"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Import Questions From Bank Modal */}
      {importBankOpen && managingExam && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-2xl max-h-[85vh] flex flex-col rounded-lg border border-slate-200 bg-white shadow-xl">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">
                Assign Bank Questions to {managingExam.title}
              </h3>
              <button
                type="button"
                onClick={() => setImportBankOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-6 space-y-4">
              {banks.length === 0 ? (
                <p className="text-sm text-slate-500">No question banks available.</p>
              ) : (
                banks.map((bank) => (
                  <div key={bank.id} className="space-y-2">
                    <p className="text-xs font-semibold text-slate-700">
                      {bank.name} · {bank.subject}
                    </p>
                    <div className="divide-y divide-slate-200 border border-slate-200 rounded-md">
                      {bank.questions.map((q) => {
                        const checked = selectedBankQuestionIds.includes(q.id);
                        return (
                          <label
                            key={q.id}
                            className="flex items-start gap-3 p-3 cursor-pointer hover:bg-slate-50"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setSelectedBankQuestionIds((prev) =>
                                  checked ? prev.filter((id) => id !== q.id) : [...prev, q.id],
                                )
                              }
                              className="mt-1"
                            />
                            <div className="text-xs">
                              <p className="font-medium text-slate-900">{q.questionText}</p>
                              <p className="text-slate-500">
                                {q.questionType.replace('_', ' ')} · {q.marks} marks
                              </p>
                            </div>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
            <div className="px-6 py-4 border-t border-slate-200 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setImportBankOpen(false)}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={importingQuestions || selectedBankQuestionIds.length === 0}
                onClick={handleAssignFromBank}
                className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                {importingQuestions
                  ? 'Assigning...'
                  : `Assign ${selectedBankQuestionIds.length} Selected`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Question Modal */}
      {questionModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editingQuestion ? 'Edit Question' : 'Add Question'}
              </h3>
              <button
                type="button"
                onClick={() => setQuestionModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveQuestion} className="mt-5 space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Question Type</label>
                  <select
                    value={qType}
                    onChange={(e) => {
                      const next = e.target.value as QuestionType;
                      setQType(next);
                      if (next === 'TRUE_FALSE') setQCorrect('True');
                      else setQCorrect('');
                    }}
                    className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="MCQ">Multiple Choice (MCQ)</option>
                    <option value="TRUE_FALSE">True / False</option>
                    <option value="SHORT_ANSWER">Short Answer (Manual Grade)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Marks</label>
                  <input
                    type="number"
                    required
                    min={1}
                    max={100}
                    value={qMarks}
                    onChange={(e) => setQMarks(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700">Question Prompt</label>
                <textarea
                  rows={3}
                  required
                  minLength={3}
                  value={qText}
                  onChange={(e) => setQText(e.target.value)}
                  placeholder="Enter the question statement..."
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              {qType === 'MCQ' && (
                <div className="space-y-2.5">
                  <label className="block text-xs font-medium text-slate-700">
                    Answer Options (select the radio next to the correct option)
                  </label>
                  {qOptions.map((opt, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <input
                        type="radio"
                        name="mcq-correct"
                        checked={Boolean(opt.trim()) && qCorrect === opt.trim()}
                        onChange={() => setQCorrect(opt.trim())}
                        aria-label={`Mark option ${idx + 1} as correct`}
                      />
                      <input
                        type="text"
                        required={idx < 2}
                        value={opt}
                        onChange={(e) => {
                          const val = e.target.value;
                          const prevTrim = qOptions[idx].trim();
                          const next = [...qOptions];
                          next[idx] = val;
                          setQOptions(next);
                          if (qCorrect === prevTrim && prevTrim) {
                            setQCorrect(val.trim());
                          }
                        }}
                        placeholder={`Option ${idx + 1}`}
                        className="flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm"
                      />
                    </div>
                  ))}
                </div>
              )}

              {qType === 'TRUE_FALSE' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">Correct Answer</label>
                  <select
                    value={qCorrect || 'True'}
                    onChange={(e) => setQCorrect(e.target.value)}
                    className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
                  >
                    <option value="True">True</option>
                    <option value="False">False</option>
                  </select>
                </div>
              )}

              {qType === 'SHORT_ANSWER' && (
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Expected / Reference Rubric Answer
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={qCorrect}
                    onChange={(e) => setQCorrect(e.target.value)}
                    placeholder="Key points expected in a full-credit response..."
                    className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}

              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setQuestionModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingQuestion}
                  className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {savingQuestion ? 'Saving...' : 'Save Question'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Question Bank Modal */}
      {bankModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">Create Question Bank</h3>
              <button
                type="button"
                onClick={() => setBankModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateBank} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Bank Name</label>
                <input
                  type="text"
                  required
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  placeholder="Distributed Systems Core"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Subject</label>
                <input
                  type="text"
                  required
                  value={bankSubject}
                  onChange={(e) => setBankSubject(e.target.value)}
                  placeholder="SOA & Microservices"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Description</label>
                <textarea
                  rows={2}
                  value={bankDescription}
                  onChange={(e) => setBankDescription(e.target.value)}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setBankModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBank}
                  className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {savingBank ? 'Creating...' : 'Create Bank'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmAction)}
        title={confirmAction?.title || ''}
        message={confirmAction?.message || ''}
        confirmLabel="Delete"
        destructive
        busy={confirmBusy}
        onConfirm={executeConfirm}
        onCancel={() => setConfirmAction(null)}
      />

      <ResultDetailModal
        submissionId={selectedSubmissionId}
        canGradeShortAnswers
        onClose={() => setSelectedSubmissionId(null)}
        onGraded={() => loadAll()}
      />
    </Layout>
  );
};
