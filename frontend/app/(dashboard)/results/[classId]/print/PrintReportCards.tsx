'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronLeft, Eye, Loader2, Lock, Printer } from 'lucide-react';
import { ReportCardData, ReportCardPrintStyles, ReportCardView } from '@/components/reportcards/ReportCardView';
import { useUser } from '@/lib/UserContext';

interface BulkData {
  class: { id: string; name: string; level: string; classTeacher: string | null };
  term: { id: string; name: string; year: number } | null;
  isPublished: boolean;
  cards: ReportCardData[];
}

const API = process.env.NEXT_PUBLIC_API_URL;

function getToken() {
  return typeof window !== 'undefined' ? localStorage.getItem('accessToken') : '';
}

/**
 * All report cards for a class + term.
 * preview=true: shows the cards on screen first (no print dialog) so teachers and
 * admins can check them before publishing; admins can publish from here.
 */
export default function PrintReportCards({
  classId,
  termId,
  preview = false,
}: {
  classId: string;
  termId: string;
  preview?: boolean;
}) {
  const { isAdmin } = useUser();
  const [data, setData] = useState<BulkData | null>(null);
  const [error, setError] = useState('');
  const [publishing, setPublishing] = useState(false);

  const load = useCallback(
    (autoPrint: boolean) => {
      const token = getToken();
      return fetch(`${API}/results/reportcard/class/${classId}/term/${termId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then((r) => r.json())
        .then((d) => {
          if (d.message) throw new Error(d.message);
          setData(d);
          if (autoPrint) setTimeout(() => window.print(), 500);
        })
        .catch((err) => setError(err.message));
    },
    [classId, termId]
  );

  useEffect(() => {
    if (!termId) {
      Promise.resolve().then(() => setError('No term specified'));
      return;
    }
    load(!preview);
  }, [termId, preview, load]);

  const handlePublish = async () => {
    if (!confirm('Publish these results? Parents will be able to see the report cards.')) return;
    setPublishing(true);
    try {
      const res = await fetch(`${API}/results/publish/${classId}/${termId}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(d.message || 'Failed to publish');
        return;
      }
      await load(false);
    } finally {
      setPublishing(false);
    }
  };

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-screen text-red-600">
        <p>{error}</p>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="flex items-center justify-center min-h-screen text-gray-500 gap-2">
        <Loader2 className="animate-spin" size={20} />
        <span>Loading report cards...</span>
      </div>
    );
  }

  return (
    <>
      <div className="print:hidden p-4 bg-slate-100 min-h-screen">
        <div className="max-w-[900px] mx-auto mb-4 space-y-3">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2 min-w-0">
              <Link
                href={`/results/${classId}`}
                className="text-gray-500 hover:text-gray-800"
                aria-label="Back to results"
              >
                <ChevronLeft size={20} />
              </Link>
              <p className="font-medium text-gray-700 truncate">
                {data.cards.length} report card{data.cards.length === 1 ? '' : 's'} — {data.class.name} ·{' '}
                {data.term?.name} {data.term?.year}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {isAdmin && !data.isPublished && data.cards.length > 0 && (
                <button
                  type="button"
                  onClick={handlePublish}
                  disabled={publishing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-success-600 text-white rounded-lg text-sm font-medium hover:bg-success-700 disabled:opacity-60"
                >
                  <Lock size={14} />
                  {publishing ? 'Publishing…' : 'Publish results'}
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-primary-600 text-white rounded-lg text-sm font-medium hover:bg-primary-700"
              >
                <Printer size={14} />
                Print / Save PDF
              </button>
            </div>
          </div>
          {data.isPublished ? (
            <div className="flex items-center gap-2 text-sm text-success-700 bg-success-50 border border-success-100 rounded-lg px-3 py-2">
              <Lock size={14} /> Published — parents can see these report cards.
            </div>
          ) : (
            <div className="flex items-center gap-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              <Eye size={14} />
              Preview — not published yet. Parents cannot see these until an admin publishes them.
              {!isAdmin && ' Check every card and tell the admin when they are ready.'}
            </div>
          )}
        </div>
        {data.cards.length === 0 ? (
          <p className="text-center text-gray-500 py-16">No students in this class have results for this term yet.</p>
        ) : (
          <div className="max-w-[900px] mx-auto flex flex-col gap-8">
            {data.cards.map((card, index) => (
              <ReportCardView
                key={card.student.id}
                data={card}
                className={data.class.name}
                classTeacher={data.class.classTeacher ?? card.student.classTeacher ?? ''}
                pageBreakAfter={index < data.cards.length - 1}
              />
            ))}
          </div>
        )}
      </div>

      <div className="hidden print:block">
        {data.cards.map((card, index) => (
          <ReportCardView
            key={card.student.id}
            data={card}
            className={data.class.name}
            classTeacher={data.class.classTeacher ?? card.student.classTeacher ?? ''}
            pageBreakAfter={index < data.cards.length - 1}
          />
        ))}
      </div>

      <ReportCardPrintStyles />
    </>
  );
}
