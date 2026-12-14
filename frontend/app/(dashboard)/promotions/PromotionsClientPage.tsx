'use client';

import { useEffect, useState } from 'react';
import { Alert, Badge, Button } from '@/components/ui';
import { ArrowUpCircle, CheckCircle2, Loader2, Wand2 } from 'lucide-react';

type ClassItem = { id: string; name: string; level: string; classNumber: number; _count?: { students: number } };
type Student = { id: string; studentId: string; firstName: string; lastName: string };
type Action = 'PROMOTE' | 'REPEAT' | 'WITHDRAW';
type Suggestion = { action: Action | null; average: number | null; reason: string };
type TermRef = { id: string; name: string; year: number } | null;
type PromotionContext = { currentTerm: TermRef; isThirdTerm: boolean; resultsTerm: TermRef; passMark: number };
type PlanRow = { id: string; studentId: string; name: string; average: number | null };
type PlanEntry = {
  classId: string; className: string; target: { id: string; name: string } | null;
  promote: PlanRow[]; repeat: PlanRow[]; leave: PlanRow[]; skipped: string | null;
};
type AutoResult = { summary: { resultsTerm: string | null; promote: number; repeat: number; leave: number }; plan: PlanEntry[] };

const API = process.env.NEXT_PUBLIC_API_URL;

export default function PromotionsClientPage() {
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [allClasses, setAllClasses] = useState<ClassItem[]>([]);
  // per-student destination override (empty = use the class-wide destination)
  const [studentTargets, setStudentTargets] = useState<Record<string, string>>({});
  const [sourceClassId, setSourceClassId] = useState('');
  const [targetClassId, setTargetClassId] = useState('');
  const [students, setStudents] = useState<Student[]>([]);
  const [decisions, setDecisions] = useState<Record<string, Action>>({});
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [draftId, setDraftId] = useState('');
  const [suggestions, setSuggestions] = useState<Record<string, Suggestion>>({});
  const [alreadyPromotedCount, setAlreadyPromotedCount] = useState(0);
  const [ctx, setCtx] = useState<PromotionContext | null>(null);
  const [autoPreview, setAutoPreview] = useState<AutoResult | null>(null);
  const [graduateTopClass, setGraduateTopClass] = useState(false);
  const [autoBusy, setAutoBusy] = useState(false);

  const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('accessToken')}` });

  useEffect(() => {
    fetch(`${API}/promotions/classes`, { headers: auth() })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || 'Failed to load classes');
        setClasses(data.classes || []);
        setAllClasses(data.allClasses || data.classes || []);
      })
      .catch((err) => setError(err.message));
    fetch(`${API}/promotions/context`, { headers: auth() })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => data && setCtx(data))
      .catch(() => {});
  }, []);

  const loadClasses = async () => {
    const res = await fetch(`${API}/promotions/classes`, { headers: auth() });
    const data = await res.json();
    if (res.ok) { setClasses(data.classes || []); setAllClasses(data.allClasses || data.classes || []); }
  };

  const runAuto = async (dryRun: boolean) => {
    setError(''); setMessage('');
    if (!dryRun && !confirm('Run auto-promotion for ALL classes now? Student classes and IDs will be updated.')) return;
    setAutoBusy(true);
    try {
      const res = await fetch(`${API}/promotions/auto`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ dryRun, graduateTopClass }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Auto-promotion failed');
      if (dryRun) {
        setAutoPreview(data);
      } else {
        setAutoPreview(null);
        setMessage(`Auto-promotion complete: ${data.summary.promote} promoted, ${data.summary.repeat} repeating${data.summary.leave ? `, ${data.summary.leave} completed` : ''}.`);
        await loadClasses();
        if (sourceClassId) await loadRoster(sourceClassId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Auto-promotion failed');
    } finally {
      setAutoBusy(false);
    }
  };

  const loadRoster = async (classId: string) => {
    setSourceClassId(classId);
    setTargetClassId('');
    setStudents([]);
    setMessage('');
    setError('');
    if (!classId) return;
    setLoading(true);
    try {
      const res = await fetch(`${API}/promotions/roster?classId=${encodeURIComponent(classId)}`, { headers: auth() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to load roster');
      setStudents(data.students || []);
      setTargetClassId(data.suggestedTarget?.id || '');
      setDraftId(data.draft?.id || '');
      setSuggestions(data.suggestions || {});
      setAlreadyPromotedCount(data.alreadyPromotedCount || 0);
      const saved: Record<string, Action> = {};
      const savedTargets: Record<string, string> = {};
      for (const decision of data.draft?.decisions || []) {
        saved[decision.studentId] = decision.action;
        if (decision.action === 'PROMOTE' && decision.targetClassId && decision.targetClassId !== data.suggestedTarget?.id) {
          savedTargets[decision.studentId] = decision.targetClassId;
        }
      }
      setStudentTargets(savedTargets);
      const sug: Record<string, Suggestion> = data.suggestions || {};
      // Saved draft wins; otherwise pre-fill from Third Term results (pass → promote, fail → repeat)
      setDecisions(Object.fromEntries((data.students || []).map((student: Student) => [
        student.id,
        saved[student.id] || sug[student.id]?.action || 'PROMOTE',
      ])));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load roster');
    } finally {
      setLoading(false);
    }
  };

  const setAction = (studentId: string, action: Action) =>
    setDecisions((current) => ({ ...current, [studentId]: action }));

  const saveDraft = async () => {
    setError('');
    setMessage('');
    if (!sourceClassId || !students.length) return setError('Select a class with active students.');
    if (students.some((student) => decisions[student.id] === 'PROMOTE' && !(studentTargets[student.id] || targetClassId))) {
      return setError('Choose a destination class for promoted students.');
    }
    setSaving(true);
    try {
      const res = await fetch(`${API}/promotions/drafts`, {
        method: 'POST',
        headers: { ...auth(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceClassId,
          decisions: students.map((student) => ({
            studentId: student.id,
            action: decisions[student.id] || 'PROMOTE',
            targetClassId: decisions[student.id] === 'PROMOTE' ? (studentTargets[student.id] || targetClassId) : undefined,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not save recommendations');
      setDraftId(data.batch.id);
      setMessage('Recommendations saved. An administrator must finalize this promotion.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save recommendations');
    } finally {
      setSaving(false);
    }
  };

  const finalize = async () => {
    if (!draftId || !confirm('Finalize this promotion? Student classes and portal IDs will be updated.')) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`${API}/promotions/${draftId}/finalize`, { method: 'POST', headers: auth() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Could not finalize promotion');
      setMessage('Promotion finalized successfully. Student IDs and portal phones were synchronized.');
      await loadRoster(sourceClassId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not finalize promotion');
    } finally {
      setSaving(false);
    }
  };

  const isAdmin = typeof window !== 'undefined' && JSON.parse(localStorage.getItem('user') || '{}').role === 'ADMIN';
  const selectedTarget = allClasses.find((item) => item.id === targetClassId);
  const destinations = allClasses.filter((item) => item.id !== sourceClassId);

  /** One dropdown per student: "Promote to <class>", "Repeat", "Withdraw" */
  const decisionValue = (studentId: string) => {
    const action = decisions[studentId] || 'PROMOTE';
    return action === 'PROMOTE' ? `PROMOTE:${studentTargets[studentId] || targetClassId}` : action;
  };
  const onDecisionChange = (studentId: string, value: string) => {
    if (value.startsWith('PROMOTE:')) {
      const cid = value.slice('PROMOTE:'.length);
      setAction(studentId, 'PROMOTE');
      setStudentTargets((cur) => {
        const next = { ...cur };
        if (!cid || cid === targetClassId) delete next[studentId]; else next[studentId] = cid;
        return next;
      });
    } else {
      setAction(studentId, value as Action);
    }
  };

  return (
    <main className="p-4 md:p-8 max-w-6xl mx-auto space-y-6">
      <div>
        <div className="flex items-center gap-3">
          <ArrowUpCircle className="w-7 h-7 text-teal-600" />
          <h1 className="text-2xl font-bold text-gray-900">Student Promotions</h1>
        </div>
        <p className="text-sm text-gray-500 mt-1">Promotions are done after Third Term. Decisions are pre-filled from Third Term results (average of {ctx?.passMark ?? 50}% or above = promote).</p>
      </div>

      {ctx && !ctx.isThirdTerm && (
        <Alert
          type="info"
          message={`The current term is ${ctx.currentTerm ? `${ctx.currentTerm.name} ${ctx.currentTerm.year}` : 'not set'}. Promotions normally happen after Third Term results are generated.`}
        />
      )}

      {isAdmin && (
        <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
          <div className="flex items-start gap-3">
            <Wand2 className="w-5 h-5 text-teal-600 mt-0.5" />
            <div>
              <h2 className="font-semibold text-gray-900">Auto-promotion (all classes)</h2>
              <p className="text-sm text-gray-500">
                Moves every student up one class using {ctx?.resultsTerm ? `${ctx.resultsTerm.name} ${ctx.resultsTerm.year}` : 'Third Term'} results.
                Students below the pass mark (or marked &quot;Repeat&quot; on the Results page) stay in their class.
                Classes already promoted this cycle are skipped.
              </p>
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={graduateTopClass} onChange={(e) => { setGraduateTopClass(e.target.checked); setAutoPreview(null); }} />
            Top class has completed school (mark them as left)
          </label>
          <div className="flex flex-wrap gap-3">
            <Button variant="secondary" onClick={() => runAuto(true)} disabled={autoBusy || (ctx !== null && !ctx.isThirdTerm)}>
              {autoBusy && !autoPreview ? 'Checking...' : 'Preview auto-promotion'}
            </Button>
            {autoPreview && (
              <Button onClick={() => runAuto(false)} disabled={autoBusy || autoPreview.summary.promote + autoPreview.summary.repeat + autoPreview.summary.leave === 0}>
                {autoBusy ? 'Promoting...' : `Promote now (${autoPreview.summary.promote} students)`}
              </Button>
            )}
          </div>
          {autoPreview && (
            <div className="overflow-x-auto border rounded-xl">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-left">
                  <tr><th className="p-3">Class</th><th className="p-3">Moves to</th><th className="p-3">Promote</th><th className="p-3">Repeat</th><th className="p-3">Notes</th></tr>
                </thead>
                <tbody>
                  {autoPreview.plan.map((p) => (
                    <tr key={p.classId} className="border-t align-top">
                      <td className="p-3 font-medium">{p.className}</td>
                      <td className="p-3 text-gray-600">{p.target?.name ?? (p.leave.length ? 'Completed school' : '—')}</td>
                      <td className="p-3">{p.promote.length || (p.leave.length ? p.leave.length : '—')}</td>
                      <td className="p-3">
                        {p.repeat.length ? (
                          <span title={p.repeat.map((r) => `${r.name} (${r.average ?? '—'})`).join(', ')}>
                            {p.repeat.length}: {p.repeat.map((r) => r.name).join(', ')}
                          </span>
                        ) : '—'}
                      </td>
                      <td className="p-3 text-gray-500">{p.skipped ?? ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {error && <Alert type="error" message={error} onDismiss={() => setError('')} />}
      {message && <Alert type="success" message={message} onDismiss={() => setMessage('')} />}

      <section className="bg-white rounded-2xl border border-gray-200 p-5 space-y-4">
        <label className="block text-sm font-medium text-gray-700">
          Select class to review
          <select className="mt-1 w-full rounded-lg border-gray-300 p-3" value={sourceClassId} onChange={(event) => loadRoster(event.target.value)}>
            <option value="">Choose a class</option>
            {classes.map((item) => <option key={item.id} value={item.id}>{item.name} ({item._count?.students ?? 0} students)</option>)}
          </select>
        </label>

        {loading && <div className="flex items-center gap-2 text-gray-500"><Loader2 className="w-4 h-4 animate-spin" /> Loading roster...</div>}

        {students.length > 0 && (
          <>
            <label className="block text-sm font-medium text-gray-700 max-w-md">
              Suggested destination class
              <select className="mt-1 w-full rounded-lg border-gray-300 p-3" value={targetClassId} onChange={(event) => setTargetClassId(event.target.value)}>
                <option value="">No destination</option>
                {destinations.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
              {selectedTarget && <span className="text-xs text-gray-500">Suggested automatically from class order; you can change it.</span>}
            </label>

            {alreadyPromotedCount > 0 && (
              <p className="text-xs text-gray-500">{alreadyPromotedCount} student(s) were just promoted into this class and are not listed.</p>
            )}
            <div className="overflow-x-auto border rounded-xl">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-left"><tr><th className="p-3">Student</th><th className="p-3">Current ID</th><th className="p-3">3rd Term Avg</th><th className="p-3">Decision</th></tr></thead>
                <tbody>
                  {students.map((student) => (
                    <tr key={student.id} className="border-t">
                      <td className="p-3 font-medium">{student.firstName} {student.lastName}</td>
                      <td className="p-3 text-gray-500">{student.studentId}</td>
                      <td className="p-3">
                        {suggestions[student.id]?.average != null ? (
                          <span className={suggestions[student.id].action === 'REPEAT' ? 'text-danger-600 font-medium' : 'text-success-700 font-medium'}>
                            {suggestions[student.id].average!.toFixed(1)}%
                          </span>
                        ) : <span className="text-gray-400 text-xs">No results</span>}
                      </td>
                      <td className="p-3">
                        <select className="rounded-lg border-gray-300 p-2" value={decisionValue(student.id)} onChange={(event) => onDecisionChange(student.id, event.target.value)}>
                          {!targetClassId && <option value="PROMOTE:">Promote (choose class)</option>}
                          {destinations.map((item) => (
                            <option key={item.id} value={`PROMOTE:${item.id}`}>Promote to {item.name}</option>
                          ))}
                          <option value="REPEAT">Repeat current class</option>
                          <option value="WITHDRAW">Withdraw / left school</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap gap-3">
              <Button onClick={saveDraft} disabled={saving}>{saving ? 'Saving...' : 'Save recommendations'}</Button>
              {isAdmin && draftId && <Button variant="secondary" onClick={finalize} disabled={saving}><CheckCircle2 className="w-4 h-4 mr-2" /> Finalize promotion</Button>}
            </div>
            {isAdmin && <Badge variant="warning">Finalizing updates classes, student IDs, and portal login numbers.</Badge>}
          </>
        )}
      </section>
    </main>
  );
}
