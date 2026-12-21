'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Archive, Pencil, RotateCcw, Search } from 'lucide-react';
import { Alert, Button } from '@/components/ui';
import { useUser } from '@/lib/UserContext';
import { EditFormerStudentModal, FormerStudent, RestoreStudentModal } from './ArchiveModals';

const API = process.env.NEXT_PUBLIC_API_URL;

function fmtDate(iso: string | null) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export default function FormerStudentsPage() {
  const { isAdmin } = useUser();
  const [rows, setRows] = useState<FormerStudent[]>([]);
  const [total, setTotal] = useState(0);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState<FormerStudent | null>(null);
  const [restoring, setRestoring] = useState<FormerStudent | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const token = localStorage.getItem('accessToken');
      const res = await fetch(`${API}/students/archive?limit=200&search=${encodeURIComponent(query)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || 'Failed to load former students');
      setRows(data.data ?? []);
      setTotal(data.meta?.total ?? 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load former students');
    } finally {
      setLoading(false);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-[1400px] mx-auto w-full animate-fade-in space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Archive className="w-6 h-6 text-gray-500" /> Former Students
          </h1>
          <p className="text-sm text-gray-500 mt-1">
            Students who have left the school. Their records are kept; details can be edited and students restored.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            placeholder="Search name, ID or class..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-4 py-2.5 bg-white border border-gray-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
          />
        </div>
      </div>

      {error && <Alert type="error" message={error} />}
      {notice && <Alert type="success" message={notice} onDismiss={() => setNotice('')} />}

      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-100 text-sm text-gray-500">
          {loading ? 'Loading…' : `${total} former student${total === 1 ? '' : 's'}`}
        </div>
        {!loading && rows.length === 0 ? (
          <div className="py-16 text-center text-gray-400">
            <Archive className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No former students{query ? ' match your search' : ' yet'}</p>
            <p className="text-sm mt-1">
              Use “Left school” on a student&apos;s page, or Withdraw during promotions, to move them here.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-gray-500 uppercase">
                <tr>
                  <th className="px-4 py-2 text-left">Student</th>
                  <th className="px-4 py-2 text-left">Last class</th>
                  <th className="px-4 py-2 text-left">Date left</th>
                  <th className="px-4 py-2 text-left">Reason</th>
                  <th className="px-4 py-2 text-left">Guardian</th>
                  {isAdmin && <th className="px-4 py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-50">
                {rows.map((s) => (
                  <tr key={s.id} className="hover:bg-gray-50">
                    <td className="px-4 py-3">
                      <Link href={`/students/${s.id}`} className="font-semibold text-gray-900 hover:text-primary-700">
                        {s.firstName} {s.lastName}
                      </Link>
                      <p className="text-xs text-gray-400 font-mono">{s.studentId}</p>
                    </td>
                    <td className="px-4 py-3 text-gray-700">{s.lastClassName ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{fmtDate(s.leftAt)}</td>
                    <td className="px-4 py-3 text-gray-600 max-w-[260px]">{s.leftReason ?? '—'}</td>
                    <td className="px-4 py-3 text-gray-700">
                      {s.parentName ?? '—'}
                      {s.parentPhone && <p className="text-xs text-gray-400">{s.parentPhone}</p>}
                    </td>
                    {isAdmin && (
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-2">
                          <Button variant="ghost" size="sm" onClick={() => setEditing(s)}>
                            <Pencil className="w-3.5 h-3.5 mr-1" /> Edit
                          </Button>
                          <Button variant="secondary" size="sm" onClick={() => setRestoring(s)}>
                            <RotateCcw className="w-3.5 h-3.5 mr-1" /> Restore
                          </Button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <EditFormerStudentModal
        student={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          setNotice('Details saved');
          load();
        }}
      />
      <RestoreStudentModal
        student={restoring}
        onClose={() => setRestoring(null)}
        onDone={() => {
          const name = restoring ? `${restoring.firstName} ${restoring.lastName}` : 'Student';
          setRestoring(null);
          setNotice(`${name} restored`);
          load();
        }}
      />
    </div>
  );
}
