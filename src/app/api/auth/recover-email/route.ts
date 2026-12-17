import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';

const RATE_WINDOW_MS = 10 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 8;
const attemptsByIp = new Map<string, { count: number; resetAt: number }>();

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = attemptsByIp.get(ip);
  if (!entry || entry.resetAt <= now) {
    attemptsByIp.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_MAX_ATTEMPTS;
}

function maskEmail(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0) return '••••@••••';
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex);
  if (local.length === 1) return `${local}••••${domain}`;
  if (local.length === 2) return `${local[0]}••••${local[1]}${domain}`;
  return `${local.slice(0, 2)}••••${local.slice(-1)}${domain}`;
}

function buildPhoneVariants(raw: string): string[] {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return [];
  const variants = new Set<string>([raw.trim(), digits]);
  if (digits.startsWith('0') && digits.length === 10) {
    variants.add(`27${digits.slice(1)}`);
    variants.add(`+27${digits.slice(1)}`);
  } else if (digits.startsWith('27') && digits.length === 11) {
    variants.add(`0${digits.slice(2)}`);
    variants.add(`+${digits}`);
  }
  return Array.from(variants);
}

export async function POST(req: NextRequest) {
  try {
    const ip =
      req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
    if (isRateLimited(ip)) {
      return NextResponse.json(
        {
          found: false,
          error: 'Too many lookup attempts. Please wait 10 minutes and try again.',
        },
        { status: 429 }
      );
    }

    const body = (await req.json()) as { identifier?: string };
    const rawIdentifier = (body.identifier || '').trim();

    if (rawIdentifier.length < 4) {
      return NextResponse.json(
        {
          found: false,
          error:
            'Enter your HPCSA number, BHF practice number, or registered cellphone.',
        },
        { status: 400 }
      );
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !serviceRoleKey) {
      return NextResponse.json(
        { found: false, error: 'Server auth recovery is not configured.' },
        { status: 500 }
      );
    }

    const supabase = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false },
    });

    const compactUpper = rawIdentifier.replace(/\s+/g, '').toUpperCase();
    const digitsOnly = rawIdentifier.replace(/\D/g, '');
    const phoneVariants = buildPhoneVariants(rawIdentifier);

    // Search profiles by HPCSA number, BHF practice number, or cellphone
    const { data: candidates, error: queryError } = await supabase
      .from('profiles')
      .select(
        'id, full_name, practice_name, practice_number, hpcsa_number, cellphone, contact_email'
      )
      .limit(200);

    if (queryError) {
      return NextResponse.json(
        { found: false, error: 'Unable to verify practice records right now.' },
        { status: 500 }
      );
    }

    const matched = (candidates || []).find((row) => {
      const hpcsa = String(row.hpcsa_number || '')
        .replace(/\s+/g, '')
        .toUpperCase();
      const bhf = String(row.practice_number || '')
        .replace(/\s+/g, '')
        .toUpperCase();
      const cellDigits = String(row.cellphone || '').replace(/\D/g, '');

      if (hpcsa && (hpcsa === compactUpper || (digitsOnly.length >= 5 && hpcsa.endsWith(digitsOnly)))) {
        return true;
      }
      if (bhf && (bhf === compactUpper || (digitsOnly.length >= 5 && bhf === digitsOnly))) {
        return true;
      }
      if (
        cellDigits.length >= 9 &&
        phoneVariants.some((v) => v.replace(/\D/g, '') === cellDigits)
      ) {
        return true;
      }
      return false;
    });

    if (!matched) {
      return NextResponse.json(
        {
          found: false,
          error:
            'No matching practitioner or office profile found. Check your HPCSA, BHF practice number, or cellphone.',
        },
        { status: 404 }
      );
    }

    const { data: authUserData, error: authErr } =
      await supabase.auth.admin.getUserById(matched.id);

    const loginEmail =
      authUserData?.user?.email || matched.contact_email || '';

    if (authErr || !loginEmail) {
      return NextResponse.json(
        {
          found: false,
          error:
            'Account found, but no login email is linked. Contact MediBurgh Support.',
        },
        { status: 404 }
      );
    }

    const maskedEmail = maskEmail(loginEmail);
    let emailReminderSent = false;

    const resendKey = process.env.RESEND_API_KEY;
    const fromEmail =
      process.env.RESEND_FROM_EMAIL || 'ClinTechBills <noreply@mediburgh.co.za>';

    if (resendKey) {
      try {
        const resendRes = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [loginEmail],
            subject: 'ClinTechBills · Your Login Username Reminder',
            html: `
              <div style="font-family:sans-serif;background:#090B0E;color:#F3F6FA;padding:24px;border-radius:12px;">
                <h2 style="color:#00D2C6;margin:0 0 12px;">ClinTechBills Login Reminder</h2>
                <p style="margin:0 0 12px;">Hello ${matched.full_name || 'Practitioner'},</p>
                <p style="margin:0 0 12px;">You requested a reminder of the username / email linked to your ClinTechBills account${
                  matched.practice_name ? ` (<strong>${matched.practice_name}</strong>)` : ''
                }:</p>
                <p style="font-size:16px;font-weight:bold;color:#00E5FF;background:#111622;padding:12px 16px;border-radius:8px;display:inline-block;">${loginEmail}</p>
                <p style="margin:16px 0 0;font-size:12px;color:#94A3B8;">If you did not request this reminder, you can safely ignore this message.</p>
              </div>
            `,
          }),
        });
        emailReminderSent = resendRes.ok;
      } catch {
        emailReminderSent = false;
      }
    }

    return NextResponse.json({
      found: true,
      maskedEmail,
      practiceName: matched.practice_name || matched.full_name || null,
      emailReminderSent,
    });
  } catch (err) {
    console.error('recover-email error:', err);
    return NextResponse.json(
      { found: false, error: 'Unexpected error looking up login email.' },
      { status: 500 }
    );
  }
}