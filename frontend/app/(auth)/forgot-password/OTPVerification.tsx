'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Input, Alert } from '@/components/ui';
import { Lock, AlertCircle } from 'lucide-react';

interface OTPVerificationProps {
  phone: string;
}

const RESEND_COOLDOWN = 60;

export default function OTPVerification({ phone }: OTPVerificationProps) {
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [step, setStep] = useState<'otp' | 'password'>('otp');
  const [tempToken, setTempToken] = useState('');
  const [cooldown, setCooldown] = useState(RESEND_COOLDOWN);
  const [resending, setResending] = useState(false);
  const router = useRouter();

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const handleResend = async () => {
    setError(''); setInfo('');
    setResending(true);
    try {
      const res = await fetch(`${process.env.NEXT_PUBLIC_API_URL}/auth/forgot-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.retryAfter) setCooldown(Number(data.retryAfter));
        throw new Error(data.error || data.errors?.[0]?.msg || 'Failed to resend code');
      }
      setOtp('');
      setInfo('A new code has been sent. Older codes no longer work.');
      setCooldown(data.resendAfterSeconds ?? RESEND_COOLDOWN);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resend code');
    } finally {
      setResending(false);
    }
  };

  const handleOtpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (otp.length !== 6) {
      setError('OTP must be 6 digits');
      return;
    }

    setLoading(true);

    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/auth/verify-otp`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ phone, otp }),
        }
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || data.errors?.[0]?.msg || 'Invalid code');
      }

      setTempToken(data.tempToken);
      setStep('password');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to verify OTP');
    } finally {
      setLoading(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    if (!newPassword || !confirmPassword) {
      setError('Please fill in all fields');
      return;
    }

    if (newPassword.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }

    if (!/[a-z]/.test(newPassword) || !/[A-Z]/.test(newPassword) || !/\d/.test(newPassword)) {
      setError('Password must have uppercase, lowercase, and a number');
      return;
    }

    if (newPassword !== confirmPassword) {
      setError('Passwords do not match');
      return;
    }

    setLoading(true);

    try {
      const res = await fetch(
        `${process.env.NEXT_PUBLIC_API_URL}/auth/reset-password`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            tempToken,
            phone,
            password: newPassword,
            confirmPassword,
          }),
        }
      );

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || data.errors?.[0]?.msg || 'Failed to reset password');
      }

      router.push('/login?reset=success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset password');
    } finally {
      setLoading(false);
    }
  };

  if (step === 'otp') {
    return (
      <form onSubmit={handleOtpSubmit} className="flex flex-col gap-5">
        {error && (
          <Alert
            type="error"
            message={error}
            dismissible
            onDismiss={() => setError('')}
          />
        )}
        {info && !error && (
          <Alert type="success" message={info} dismissible onDismiss={() => setInfo('')} />
        )}

        <p className="text-sm text-gray-600">
          We sent a 6-digit code to {phone}. It is valid for 10 minutes.
        </p>

        <Input
          label="OTP Code"
          placeholder="000000"
          maxLength={6}
          inputMode="numeric"
          autoComplete="one-time-code"
          value={otp}
          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
          helperText="Check your SMS inbox"
        />

        <Button
          type="submit"
          loading={loading}
          className="w-full mt-2"
        >
          Verify OTP
        </Button>

        <p className="text-center text-sm text-gray-600">
          Didn&apos;t get the code?{' '}
          {cooldown > 0 ? (
            <span className="text-gray-400">Resend in {cooldown}s</span>
          ) : (
            <button
              type="button"
              onClick={handleResend}
              disabled={resending}
              className="text-primary-600 hover:underline font-medium disabled:opacity-50"
            >
              {resending ? 'Sending…' : 'Resend code'}
            </button>
          )}
        </p>
      </form>
    );
  }

  return (
    <form onSubmit={handlePasswordSubmit} className="flex flex-col gap-5">
      {error && (
        <Alert
          type="error"
          message={error}
          dismissible
          onDismiss={() => setError('')}
        />
      )}

      <div className="p-4 bg-info-50 border border-info-200 rounded-lg flex gap-3">
        <AlertCircle className="w-5 h-5 text-info-600 flex-shrink-0 mt-0.5" />
        <p className="text-sm text-info-800">
          Password must have: 8+ chars, uppercase, lowercase, and a number
        </p>
      </div>

      <Input
        label="New Password"
        type="password"
        placeholder="••••••••"
        icon={<Lock className="w-4 h-4" />}
        value={newPassword}
        onChange={(e) => setNewPassword(e.target.value)}
      />

      <Input
        label="Confirm Password"
        type="password"
        placeholder="••••••••"
        icon={<Lock className="w-4 h-4" />}
        value={confirmPassword}
        onChange={(e) => setConfirmPassword(e.target.value)}
      />

      <Button
        type="submit"
        loading={loading}
        className="w-full mt-2"
      >
        Reset Password
      </Button>
    </form>
  );
}
