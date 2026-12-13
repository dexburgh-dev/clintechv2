'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CalendarCheck, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import type { createClient } from '@/lib/supabase/client';

type Supabase = ReturnType<typeof createClient>;

interface MonthEndReport {
  id: string;
  period: string; // YYYY-MM-DD (first of month)
  status: 'DRAFT' | 'SUBMITTED' | 'ACKNOWLEDGED';
  summary: {
    total_cases?: number;
    by_status?: Record<string, number>;
    by_validation?: Record<string, number>;
    generated_at?: string;
  };
  submitted_at: string | null;
  acknowledged_at: string | null;
}

interface Props {
  supabase: Supabase;
  userId: string;
}

function monthOptions(): Array<{ value: string; label: string }> {
  const now = new Date();
  const out: Array<{ value: string; label: string }> = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    const label = d.toLocaleDateString('en-ZA', { month: 'long', year: 'numeric' });
    out.push({ value, label });
  }
  return out;
}

function periodLabel(period: string): string {
  const [y, m] = period.split('-').map(Number);
  return new Date(y, (m || 1) - 1, 1).toLocaleDateString('en-ZA', {
    month: 'long',
    year: 'numeric',
  });
}

const STATUS_STYLES: Record<MonthEndReport['status'], string> = {
  DRAFT: 'bg-[#232B38] text-[#C5D0DF] border-[#2C3545]',
  SUBMITTED: 'bg-amber-500/15 text-amber-300 border-amber-400/40',
  ACKNOWLEDGED: 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/40',
};

export function MonthEndPanel({ supabase, userId }: Props) {
  const options = monthOptions();
  const [open, setOpen] = useState(false);
  const [reports, setReports] = useState<MonthEndReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [selected, setSelected] = useState(options[0].value);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase
      .from('month_end_reports')
      .select('id, period, status, summary, submitted_at, acknowledged_at')
      .eq('client_id', userId)
      .order('period', { ascending: false })
      .limit(12);

    if (loadError) {
      setError(loadError.message);
    } else {
      setReports((data as MonthEndReport[]) || []);
      setError(null);
    }
    setLoading(false);
  }, [supabase, userId]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleGenerate(period: string) {
    setGenerating(true);
    setError(null);
    const { error: genError } = await supabase.rpc('generate_month_end_report', {
      p_period: period,
    });
    setGenerating(false);
    if (genError) {
      setError(genError.message);
      return;
    }
    await load();
  }

  async function handleSubmit(reportId: string) {
    setBusyId(reportId);
    setError(null);
    const { error: subError } = await supabase.rpc('submit_month_end_report', {
      p_report_id: reportId,
    });
    setBusyId(null);
    if (subError) {
      setError(subError.message);
      return;
    }
    await load();
  }

  const drafts = reports.filter((r) => r.status === 'DRAFT').length;

  return (
    <div className="rounded-2xl bg-[#14181F] border border-[#232B38] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <CalendarCheck className="w-5 h-5 text-[#00D2C6] shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-white">Month-end reports</p>
            <p className="text-[11px] text-[#8B98AB]">
              Close the month and send a summary to your billing agent.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {drafts > 0 && (
            <span className="px-2 py-0.5 rounded-md bg-[#232B38] text-[#C5D0DF] font-mono text-[10px] font-bold">
              {drafts} draft{drafts === 1 ? '' : 's'}
            </span>
          )}
          {open ? (
            <ChevronUp className="w-4 h-4 text-[#8B98AB]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#8B98AB]" />
          )}
        </div>
      </button>

      {open && (
        <div className="px-4 pb-4 space-y-3 border-t border-[#232B38] pt-3">
          {error && (
            <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/40 text-red-200 text-xs">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selected}
              onChange={(e) => setSelected(e.target.value)}
              className="h-10 px-3 rounded-xl bg-[#090B0E] border border-[#2C3545] text-sm text-white focus:border-[#00D2C6] focus:outline-none"
            >
              {options.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => handleGenerate(selected)}
              disabled={generating}
              className="inline-flex items-center gap-2 px-4 h-10 rounded-xl bg-[#00D2C6] hover:bg-[#00E5D8] disabled:opacity-50 text-[#08080B] font-mono text-xs font-extrabold"
            >
              {generating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>Prepare report</span>
            </button>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-xs text-[#8B98AB]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Loading reports…</span>
            </div>
          ) : reports.length === 0 ? (
            <p className="text-xs text-[#8B98AB]">
              No reports yet. Pick a month and tap Prepare report.
            </p>
          ) : (
            <div className="space-y-2">
              {reports.map((r) => {
                const byStatus = r.summary.by_status || {};
                const byValidation = r.summary.by_validation || {};
                const queried = byStatus['QUERIED'] || 0;
                return (
                  <div
                    key={r.id}
                    className="rounded-xl bg-[#090B0E] border border-[#232B38] p-3 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-bold text-white">
                        {periodLabel(r.period)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-md border font-mono text-[10px] font-bold ${STATUS_STYLES[r.status]}`}
                      >
                        {r.status}
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#C5D0DF]">
                      <span>
                        <strong className="text-white">{r.summary.total_cases ?? 0}</strong>{' '}
                        cases
                      </span>
                      {Object.entries(byStatus).map(([k, v]) => (
                        <span key={k}>
                          {k.toLowerCase()}: <strong className="text-white">{v}</strong>
                        </span>
                      ))}
                      {Object.entries(byValidation).map(([k, v]) => (
                        <span key={`v-${k}`} className="text-[#8B98AB]">
                          {k.toLowerCase()}: {v}
                        </span>
                      ))}
                    </div>

                    {r.status === 'DRAFT' && queried > 0 && (
                      <p className="text-[11px] text-amber-300">
                        {queried} case{queried === 1 ? ' is' : 's are'} still queried by
                        the bureau. Resolve them before closing the month if you can.
                      </p>
                    )}

                    {r.status === 'DRAFT' && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          onClick={() => handleGenerate(r.period)}
                          disabled={generating}
                          className="px-3 py-1.5 rounded-lg bg-[#0E1218] border border-[#2C3545] text-[11px] font-mono font-bold text-[#C5D0DF] hover:text-white"
                        >
                          Refresh figures
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSubmit(r.id)}
                          disabled={busyId === r.id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00D2C6] hover:bg-[#00E5D8] disabled:opacity-50 text-[#08080B] text-[11px] font-mono font-extrabold"
                        >
                          {busyId === r.id && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          <span>Submit to billing agent</span>
                        </button>
                      </div>
                    )}

                    {r.status === 'SUBMITTED' && r.submitted_at && (
                      <p className="text-[11px] text-[#8B98AB]">
                        Sent {new Date(r.submitted_at).toLocaleDateString('en-ZA')} · waiting
                        for the bureau to acknowledge.
                      </p>
                    )}
                    {r.status === 'ACKNOWLEDGED' && r.acknowledged_at && (
                      <p className="text-[11px] text-[#00D2C6]">
                        Acknowledged {new Date(r.acknowledged_at).toLocaleDateString('en-ZA')}.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}