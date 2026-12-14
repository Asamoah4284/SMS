'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Alert, Badge, Button, Input, Modal, PasswordInput } from '@/components/ui';
import { GraduationCap, Loader2, Plus, ShieldCheck, Users } from 'lucide-react';

type Admin = {
  id: string; firstName: string; lastName: string; phone: string;
  email: string | null; isActive: boolean; createdAt: string; isMe: boolean;
};
type Counts = { admins: number; teachers: number; activeTeachers: number; students: number; activeStudents: number };

const API = process.env.NEXT_PUBLIC_API_URL;
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('accessToken')}` });

export default function AdminsClientPage() {
  const [admins, setAdmins] = useState<Admin[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const res = await fetch(`${API}/admins`, { headers: auth() });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to load admins');
      setAdmins(data.admins); setCounts(data.counts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admins');
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const toggleActive = async (a: Admin) => {
    if (!confirm(`${a.isActive ? 'Deactivate' : 'Activate'} ${a.firstName} ${a.lastName}?`)) return;
    setError(''); setMessage('');
    const res = await fetch(`${API}/admins/${a.id}`, {
      method: 'PATCH',
      headers: { ...auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ isActive: !a.isActive }),
    });
    const data = await res.json();
    if (!res.ok) { setError(data.message); return; }
    setMessage(data.message); load();
  };

  const tiles = counts ? [
    { label: 'Admins', value: counts.admins, sub: 'accounts', icon: ShieldCheck, href: null },
    { label: 'Teachers', value: counts.teachers, sub: `${counts.activeTeachers} active`, icon: Users, href: '/teachers' },
    { label: 'Students', value: counts.students, sub: `${counts.activeStudents} active`, icon: GraduationCap, href: '/students' },
  ] : [];

  return (
    <main className="p-4 sm:p-6 md:p-8 max-w-5xl mx-auto space-y-6 animate-fade-in">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <ShieldCheck className="w-7 h-7 text-primary-600" />
          <div>
            <h1 className="text-2xl font-bold text-gray-900">Admins</h1>
            <p className="text-sm text-gray-500">Everyone with full access to the school system.</p>
          </div>
        </div>
        <Button onClick={() => setAddOpen(true)}><Plus className="w-4 h-4 mr-1" />Add admin</Button>
      </div>

      {error && <Alert type="error" message={error} onDismiss={() => setError('')} />}
      {message && <Alert type="success" message={message} onDismiss={() => setMessage('')} />}

      {counts && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {tiles.map(({ label, value, sub, icon: Icon, href }) => {
            const body = (
              <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 flex items-center gap-3 h-full">
                <Icon className="w-6 h-6 text-primary-600" />
                <div>
                  <p className="text-xs uppercase tracking-wide text-gray-500 font-semibold">{label}</p>
                  <p className="text-2xl font-bold text-gray-900 tabular-nums">{value}</p>
                  <p className="text-xs text-gray-500">{sub}{href ? ' · view list →' : ''}</p>
                </div>
              </div>
            );
            return href ? <Link key={label} href={href} className="hover:opacity-90">{body}</Link> : <div key={label}>{body}</div>;
          })}
        </div>
      )}

      <section className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-8 flex justify-center"><Loader2 className="w-5 h-5 animate-spin text-gray-400" /></div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
              <tr><th className="p-3">Name</th><th className="p-3">Phone (login)</th><th className="p-3">Status</th><th className="p-3" /></tr>
            </thead>
            <tbody className="divide-y divide-gray-50">
              {admins.map((a) => (
                <tr key={a.id}>
                  <td className="p-3 font-medium text-gray-900">
                    {a.firstName} {a.lastName}
                    {a.isMe && <span className="ml-2 text-xs text-gray-400">(you)</span>}
                  </td>
                  <td className="p-3 text-gray-600 tabular-nums">{a.phone}</td>
                  <td className="p-3">{a.isActive ? <Badge variant="success">Active</Badge> : <Badge variant="warning">Inactive</Badge>}</td>
                  <td className="p-3 text-right">
                    {!a.isMe && (
                      <button onClick={() => toggleActive(a)} className="text-xs font-medium text-primary-600 hover:underline">
                        {a.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {addOpen && (
        <AddAdminModal
          onClose={() => setAddOpen(false)}
          onSaved={(msg) => { setAddOpen(false); setMessage(msg); load(); }}
        />
      )}
    </main>
  );
}

function AddAdminModal({ onClose, onSaved }: { onClose: () => void; onSaved: (msg: string) => void }) {
  const [form, setForm] = useState({ firstName: '', lastName: '', phone: '', password: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true); setError('');
    const res = await fetch(`${API}/admins`, {
      method: 'POST',
      headers: { ...auth(), 'Content-Type': 'application/json' },
      body: JSON.stringify(form),
    });
    const data = await res.json();
    setSaving(false);
    if (!res.ok) { setError(data.message); return; }
    onSaved(`${form.firstName} ${form.lastName} can now sign in with ${form.phone}. They'll be asked to set their own password.`);
  };

  return (
    <Modal isOpen={true} title="Add admin" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        {error && <Alert type="error" message={error} />}
        <div className="grid grid-cols-2 gap-3">
          <Input label="First name" value={form.firstName} onChange={set('firstName')} required />
          <Input label="Last name" value={form.lastName} onChange={set('lastName')} required />
        </div>
        <Input label="Phone (used to sign in)" placeholder="0241234567" value={form.phone} onChange={set('phone')} required />
        <PasswordInput label="Temporary password" value={form.password} onChange={(v) => setForm({ ...form, password: v })} required
          helperText="8+ characters with uppercase, lowercase and a number. They change it on first sign-in." />
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" disabled={saving}>{saving ? 'Saving…' : 'Create admin'}</Button>
        </div>
      </form>
    </Modal>
  );
}
