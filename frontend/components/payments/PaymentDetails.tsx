'use client';

import { useEffect, useState } from 'react';
import { Building2, Copy, Smartphone } from 'lucide-react';

interface PaymentInfo {
  bank: { accountName: string; accountNumber: string; bankName: string; branch: string; reference: string };
  momo: { number: string; merchantName: string; merchantId: string; reference: string };
}

function Row({ label, value, copy }: { label: string; value: string; copy?: boolean }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-start justify-between gap-3 py-1.5">
      <span className="text-xs text-gray-500 shrink-0">{label}</span>
      <span className="text-sm font-semibold text-gray-900 text-right flex items-center gap-1.5">
        {value}
        {copy && (
          <button
            type="button"
            title="Copy"
            className="text-gray-400 hover:text-primary-600"
            onClick={() => {
              navigator.clipboard?.writeText(value).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            <Copy className="w-3.5 h-3.5" />
          </button>
        )}
        {copied && <span className="text-[10px] text-success-600 font-medium">Copied</span>}
      </span>
    </div>
  );
}

/** School bank + MoMo details for paying fees (from the API, so they can change without a release). */
export function PaymentDetails({ childName }: { childName?: string }) {
  const [info, setInfo] = useState<PaymentInfo | null>(null);

  useEffect(() => {
    fetch(`${process.env.NEXT_PUBLIC_API_URL}/schools/payment-info`)
      .then((r) => r.json())
      .then((d) => setInfo(d.payment ?? null))
      .catch(() => setInfo(null));
  }, []);

  if (!info) return null;
  const reference = childName ? `${childName} (child's name)` : info.bank.reference;

  return (
    <div className="bg-white border border-gray-200 rounded-2xl overflow-hidden">
      <div className="px-4 py-3 border-b border-gray-100">
        <p className="font-semibold text-sm text-gray-800">How to pay school fees</p>
        <p className="text-xs text-gray-500 mt-0.5">Always use your child&apos;s name as the reference.</p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-gray-100">
        <div className="px-4 py-3">
          <p className="flex items-center gap-2 text-xs font-bold text-gray-700 uppercase tracking-wide mb-1">
            <Smartphone className="w-4 h-4 text-warning-600" /> Mobile Money
          </p>
          <Row label="MoMo number" value={info.momo.number} copy />
          <Row label="Merchant name" value={info.momo.merchantName} />
          <Row label="Merchant ID" value={info.momo.merchantId} copy />
          <Row label="Reference" value={reference} />
        </div>
        <div className="px-4 py-3">
          <p className="flex items-center gap-2 text-xs font-bold text-gray-700 uppercase tracking-wide mb-1">
            <Building2 className="w-4 h-4 text-primary-600" /> Bank
          </p>
          <Row label="Account name" value={info.bank.accountName} />
          <Row label="Account number" value={info.bank.accountNumber} copy />
          <Row label="Bank" value={info.bank.bankName} />
          <Row label="Branch" value={info.bank.branch} />
          <Row label="Reference" value={reference} />
        </div>
      </div>
    </div>
  );
}
