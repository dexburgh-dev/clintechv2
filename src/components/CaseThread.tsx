'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCheck,
  Clock,
  FileQuestion,
  HelpCircle,
  Loader2,
  MessageSquare,
  RotateCcw,
  Send,
  ShieldCheck,
  Stethoscope,
} from 'lucide-react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';

export type MessageKind = 'QUERY' | 'CODE_REQUEST' | 'REFUND' | 'REPLY' | 'GENERAL';
export type ThreadRole = 'client' | 'office';

export interface CaseMessage {
  id: string;
  case_id: string;
  sender_id: string | null;
  sender_role: 'client' | 'office' | 'system';
  sender_name: string | null;
  kind: MessageKind;
  body: string;
  created_at: string;
}

export interface CaseThreadProps {
  supabase?: SupabaseClient;
  userId?: string;
  onActivity?: () => void | Promise<void>;
  caseId: string;
  role?: ThreadRole;
  currentStatus?: string;
  autoMarkRead?: boolean;
  onMessagePosted?: (kind: MessageKind) => void;
  onUnreadCleared?: () => void;
  className?: string;
}

interface KindOption {
  value: MessageKind;
  label: string;
  hint: string;
  badgeClass: string;
}

const CLIENT_KINDS: KindOption[] = [
  {
    value: 'REPLY',
    label: 'Reply to Bureau',
    hint: 'Responds to an office query (resubmits QUERIED cases automatically)',
    badgeClass: 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/30',
  },
  {
    value: 'REFUND',
    label: 'Refund / Credit Request',
    hint: 'Request account credit or duplicate-case reversal',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
  },
  {
    value: 'GENERAL',
    label: 'General Question',
    hint: 'Ask the billing desk a question without changing case status',
    badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  },
];

const OFFICE_KINDS: KindOption[] = [
  {
    value: 'QUERY',
    label: 'Raise Query',
    hint: 'Flags case as QUERIED and alerts the practitioner',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  },
  {
    value: 'CODE_REQUEST',
    label: 'Code / ICD-10 Request',
    hint: 'Flags case as QUERIED for tariff, modifier, or ICD-10 clarification',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  {
    value: 'REPLY',
    label: 'Office Reply',
    hint: 'Reply to practitioner message',
    badgeClass: 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/30',
  },
  {
    value: 'GENERAL',
    label: 'Case Note',
    hint: 'Post an update visible to the practitioner',
    badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  },
];

const KIND_META: Record<
  MessageKind,
  { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  QUERY: {
    label: 'BUREAU QUERY',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    icon: AlertTriangle,
  },
  CODE_REQUEST: {
    label: 'CODE REQUEST',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    icon: FileQuestion,
  },
  REFUND: {
    label: 'REFUND REQUEST',
    badgeClass: 'bg-purple-500/15 text-purple-300 border-purple-500/30',
    icon: RotateCcw,
  },
  REPLY: {
    label: 'REPLY',
    badgeClass: 'bg-[#00D2C6]/15 text-[#00D2C6] border-[#00D2C6]/30',
    icon: MessageSquare,
  },
  GENERAL: {
    label: 'NOTE',
    badgeClass: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    icon: HelpCircle,
  },
};

function formatSastTimestamp(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-ZA', {
      timeZone: 'Africa/Johannesburg',
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function CaseThread({
  caseId,
  supabase: externalSupabase,
  userId: externalUserId,
  onActivity,
  role = 'client',
  currentStatus,
  autoMarkRead = true,
  onMessagePosted,
  onUnreadCleared,
  className = '',
}: CaseThreadProps) {
  const supabase = useMemo(() => externalSupabase ?? createClient(), [externalSupabase]);
  const availableKinds = role === 'office' ? OFFICE_KINDS : CLIENT_KINDS;

  const [messages, setMessages] = useState<CaseMessage[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [sending, setSending] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedKind, setSelectedKind] = useState<MessageKind>(
    role === 'office'
      ? currentStatus === 'QUERIED'
        ? 'REPLY'
        : 'QUERY'
      : 'REPLY'
  );
  const [draft, setDraft] = useState<string>('');
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (role === 'office') {
      setSelectedKind(currentStatus === 'QUERIED' ? 'REPLY' : 'QUERY');
    } else {
      setSelectedKind('REPLY');
    }
  }, [caseId, role, currentStatus]);

  const markRead = useCallback(async () => {
    if (!autoMarkRead || !caseId) return;
    const { error: readErr } = await supabase.rpc('mark_case_thread_read', {
      p_case_id: caseId,
    });
    if (!readErr && onUnreadCleared) {
      onUnreadCleared();
    }
  }, [autoMarkRead, caseId, onUnreadCleared, supabase]);

  const loadMessages = useCallback(async () => {
    if (!caseId) return;
    setLoading(true);
    setError(null);

    const { data, error: fetchErr } = await supabase
      .from('case_messages')
      .select('id, case_id, sender_id, sender_role, sender_name, kind, body, created_at')
      .eq('case_id', caseId)
      .order('created_at', { ascending: true });

    if (fetchErr) {
      setError(fetchErr.message || 'Unable to load case thread.');
      setLoading(false);
      return;
    }

    setMessages((data as CaseMessage[]) || []);
    setLoading(false);
    await markRead();
  }, [caseId, markRead, supabase]);

  useEffect(() => {
    void loadMessages();
  }, [loadMessages]);

  useEffect(() => {
    if (!caseId) return;

    const channel = supabase
      .channel(`case-thread-${caseId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'case_messages',
          filter: `case_id=eq.${caseId}`,
        },
        (payload) => {
          const incoming = payload.new as CaseMessage;
          setMessages((prev) => {
            if (prev.some((m) => m.id === incoming.id)) return prev;
            return [...prev, incoming];
          });
          void markRead();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [caseId, markRead, supabase]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [messages.length]);

  const handleSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;

    setSending(true);
    setError(null);

    const { data, error: postErr } = await supabase.rpc('post_case_message', {
      p_case_id: caseId,
      p_kind: selectedKind,
      p_body: trimmed,
    });

    if (postErr) {
      setError(postErr.message || 'Failed to send message.');
      setSending(false);
      return;
    }

    if (data && typeof data === 'object' && 'id' in data) {
      const created = data as CaseMessage;
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
    } else {
      await loadMessages();
      await onActivity?.();
    }

    setDraft('');
    setSending(false);
    if (onMessagePosted) {
      onMessagePosted(selectedKind);
    }
  };

  const activeKindOption = availableKinds.find((k) => k.value === selectedKind) || availableKinds[0];

  return (
    <div
      className={`rounded-xl border border-white/10 bg-[#0B0E14] shadow-inner overflow-hidden ${className}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-white/10 bg-gradient-to-r from-[#111622] to-[#0B0E14]">
        <div className="flex items-center gap-2">
          <MessageSquare className="w-4 h-4 text-[#00D2C6]" />
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-200">
            Case Communication Thread
          </span>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-white/5 text-slate-400 border border-white/10">
            {messages.length}
          </span>
        </div>
        <span className="text-[11px] font-mono text-slate-500">
          {role === 'office' ? 'BUREAU DESK' : 'PRACTITIONER'}
        </span>
      </div>

      {/* Messages Feed */}
      <div className="max-h-72 overflow-y-auto p-4 space-y-3 bg-[#080A0F]/80">
        {loading ? (
          <div className="flex items-center justify-center py-8 gap-2 text-xs font-mono text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#00D2C6]" />
            <span>SYNCING CASE THREAD...</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="text-center py-8 px-4">
            <p className="text-xs text-slate-400">No messages on this case yet.</p>
            <p className="text-[11px] text-slate-500 mt-1">
              {role === 'office'
                ? 'Raise a query, request tariff/ICD-10 clarification, or leave a note below.'
                : 'Send a reply, refund request, or general question to the billing office.'}
            </p>
          </div>
        ) : (
          messages.map((msg) => {
            const isOffice = msg.sender_role === 'office';
            const isOwnSide =
              (role === 'office' && isOffice) || (role === 'client' && msg.sender_role === 'client');
            const meta = KIND_META[msg.kind] || KIND_META.GENERAL;
            const KindIcon = meta.icon;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${isOwnSide ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-xl px-3.5 py-2.5 border ${
                    isOffice
                      ? 'bg-[#121926] border-[#00D2C6]/25 text-slate-100'
                      : 'bg-[#151821] border-white/10 text-slate-100'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 mb-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-300">
                      {isOffice ? (
                        <ShieldCheck className="w-3.5 h-3.5 text-[#00D2C6]" />
                      ) : (
                        <Stethoscope className="w-3.5 h-3.5 text-sky-400" />
                      )}
                      {msg.sender_name || (isOffice ? 'Billing Bureau' : 'Practitioner')}
                    </span>

                    <span
                      className={`inline-flex items-center gap-1 text-[10px] font-mono px-1.5 py-0.5 rounded border ${meta.badgeClass}`}
                    >
                      <KindIcon className="w-2.5 h-2.5" />
                      {meta.label}
                    </span>

                    <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-500 ml-auto">
                      <Clock className="w-2.5 h-2.5" />
                      {formatSastTimestamp(msg.created_at)}
                    </span>
                  </div>

                  <p className="text-xs leading-relaxed whitespace-pre-wrap text-slate-200">
                    {msg.body}
                  </p>
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Composer */}
      <form onSubmit={handleSend} className="p-3.5 border-t border-white/10 bg-[#0D1119] space-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          {availableKinds.map((opt) => {
            const active = selectedKind === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setSelectedKind(opt.value)}
                className={`text-[11px] font-medium px-2.5 py-1 rounded-lg border transition ${
                  active
                    ? 'bg-[#00D2C6]/20 text-[#00D2C6] border-[#00D2C6]/50 shadow-[0_0_12px_rgba(0,210,198,0.15)]'
                    : 'bg-white/[0.03] text-slate-400 border-white/10 hover:text-slate-200 hover:border-white/20'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <p className="text-[11px] text-slate-500">{activeKindOption.hint}</p>

        {error && (
          <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
            {error}
          </div>
        )}

        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSend();
              }
            }}
            placeholder={
              role === 'office'
                ? 'Type query details, requested codes, or reply (Ctrl+Enter to send)...'
                : 'Type your reply or message to the billing office (Ctrl+Enter to send)...'
            }
            className="flex-1 resize-none rounded-lg bg-[#080A0F] border border-white/10 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-[#00D2C6]/60"
          />
          <button
            type="submit"
            disabled={!draft.trim() || sending}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-[#00D2C6] text-[#061014] font-semibold text-xs hover:bg-[#19e6da] disabled:opacity-40 disabled:cursor-not-allowed transition shrink-0"
          >
            {sending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>Send</span>
          </button>
        </div>

        <div className="flex items-center justify-between text-[10px] text-slate-500 font-mono">
          <span>CTRL+ENTER TO SEND</span>
          <span className="inline-flex items-center gap-1 text-slate-400">
            <CheckCheck className="w-3 h-3 text-[#00D2C6]" /> REALTIME THREAD
          </span>
        </div>
      </form>
    </div>
  );
}
export default CaseThread;
