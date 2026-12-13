-- 1. Helper to resolve the signed-in clerk's bureau_license_id without RLS recursion
create or replace function public.current_user_bureau_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select bureau_license_id
  from public.profiles
  where id = auth.uid()
  limit 1;
$$;

-- 2. Lock down practice_licenses (block anon scraping & non-admin writes)
drop policy if exists "Allow read licenses" on public.practice_licenses;
drop policy if exists "Allow insert licenses" on public.practice_licenses;
drop policy if exists "Allow update licenses" on public.practice_licenses;
drop policy if exists "Allow delete licenses" on public.practice_licenses;

create policy "licenses_select_authenticated"
  on public.practice_licenses
  for select
  to authenticated
  using (true);

create policy "licenses_insert_admin_only"
  on public.practice_licenses
  for insert
  to authenticated
  with check (is_admin());

create policy "licenses_update_admin_only"
  on public.practice_licenses
  for update
  to authenticated
  using (is_admin())
  with check (is_admin());

create policy "licenses_delete_admin_only"
  on public.practice_licenses
  for delete
  to authenticated
  using (is_admin());

-- 3. Scope cases to own practitioner, matching bureau office, or global admin
--    and allow practitioners to edit/resubmit uppercase SUBMITTED and QUERIED cases
drop policy if exists "cases_select_own_or_office" on public.cases;
drop policy if exists "cases_update_own_or_office" on public.cases;

create policy "cases_select_own_or_office"
  on public.cases
  for select
  to authenticated
  using (
    client_id = auth.uid()
    or is_admin()
    or (
      is_office_or_admin()
      and bureau_license_id is not null
      and bureau_license_id = public.current_user_bureau_id()
    )
  );

create policy "cases_update_own_or_office"
  on public.cases
  for update
  to authenticated
  using (
    (
      client_id = auth.uid()
      and upper(coalesce(status, 'SUBMITTED')) in ('DRAFT', 'PENDING', 'SUBMITTED', 'QUERIED')
    )
    or is_admin()
    or (
      is_office_or_admin()
      and bureau_license_id is not null
      and bureau_license_id = public.current_user_bureau_id()
    )
  )
  with check (
    client_id = auth.uid()
    or is_admin()
    or (
      is_office_or_admin()
      and bureau_license_id is not null
      and bureau_license_id = public.current_user_bureau_id()
    )
  );

-- 4. Ensure admins can also read all case_audit_logs
drop policy if exists "Office and case owner view audit logs" on public.case_audit_logs;

create policy "Office and case owner view audit logs"
  on public.case_audit_logs
  for select
  to authenticated
  using (
    is_office_or_admin()
    or exists (
      select 1
      from public.cases c
      where c.id = case_audit_logs.case_id
        and c.client_id = auth.uid()
    )
  );

-- 5. Prevent non-admin users from self-escalating their role via client API
create or replace function public.prevent_role_self_escalation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.role is distinct from old.role
     and auth.role() = 'authenticated'
     and not is_admin() then
    raise exception 'Only administrators can change user roles.';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_prevent_role_self_escalation on public.profiles;

create trigger trg_prevent_role_self_escalation
  before update on public.profiles
  for each row
  execute function public.prevent_role_self_escalation();