'use client';

import { useEffect, useState } from 'react';
import { Alert, Button, Input, Modal } from '@/components/ui';

const API = process.env.NEXT_PUBLIC_API_URL;

function token() {
  return typeof window !== 'undefined' ? localStorage.getItem('accessToken') : '';
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

/** Mark a student as having left the school (moves them to Former Students). */
export function ArchiveStudentModal({
  isOpen,
  studentId,
  studentName,
  onClose,
  onDone,
}: {
  isOpen: boolean;
  studentId: string;
  studentName: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [leftAt, setLeftAt] = useState(todayISO());
  const [leftReason, setLeftReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`${API}/students/${studentId}/archive`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ leftAt, leftReason }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Failed to archive student');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to archive student');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Student left the school"
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving} className="flex-1">Cancel</Button>
          <Button onClick={submit} loading={saving} className="flex-1">Move to Former Students</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert type="error" message={error} onDismiss={() => setError('')} />}
        <p className="text-sm text-gray-600">
          <strong>{studentName}</strong> will be removed from their class and kept in Former Students with all
          their records (results, fees, attendance). You can restore them at any time.
        </p>
        <Input label="Date left" type="date" value={leftAt} onChange={(e) => setLeftAt(e.target.value)} />
        <Input
          label="Reason / where they went (optional)"
          placeholder="e.g. Relocated to Kumasi, transferred to another school"
          value={leftReason}
          onChange={(e) => setLeftReason(e.target.value)}
        />
      </div>
    </Modal>
  );
}

export interface FormerStudent {
  id: string;
  studentId: string;
  firstName: string;
  lastName: string;
  gender: string;
  dateOfBirth: string | null;
  enrolledAt: string | null;
  leftAt: string | null;
  leftReason: string | null;
  lastClassName: string | null;
  parentName: string | null;
  parentPhone: string | null;
}

/** Edit the archive details of a former student. */
export function EditFormerStudentModal({
  student,
  onClose,
  onSaved,
}: {
  student: FormerStudent | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    firstName: '',
    lastName: '',
    leftAt: '',
    leftReason: '',
    lastClassName: '',
    parentName: '',
    parentPhone: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!student) return;
    setForm({
      firstName: student.firstName,
      lastName: student.lastName,
      leftAt: student.leftAt ? student.leftAt.slice(0, 10) : '',
      leftReason: student.leftReason ?? '',
      lastClassName: student.lastClassName ?? '',
      parentName: student.parentName ?? '',
      parentPhone: student.parentPhone ?? '',
    });
    setError('');
  }, [student]);

  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async () => {
    if (!student) return;
    if (!form.firstName.trim() || !form.lastName.trim()) {
      setError('First and last name are required');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`${API}/students/${student.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          leftAt: form.leftAt || null,
          leftReason: form.leftReason,
          lastClassName: form.lastClassName,
          parentName: form.parentName,
          parentPhone: form.parentPhone,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Failed to save');
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(student)}
      onClose={onClose}
      title="Edit former student"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving} className="flex-1">Cancel</Button>
          <Button onClick={submit} loading={saving} className="flex-1">Save</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert type="error" message={error} onDismiss={() => setError('')} />}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="First name" value={form.firstName} onChange={set('firstName')} />
          <Input label="Last name" value={form.lastName} onChange={set('lastName')} />
          <Input label="Date left" type="date" value={form.leftAt} onChange={set('leftAt')} />
          <Input label="Last class" value={form.lastClassName} onChange={set('lastClassName')} />
        </div>
        <Input label="Reason / where they went" value={form.leftReason} onChange={set('leftReason')} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input label="Guardian name" value={form.parentName} onChange={set('parentName')} />
          <Input label="Guardian phone" value={form.parentPhone} onChange={set('parentPhone')} />
        </div>
      </div>
    </Modal>
  );
}

/** Bring a former student back into a class. */
export function RestoreStudentModal({
  student,
  onClose,
  onDone,
}: {
  student: FormerStudent | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [classId, setClassId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!student) return;
    setError('');
    setClassId('');
    fetch(`${API}/classes?limit=100`, { headers: { Authorization: `Bearer ${token()}` } })
      .then((r) => r.json())
      .then((d) => {
        const list: { id: string; name: string }[] = (d.classes ?? []).map((c: { id: string; name: string }) => ({
          id: c.id,
          name: c.name,
        }));
        setClasses(list);
        const match = list.find((c) => c.name === student.lastClassName);
        if (match) setClassId(match.id);
      })
      .catch(() => setError('Failed to load classes'));
  }, [student]);

  const submit = async () => {
    if (!student || !classId) return;
    setSaving(true);
    setError('');
    try {
      const res = await fetch(`${API}/students/${student.id}/restore`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
        body: JSON.stringify({ classId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.message || 'Failed to restore');
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to restore');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(student)}
      onClose={onClose}
      title="Restore student"
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving} className="flex-1">Cancel</Button>
          <Button onClick={submit} loading={saving} disabled={!classId} className="flex-1">Restore</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <Alert type="error" message={error} onDismiss={() => setError('')} />}
        <p className="text-sm text-gray-600">
          Bring <strong>{student?.firstName} {student?.lastName}</strong> back as an active student. Choose their class:
        </p>
        <select
          value={classId}
          onChange={(e) => setClassId(e.target.value)}
          className="w-full px-3 py-2.5 bg-gray-50 border border-gray-200 rounded-xl text-sm font-medium text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-500"
        >
          <option value="">Choose a class...</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
    </Modal>
  );
}
