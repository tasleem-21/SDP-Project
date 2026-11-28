import {
  Activity,
  Award,
  BookOpen,
  FileCheck2,
  LayoutDashboard,
  Pencil,
  Plus,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { Layout, type NavItem } from '../components/Layout';
import { ResultDetailModal } from '../components/ResultDetailModal';
import { api, extractApiError } from '../services/api';
import type {
  EvaluationResultDTO,
  ExamDTO,
  SubmissionAttemptDTO,
  UserDTO,
} from '../types';
import { ArchitectureMonitor } from './ArchitectureMonitor';

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'examiners', label: 'Examiners', icon: <UserCheck className="w-4 h-4" /> },
  { id: 'users', label: 'All Users', icon: <Users className="w-4 h-4" /> },
  { id: 'exams', label: 'Examinations', icon: <BookOpen className="w-4 h-4" /> },
  { id: 'submissions', label: 'Submissions', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 'results', label: 'Results', icon: <Award className="w-4 h-4" /> },
  { id: 'architecture', label: 'SOA & Eureka', icon: <Activity className="w-4 h-4" /> },
];

export const AdminDashboard: React.FC = () => {
  const [activeTab, setActiveTab] = useState('overview');
  const [users, setUsers] = useState<UserDTO[]>([]);
  const [exams, setExams] = useState<ExamDTO[]>([]);
  const [submissions, setSubmissions] = useState<SubmissionAttemptDTO[]>([]);
  const [results, setResults] = useState<EvaluationResultDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [roleFilter, setRoleFilter] = useState<'ALL' | 'SUPER_ADMIN' | 'EXAMINER' | 'STUDENT'>(
    'ALL',
  );
  const [searchQuery, setSearchQuery] = useState('');

  // Examiner create/edit modal state
  const [examinerModalOpen, setExaminerModalOpen] = useState(false);
  const [editingExaminer, setEditingExaminer] = useState<UserDTO | null>(null);
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formDepartment, setFormDepartment] = useState('');
  const [savingExaminer, setSavingExaminer] = useState(false);

  // Destructive confirmation & scorecard modal
  const [deleteTarget, setDeleteTarget] = useState<UserDTO | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [selectedSubmissionId, setSelectedSubmissionId] = useState<number | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersRes, examsRes, subsRes, evalsRes] = await Promise.all([
        api.get<{ users: UserDTO[] }>('/auth/users'),
        api.get<{ exams: ExamDTO[] }>('/exams'),
        api.get<{ submissions: SubmissionAttemptDTO[] }>('/submissions'),
        api.get<{ results: EvaluationResultDTO[] }>('/evaluations'),
      ]);
      setUsers(usersRes.data.users || []);
      setExams(examsRes.data.exams || []);
      setSubmissions(subsRes.data.submissions || []);
      setResults(evalsRes.data.results || []);
    } catch (err) {
      setError(extractApiError(err, 'Failed to load administrative data.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const examiners = useMemo(() => users.filter((u) => u.role === 'EXAMINER'), [users]);
  const students = useMemo(() => users.filter((u) => u.role === 'STUDENT'), [users]);
  const passRate = useMemo(() => {
    if (results.length === 0) return 0;
    const passed = results.filter((r) => r.resultStatus === 'PASS').length;
    return Math.round((passed / results.length) * 100);
  }, [results]);

  const filteredUsers = useMemo(() => {
    return users.filter((u) => {
      if (roleFilter !== 'ALL' && u.role !== roleFilter) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return (
          u.fullName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          (u.department || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [users, roleFilter, searchQuery]);

  const openCreateExaminer = () => {
    setEditingExaminer(null);
    setFormName('');
    setFormEmail('');
    setFormPassword('');
    setFormDepartment('Academic Examinations');
    setExaminerModalOpen(true);
  };

  const openEditExaminer = (examiner: UserDTO) => {
    setEditingExaminer(examiner);
    setFormName(examiner.fullName);
    setFormEmail(examiner.email);
    setFormPassword('');
    setFormDepartment(examiner.department || '');
    setExaminerModalOpen(true);
  };

  const handleSaveExaminer = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingExaminer(true);
    setError(null);
    setNotice(null);
    try {
      if (editingExaminer) {
        await api.put(`/auth/examiners/${editingExaminer.id}`, {
          fullName: formName,
          email: formEmail,
          department: formDepartment,
          ...(formPassword.trim() ? { password: formPassword } : {}),
        });
        setNotice(`Examiner account updated for ${formName}.`);
      } else {
        await api.post('/auth/examiners', {
          fullName: formName,
          email: formEmail,
          password: formPassword,
          department: formDepartment,
        });
        setNotice(`Examiner account created for ${formName}.`);
      }
      setExaminerModalOpen(false);
      await loadAll();
    } catch (err) {
      setError(extractApiError(err, 'Unable to save examiner account.'));
    } finally {
      setSavingExaminer(false);
    }
  };

  const handleToggleExaminerStatus = async (examiner: UserDTO) => {
    setError(null);
    setNotice(null);
    try {
      await api.patch(`/auth/examiners/${examiner.id}/status`, {
        isActive: !examiner.isActive,
      });
      setNotice(
        `${examiner.fullName} has been ${examiner.isActive ? 'deactivated' : 'activated'}.`,
      );
      await loadAll();
    } catch (err) {
      setError(extractApiError(err, 'Failed to update examiner status.'));
    }
  };

  const handleDeleteExaminer = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setError(null);
    setNotice(null);
    try {
      await api.delete(`/auth/examiners/${deleteTarget.id}`);
      setNotice(`Deleted examiner account ${deleteTarget.email}.`);
      setDeleteTarget(null);
      await loadAll();
    } catch (err) {
      setError(extractApiError(err, 'Failed to delete examiner.'));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Layout
      sectionTitle="Super Admin"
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
              <h1 className="text-2xl font-bold text-slate-900">Platform Overview</h1>
              <p className="mt-1 text-sm text-slate-600">
                Real-time summary aggregated across Auth, Exam, Submission, and Evaluation
                microservices.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateExaminer}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Add Examiner</span>
            </button>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Examiners</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {examiners.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {examiners.filter((e) => e.isActive).length} active
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Registered Students</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {students.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">Total accounts: {users.length}</p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Examinations</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {exams.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {exams.filter((e) => e.status === 'PUBLISHED').length} published
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5">
              <p className="text-xs text-slate-500">Submissions</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {submissions.length}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {submissions.filter((s) => s.status === 'SUBMITTED').length} finalized
              </p>
            </div>
            <div className="bg-white border border-slate-200 rounded-lg p-5 col-span-2 lg:col-span-1">
              <p className="text-xs text-slate-500">Overall Pass Rate</p>
              <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
                {passRate}%
              </p>
              <p className="mt-1 text-xs text-slate-500">{results.length} evaluated</p>
            </div>
          </div>

          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Recent Evaluation Results</h2>
              <button
                type="button"
                onClick={() => setActiveTab('results')}
                className="text-xs font-medium text-blue-700 hover:underline"
              >
                View all results
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Student</th>
                    <th className="px-6 py-3">Examination</th>
                    <th className="px-6 py-3 text-right">Score</th>
                    <th className="px-6 py-3 text-right">Percentage</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {results.slice(0, 6).map((res) => (
                    <tr key={res.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3">
                        <p className="font-medium text-slate-900">{res.studentName}</p>
                        <p className="text-xs text-slate-500">{res.studentEmail}</p>
                      </td>
                      <td className="px-6 py-3 text-slate-700">{res.examTitle}</td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-900">
                        {res.obtainedMarks} / {res.totalMarks}
                      </td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-700">
                        {res.percentage.toFixed(1)}%
                      </td>
                      <td className="px-6 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            res.resultStatus === 'PASS' ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {res.resultStatus}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedSubmissionId(res.submissionId)}
                          className="text-xs font-medium text-blue-700 hover:underline"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!loading && results.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-8 text-center text-slate-500">
                        No evaluated submissions yet. Create an examiner account or publish an exam
                        to begin.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {activeTab === 'examiners' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">Examiner Accounts</h1>
              <p className="mt-1 text-sm text-slate-600">
                Provision, update, deactivate, or remove examiner credentials.
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateExaminer}
              className="inline-flex items-center gap-2 rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Create Examiner</span>
            </button>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Full Name</th>
                    <th className="px-6 py-3">Email</th>
                    <th className="px-6 py-3">Department</th>
                    <th className="px-6 py-3">Account Status</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {examiners.map((examiner) => (
                    <tr key={examiner.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3 font-medium text-slate-900">{examiner.fullName}</td>
                      <td className="px-6 py-3 text-slate-600">{examiner.email}</td>
                      <td className="px-6 py-3 text-slate-600">{examiner.department || '—'}</td>
                      <td className="px-6 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            examiner.isActive ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {examiner.isActive ? 'Active' : 'Deactivated'}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-right">
                        <div className="inline-flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => openEditExaminer(examiner)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-blue-700"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleExaminerStatus(examiner)}
                            className="text-xs font-medium text-blue-700 hover:underline"
                          >
                            {examiner.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(examiner)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-red-700 hover:text-red-800"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!loading && examiners.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-6 py-10 text-center text-slate-500">
                        No examiner accounts provisioned yet. Click “Create Examiner” to assign
                        credentials.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'users' && (
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h1 className="text-2xl font-bold text-slate-900">All Users</h1>
              <p className="mt-1 text-sm text-slate-600">
                Complete directory of Super Admins, Examiners, and registered Students.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name, email, department..."
                className="rounded-md border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400"
              />
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
                {(['ALL', 'SUPER_ADMIN', 'EXAMINER', 'STUDENT'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setRoleFilter(r)}
                    className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap ${
                      roleFilter === r
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {r === 'ALL' ? 'All' : r.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Name</th>
                    <th className="px-6 py-3">Email</th>
                    <th className="px-6 py-3">Role</th>
                    <th className="px-6 py-3">Department</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3 text-right">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3 font-medium text-slate-900">{u.fullName}</td>
                      <td className="px-6 py-3 text-slate-600">{u.email}</td>
                      <td className="px-6 py-3 text-xs font-medium text-slate-700">
                        {u.role.replace('_', ' ')}
                      </td>
                      <td className="px-6 py-3 text-slate-600">{u.department || '—'}</td>
                      <td className="px-6 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            u.isActive ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {u.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </td>
                      <td className="px-6 py-3 text-right font-mono text-xs tabular-nums text-slate-500">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'exams' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Examinations Directory</h1>
            <p className="mt-1 text-sm text-slate-600">
              All draft, published, and archived assessments managed by Exam Service.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Examination</th>
                    <th className="px-6 py-3">Subject</th>
                    <th className="px-6 py-3 text-right">Duration</th>
                    <th className="px-6 py-3 text-right">Questions</th>
                    <th className="px-6 py-3 text-right">Marks (Pass)</th>
                    <th className="px-6 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {exams.map((exam) => (
                    <tr key={exam.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3">
                        <p className="font-medium text-slate-900">{exam.title}</p>
                        <p className="text-xs text-slate-500">
                          {new Date(exam.startTime).toLocaleString()} –{' '}
                          {new Date(exam.endTime).toLocaleString()}
                        </p>
                      </td>
                      <td className="px-6 py-3 text-slate-600">{exam.subject}</td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-700">
                        {exam.durationMinutes} min
                      </td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-700">
                        {exam.questionCount ?? 0}
                      </td>
                      <td className="px-6 py-3 text-right font-mono tabular-nums text-slate-900">
                        {exam.totalMarks} ({exam.passingMarks})
                      </td>
                      <td className="px-6 py-3">
                        <span
                          className={`text-xs font-semibold ${
                            exam.status === 'PUBLISHED'
                              ? 'text-emerald-700'
                              : exam.status === 'DRAFT'
                                ? 'text-amber-700'
                                : 'text-slate-500'
                          }`}
                        >
                          {exam.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {!loading && exams.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-8 text-center text-slate-500">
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

      {activeTab === 'submissions' && (
        <div className="space-y-6">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Submission Monitor</h1>
            <p className="mt-1 text-sm text-slate-600">
              Live examination attempts tracked by Submission Service with backend deadlines.
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="px-6 py-3">ID</th>
                    <th className="px-6 py-3">Student</th>
                    <th className="px-6 py-3">Examination</th>
                    <th className="px-6 py-3">Attempt Status</th>
                    <th className="px-6 py-3">Evaluation</th>
                    <th className="px-6 py-3 text-right">Submitted At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {submissions.map((sub) => (
                    <tr key={sub.id} className="hover:bg-slate-50">
                      <td className="px-6 py-3 font-mono text-xs text-slate-500">#{sub.id}</td>
                      <td className="px-6 py-3">
                        <p className="font-medium text-slate-900">{sub.studentName}</p>
                        <p className="text-xs text-slate-500">{sub.studentEmail}</p>
                      </td>
                      <td className="px-6 py-3 text-slate-700">{sub.examTitle}</td>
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
                      <td className="px-6 py-3 text-right font-mono text-xs tabular-nums text-slate-500">
                        {sub.submittedAt ? new Date(sub.submittedAt).toLocaleString() : 'In progress'}
                      </td>
                    </tr>
                  ))}
                  {!loading && submissions.length === 0 && (
                    <tr>
                      <td colSpan={6} className="px-6 py-8 text-center text-slate-500">
                        No student submissions recorded yet.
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
            <h1 className="text-2xl font-bold text-slate-900">Evaluation Results</h1>
            <p className="mt-1 text-sm text-slate-600">
              Automated and examiner-finalized scores computed by Evaluation Service.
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
                    <th className="px-6 py-3">Evaluated By</th>
                    <th className="px-6 py-3 text-right">Scorecard</th>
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
                      <td className="px-6 py-3 font-mono text-xs text-slate-500">
                        {r.evaluatedByInstance || '—'}
                      </td>
                      <td className="px-6 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedSubmissionId(r.submissionId)}
                          className="text-xs font-medium text-blue-700 hover:underline"
                        >
                          View / Grade
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!loading && results.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-6 py-8 text-center text-slate-500">
                        No evaluation results available yet.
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

      {/* Create / Edit Examiner Modal */}
      {examinerModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold text-slate-900">
                {editingExaminer ? 'Update Examiner Account' : 'Create Examiner Account'}
              </h3>
              <button
                type="button"
                onClick={() => setExaminerModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveExaminer} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  minLength={2}
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Prof. Meera Nair"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Email Address</label>
                <input
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder="examiner@eduassess.org"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Department</label>
                <input
                  type="text"
                  value={formDepartment}
                  onChange={(e) => setFormDepartment(e.target.value)}
                  placeholder="Distributed Systems"
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  {editingExaminer ? 'Reset Password (optional)' : 'Initial Password'}
                </label>
                <input
                  type="password"
                  required={!editingExaminer}
                  minLength={editingExaminer ? 0 : 8}
                  value={formPassword}
                  onChange={(e) => setFormPassword(e.target.value)}
                  placeholder={editingExaminer ? 'Leave blank to keep current' : 'Min 8 characters'}
                  className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div className="pt-2 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setExaminerModalOpen(false)}
                  className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingExaminer}
                  className="rounded-md bg-blue-700 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {savingExaminer ? 'Saving...' : editingExaminer ? 'Save Changes' : 'Create Examiner'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Examiner Account"
        message={`Permanently delete examiner account ${deleteTarget?.fullName} (${deleteTarget?.email})? This action cannot be undone.`}
        confirmLabel="Delete Account"
        destructive
        busy={deleting}
        onConfirm={handleDeleteExaminer}
        onCancel={() => setDeleteTarget(null)}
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
