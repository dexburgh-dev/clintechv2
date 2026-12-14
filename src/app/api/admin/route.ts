import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function getAdminClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.');
  }

  return createClient(url, serviceKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

function generateLicenseKey(prefix = 'MB-CTB'): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const block = () =>
    Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join('');
  return `${prefix}-${block()}-${block()}`;
}

async function authenticateRequest(req: NextRequest) {
  const supabaseAdmin = getAdminClient();
  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  if (!token) {
    return { error: 'Missing authorization token.', status: 401 as const };
  }

  const {
    data: { user },
    error: userErr,
  } = await supabaseAdmin.auth.getUser(token);

  if (userErr || !user) {
    return { error: 'Invalid or expired session.', status: 401 as const };
  }

  const { data: profile } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', user.id)
    .maybeSingle();

  const { count: adminCount } = await supabaseAdmin
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'admin');

  return {
    supabaseAdmin,
    user,
    profile,
    isAdmin: profile?.role === 'admin',
    canClaimFirstAdmin: (adminCount ?? 0) === 0,
  };
}

export async function GET(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req);
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { supabaseAdmin, user, profile, isAdmin, canClaimFirstAdmin } = auth;

    if (!isAdmin) {
      return NextResponse.json(
        {
          isAdmin: false,
          canClaimFirstAdmin,
          email: user.email,
        },
        { status: 200 }
      );
    }

    const [profilesRes, licensesRes, officeKeysRes, starterRes] = await Promise.all([
      supabaseAdmin
        .from('profiles')
        .select('*')
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('practice_licenses')
        .select('*')
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('bureau_office_keys')
        .select('*'),
      supabaseAdmin
        .from('practice_licenses')
        .select('*')
        .eq('license_key', 'MB-CTB-STARTER-FREE')
        .maybeSingle(),
    ]);

    if (profilesRes.error) throw profilesRes.error;
    if (licensesRes.error) throw licensesRes.error;

    const officeKeyMap = new Map<string, string>();
    for (const row of officeKeysRes.data || []) {
      officeKeyMap.set(row.license_id, row.office_key);
    }

    const seatCountMap = new Map<string, number>();
    for (const p of profilesRes.data || []) {
      if (p.bureau_license_id) {
        seatCountMap.set(p.bureau_license_id, (seatCountMap.get(p.bureau_license_id) || 0) + 1);
      }
    }

    const licenses = (licensesRes.data || []).map((lic) => ({
      ...lic,
      office_key: officeKeyMap.get(lic.id) || null,
      active_users: seatCountMap.get(lic.id) || 0,
    }));

    const licenseNameMap = new Map<string, string>();
    for (const lic of licenses) {
      licenseNameMap.set(lic.id, lic.practice_name || lic.license_key);
    }

    const users = (profilesRes.data || []).map((u) => ({
      ...u,
      license_label: u.bureau_license_id ? licenseNameMap.get(u.bureau_license_id) || 'Linked' : null,
    }));

    const envStatus = {
      supabaseUrl: Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL),
      serviceRoleKey: Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY),
      geminiOcr: Boolean(process.env.GEMINI_API_KEY),
      openAiOcr: Boolean(process.env.OPENAI_API_KEY),
      payfast: Boolean(process.env.PAYFAST_MERCHANT_ID && process.env.PAYFAST_MERCHANT_KEY),
      resendEmail: Boolean(process.env.RESEND_API_KEY),
    };

    return NextResponse.json({
      isAdmin: true,
      canClaimFirstAdmin: false,
      currentUser: profile,
      users,
      licenses,
      starterLicense: starterRes.data || null,
      envStatus,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await authenticateRequest(req);
    if ('error' in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const { supabaseAdmin, user, isAdmin, canClaimFirstAdmin } = auth;
    const body = await req.json();
    const action = String(body?.action || '');

    // One-time bootstrap so the very first owner never needs SQL to become admin
    if (action === 'claim_first_admin') {
      if (!canClaimFirstAdmin && !isAdmin) {
        return NextResponse.json(
          { error: 'An administrator already exists. Ask an existing admin to promote your account.' },
          { status: 403 }
        );
      }

      const { error: upErr } = await supabaseAdmin.from('profiles').upsert(
        {
          id: user.id,
          email: user.email,
          full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'Admin',
          role: 'admin',
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );

      if (upErr) throw upErr;

      await supabaseAdmin.auth.admin.updateUserById(user.id, {
        app_metadata: { role: 'admin' },
      });

      return NextResponse.json({ success: true });
    }

    if (!isAdmin) {
      return NextResponse.json({ error: 'Administrator privileges required.' }, { status: 403 });
    }

    // 1. CREATE USER
    if (action === 'create_user') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '').trim();
      const fullName = String(body.full_name || '').trim();
      const role = ['client', 'office', 'staff', 'admin'].includes(body.role) ? body.role : 'client';
      const practiceName = String(body.practice_name || '').trim() || null;
      const practiceNumber = String(body.practice_number || '').trim() || null;
      const hpcsaNumber = String(body.hpcsa_number || '').trim() || null;
      const cellphone = String(body.cellphone || '').trim() || null;
      const bureauLicenseId = body.bureau_license_id ? String(body.bureau_license_id) : null;

      if (!email || !password || password.length < 6) {
        return NextResponse.json(
          { error: 'Valid email and a password of at least 6 characters are required.' },
          { status: 400 }
        );
      }

      const { data: created, error: createErr } = await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name: fullName || email.split('@')[0],
          practice_name: practiceName,
          practice_number: practiceNumber,
        },
        app_metadata: { role },
      });

      if (createErr || !created.user) {
        throw new Error(createErr?.message || 'Failed to create auth user.');
      }

      const { error: profErr } = await supabaseAdmin.from('profiles').upsert(
        {
          id: created.user.id,
          email,
          contact_email: email,
          full_name: fullName || email.split('@')[0],
          role,
          practice_name: practiceName,
          practice_number: practiceNumber,
          hpcsa_number: hpcsaNumber,
          cellphone,
          bureau_license_id: bureauLicenseId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'id' }
      );

      if (profErr) throw profErr;

      return NextResponse.json({ success: true, userId: created.user.id });
    }

    // 2. UPDATE USER
    if (action === 'update_user') {
      const userId = String(body.user_id || '');
      if (!userId) {
        return NextResponse.json({ error: 'Missing user_id.' }, { status: 400 });
      }

      const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };

      if (typeof body.full_name === 'string') updates.full_name = body.full_name.trim() || null;
      if (typeof body.practice_name === 'string') updates.practice_name = body.practice_name.trim() || null;
      if (typeof body.practice_number === 'string') updates.practice_number = body.practice_number.trim() || null;
      if (typeof body.hpcsa_number === 'string') updates.hpcsa_number = body.hpcsa_number.trim() || null;
      if (typeof body.cellphone === 'string') updates.cellphone = body.cellphone.trim() || null;
      if ('bureau_license_id' in body) {
        updates.bureau_license_id = body.bureau_license_id || null;
      }
      if (body.role && ['client', 'office', 'staff', 'admin'].includes(body.role)) {
        updates.role = body.role;
      }

      const { error: updErr } = await supabaseAdmin
        .from('profiles')
        .update(updates)
        .eq('id', userId);

      if (updErr) throw updErr;

      if (updates.role) {
        await supabaseAdmin.auth.admin.updateUserById(userId, {
          app_metadata: { role: updates.role },
        });
      }

      if (typeof body.new_password === 'string' && body.new_password.trim().length >= 6) {
        const { error: pwErr } = await supabaseAdmin.auth.admin.updateUserById(userId, {
          password: body.new_password.trim(),
        });
        if (pwErr) throw pwErr;
      }

      return NextResponse.json({ success: true });
    }

    // 3. DELETE USER
    if (action === 'delete_user') {
      const userId = String(body.user_id || '');
      if (!userId) {
        return NextResponse.json({ error: 'Missing user_id.' }, { status: 400 });
      }
      if (userId === user.id) {
        return NextResponse.json({ error: 'You cannot delete your own active admin account.' }, { status: 400 });
      }

      const { error: delErr } = await supabaseAdmin.auth.admin.deleteUser(userId);
      if (delErr) throw delErr;

      return NextResponse.json({ success: true });
    }

    // 4. CREATE LICENCE KEY (+ AUTO MB-OFC BUREAU KEY VIA TRIGGER)
    if (action === 'create_license') {
      const planTier = String(body.plan_tier || 'PRO_PAID').toUpperCase();
      const customKey = String(body.license_key || '').trim().toUpperCase();
      const licenseKey = customKey || generateLicenseKey('MB-CTB');
      const practiceName = String(body.practice_name || '').trim() || 'New Practice';
      const contactEmail = String(body.contact_email || '').trim().toLowerCase() || null;
      const agentCity = String(body.agent_city || '').trim() || null;
      const notes = String(body.notes || '').trim() || null;
      const isListedDirectory = Boolean(body.is_listed_directory);

      const maxPractitioners =
        body.max_practitioners === '' || body.max_practitioners === null || body.max_practitioners === undefined
          ? 1
          : Number(body.max_practitioners);

      const monthlyCaseLimit =
        body.monthly_case_limit === '' || body.monthly_case_limit === null || body.monthly_case_limit === undefined
          ? null
          : Number(body.monthly_case_limit);

      let expiresAt: string | null = null;
      if (body.expires_at) {
        expiresAt = new Date(body.expires_at).toISOString();
      } else if (planTier === 'PRO_TRIAL') {
        expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
      }

      const { data: lic, error: licErr } = await supabaseAdmin
        .from('practice_licenses')
        .insert({
          license_key: licenseKey,
          plan_tier: planTier,
          status: 'active',
          practice_name: practiceName,
          contact_email: contactEmail,
          max_practitioners: Number.isFinite(maxPractitioners) ? maxPractitioners : 1,
          monthly_case_limit: Number.isFinite(monthlyCaseLimit) ? monthlyCaseLimit : null,
          expires_at: expiresAt,
          is_listed_directory: isListedDirectory,
          agent_city: agentCity,
          notes,
        })
        .select('*')
        .single();

      if (licErr) throw licErr;

      const { data: ofcRow } = await supabaseAdmin
        .from('bureau_office_keys')
        .select('office_key')
        .eq('license_id', lic.id)
        .maybeSingle();

      return NextResponse.json({
        success: true,
        license: {
          ...lic,
          office_key: ofcRow?.office_key || null,
        },
      });
    }

    // 5. UPDATE LICENCE KEY
    if (action === 'update_license') {
      const licenseId = String(body.license_id || '');
      if (!licenseId) {
        return NextResponse.json({ error: 'Missing license_id.' }, { status: 400 });
      }

      const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };

      if (typeof body.status === 'string') updates.status = body.status.toLowerCase();
      if (typeof body.plan_tier === 'string') updates.plan_tier = body.plan_tier.toUpperCase();
      if (typeof body.practice_name === 'string') updates.practice_name = body.practice_name.trim();
      if (typeof body.contact_email === 'string') updates.contact_email = body.contact_email.trim().toLowerCase() || null;
      if (typeof body.agent_city === 'string') updates.agent_city = body.agent_city.trim() || null;
      if (typeof body.notes === 'string') updates.notes = body.notes.trim() || null;
      if (typeof body.is_listed_directory === 'boolean') updates.is_listed_directory = body.is_listed_directory;
      if ('max_practitioners' in body) {
        updates.max_practitioners = body.max_practitioners === '' || body.max_practitioners === null
          ? null
          : Number(body.max_practitioners);
      }
      if ('monthly_case_limit' in body) {
        updates.monthly_case_limit = body.monthly_case_limit === '' || body.monthly_case_limit === null
          ? null
          : Number(body.monthly_case_limit);
      }
      if ('expires_at' in body) {
        updates.expires_at = body.expires_at ? new Date(body.expires_at).toISOString() : null;
      }

      const { error: updErr } = await supabaseAdmin
        .from('practice_licenses')
        .update(updates)
        .eq('id', licenseId);

      if (updErr) throw updErr;

      return NextResponse.json({ success: true });
    }

    // 6. DELETE LICENCE KEY
    if (action === 'delete_license') {
      const licenseId = String(body.license_id || '');
      if (!licenseId) {
        return NextResponse.json({ error: 'Missing license_id.' }, { status: 400 });
      }

      const { error: delErr } = await supabaseAdmin
        .from('practice_licenses')
        .delete()
        .eq('id', licenseId);

      if (delErr) throw delErr;

      return NextResponse.json({ success: true });
    }

    // 7. UPDATE SYSTEM & ADMIN SETTINGS
    if (action === 'update_settings') {
      if (body.admin_profile) {
        const p = body.admin_profile;
        const { error: profErr } = await supabaseAdmin
          .from('profiles')
          .update({
            full_name: String(p.full_name || '').trim() || null,
            practice_name: String(p.practice_name || '').trim() || null,
            practice_number: String(p.practice_number || '').trim() || null,
            hpcsa_number: String(p.hpcsa_number || '').trim() || null,
            cellphone: String(p.cellphone || '').trim() || null,
            contact_email: String(p.contact_email || '').trim() || null,
            default_facility: String(p.default_facility || '').trim() || null,
            postal_address: String(p.postal_address || '').trim() || null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', user.id);

        if (profErr) throw profErr;
      }

      if (body.starter_monthly_limit !== undefined) {
        const limitNum = Number(body.starter_monthly_limit);
        if (Number.isFinite(limitNum) && limitNum > 0) {
          await supabaseAdmin
            .from('practice_licenses')
            .update({ monthly_case_limit: limitNum, updated_at: new Date().toISOString() })
            .eq('license_key', 'MB-CTB-STARTER-FREE');
        }
      }

      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}