import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import {
  PLAN_PRESETS,
  PlanTier,
  generateLicenseKey,
} from '@/lib/licensing';

export const runtime = 'nodejs';

function phpUrlEncode(value: string): string {
  return encodeURIComponent(value.trim())
    .replace(/%20/g, '+')
    .replace(/!/g, '%21')
    .replace(/'/g, '%27')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29')
    .replace(/\*/g, '%2A')
    .replace(/~/g, '%7E');
}

function buildSignaturePayload(data: Record<string, string>, passphrase?: string): string {
  const pairs: string[] = [];
  for (const [key, val] of Object.entries(data)) {
    if (key === 'signature') continue;
    if (val !== undefined && val !== null && val !== '') {
      pairs.push(`${key}=${phpUrlEncode(val)}`);
    }
  }
  if (passphrase && passphrase.trim().length > 0) {
    pairs.push(`passphrase=${phpUrlEncode(passphrase.trim())}`);
  }
  return pairs.join('&');
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const params = new URLSearchParams(rawBody);
    const data: Record<string, string> = {};
    params.forEach((value, key) => {
      data[key] = value;
    });

    const receivedSignature = (data.signature || '').toLowerCase();
    const passphrase = process.env.PAYFAST_PASSPHRASE || '';
    const expectedMerchantId = (process.env.PAYFAST_MERCHANT_ID || '').trim();
    const isSandbox = process.env.PAYFAST_SANDBOX === 'true';

    // 1. Verify Merchant ID
    if (expectedMerchantId && data.merchant_id !== expectedMerchantId) {
      return NextResponse.json({ error: 'Invalid merchant_id' }, { status: 400 });
    }

    // 2. Verify MD5 Signature
    const paramString = buildSignaturePayload(data, passphrase);
    const computedSignature = crypto.createHash('md5').update(paramString).digest('hex').toLowerCase();
    if (!receivedSignature || computedSignature !== receivedSignature) {
      return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
    }

    // 3. Server-to-Server validation with PayFast
    const validateHost = isSandbox
      ? 'https://sandbox.payfast.co.za/eng/query/validate'
      : 'https://www.payfast.co.za/eng/query/validate';

    const validateRes = await fetch(validateHost, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: paramString,
    });
    const validateText = (await validateRes.text()).trim();
    if (validateText !== 'VALID') {
      return NextResponse.json({ error: 'PayFast validation failed' }, { status: 400 });
    }

    // Only provision on COMPLETE payments
    if (data.payment_status !== 'COMPLETE') {
      return NextResponse.json({ received: true, ignoredStatus: data.payment_status }, { status: 200 });
    }

    const pfPaymentId = data.pf_payment_id;
    const userId = data.custom_str1 || '';
    const rawTier = (data.custom_str2 || 'PRO_PAID') as PlanTier;
    const practiceNameInput = (data.custom_str3 || '').trim();
    const preset = PLAN_PRESETS[rawTier];

    if (!pfPaymentId || !userId || !preset || !preset.selfServeCheckout) {
      return NextResponse.json({ error: 'Invalid custom metadata or tier' }, { status: 400 });
    }

    // 4. Verify ZAR amount matches preset price
    const amountGross = Number.parseFloat(data.amount_gross || '0');
    if (Number.isNaN(amountGross) || Math.abs(amountGross - preset.priceZar) > 1.0) {
      return NextResponse.json({ error: 'Amount mismatch' }, { status: 400 });
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false },
    });

    // 5. Idempotency check
    const { data: existingEvent } = await supabase
      .from('payfast_itn_events')
      .select('pf_payment_id')
      .eq('pf_payment_id', pfPaymentId)
      .maybeSingle();

    if (existingEvent) {
      return NextResponse.json({ received: true, duplicate: true }, { status: 200 });
    }

    // 6. Load user profile & existing license
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('id, email, full_name, practice_name, license_id')
      .eq('id', userId)
      .single();

    if (profileErr || !profile) {
      return NextResponse.json({ error: 'Profile not found' }, { status: 404 });
    }

    let targetLicenseId: string | null = profile.license_id ?? null;

    if (targetLicenseId) {
      const { data: currentLic } = await supabase
        .from('practice_licenses')
        .select('*')
        .eq('id', targetLicenseId)
        .maybeSingle();

      // Never overwrite an active Honorary / Founding Membership
      if (currentLic && currentLic.plan_tier === 'FREE_COMP' && currentLic.status === 'active') {
        await supabase.from('payfast_itn_events').insert({
          pf_payment_id: pfPaymentId,
          m_payment_id: data.m_payment_id || null,
          payment_status: data.payment_status,
          amount_gross: amountGross,
          plan_tier: rawTier,
          user_id: userId,
          license_id: currentLic.id,
          raw_payload: data,
        });
        return NextResponse.json({ received: true, preservedHonorary: true }, { status: 200 });
      }

      if (currentLic) {
        const baseDate =
          currentLic.expires_at && new Date(currentLic.expires_at).getTime() > Date.now()
            ? new Date(currentLic.expires_at)
            : new Date();
        baseDate.setDate(baseDate.getDate() + 31);

        await supabase
          .from('practice_licenses')
          .update({
            plan_tier: rawTier,
            status: 'active',
            monthly_case_limit: preset.defaultMonthlyLimit,
            max_practitioners: Math.max(currentLic.max_practitioners || 1, preset.defaultPractitioners),
            expires_at: baseDate.toISOString(),
          })
          .eq('id', currentLic.id);
      } else {
        targetLicenseId = null;
      }
    }

    if (!targetLicenseId) {
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 31);

      const { data: createdLic, error: createErr } = await supabase
        .from('practice_licenses')
        .insert({
          practice_name:
            practiceNameInput || profile.practice_name || profile.full_name || 'ClinTech Practice',
          contact_email: data.email_address || profile.email,
          license_key: generateLicenseKey(),
          plan_tier: rawTier,
          status: 'active',
          monthly_case_limit: preset.defaultMonthlyLimit,
          max_practitioners: preset.defaultPractitioners,
          expires_at: expiresAt.toISOString(),
          issued_by: 'PayFast Self-Serve',
          notes: `Activated via PayFast (${pfPaymentId})`,
        })
        .select('id')
        .single();

      if (createErr || !createdLic) {
        return NextResponse.json({ error: 'Failed to provision licence' }, { status: 500 });
      }

      targetLicenseId = createdLic.id;

      await supabase
        .from('profiles')
        .update({ license_id: targetLicenseId })
        .eq('id', userId);
    }

    // 7. Record processed ITN event
    await supabase.from('payfast_itn_events').insert({
      pf_payment_id: pfPaymentId,
      m_payment_id: data.m_payment_id || null,
      payment_status: data.payment_status,
      amount_gross: amountGross,
      plan_tier: rawTier,
      user_id: userId,
      license_id: targetLicenseId,
      raw_payload: data,
    });

    return NextResponse.json({ received: true, license_id: targetLicenseId }, { status: 200 });
  } catch (err) {
    console.error('PayFast ITN error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}