import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, LockKeyhole, Mail, ShieldCheck } from 'lucide-react';
import { Button, Spinner } from '../components/ui';
import { supabase } from '../lib/supabase';

function RecoveryLayout({
  title,
  description,
  eyebrow = 'SECURE STAFF ACCESS',
  children,
}: {
  title: string;
  description: string;
  eyebrow?: string;
  children: ReactNode;
}) {
  return (
    <main className="relative isolate flex min-h-[100dvh] min-w-0 flex-col overflow-hidden bg-[#071724] px-3 py-7 text-slate-100 sm:px-6 sm:py-10">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/2 h-96 w-96 -translate-x-1/2 rounded-full bg-[#1d897c]/15 blur-3xl" />
        <div className="absolute -bottom-32 -right-24 h-80 w-80 rounded-full bg-[#3c708e]/10 blur-3xl" />
      </div>

      <div className="relative mx-auto flex w-full max-w-lg flex-1 flex-col justify-center">
        <header className="mb-8 flex items-center justify-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl border border-[#3b8078] bg-[#123b3b] shadow-lg shadow-black/20">
            <ShieldCheck
              size={25}
              className="text-[#8af1d8]"
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </div>
          <div>
            <p className="text-sm font-extrabold tracking-[0.2em] text-white">GREENLIGHT</p>
            <p className="mt-1 text-[10px] font-semibold tracking-[0.17em] text-[#8fb0bd]">
              RFP MONITORING SYSTEM
            </p>
          </div>
        </header>

        <Link
          to="/admin/login"
          className="focus-ring mb-5 inline-flex w-fit items-center gap-2 rounded-lg text-sm font-semibold text-slate-300 transition-colors hover:text-white"
        >
          <ArrowLe...[truncated]