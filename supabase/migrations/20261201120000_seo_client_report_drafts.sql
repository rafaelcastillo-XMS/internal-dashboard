-- SEO client reports: drafts, editing and archiving.
-- status: 'draft' (inputs saved, PDF may be missing or stale) | 'generated' (PDF matches inputs).
-- config: period, title, section texts and storage paths of uploaded screenshots, so a
-- report can be reopened and edited. archived_at hides a report without deleting it.
-- Only the dashboard superadmin may delete rows; any internal user can archive/restore.

alter table public.seo_client_reports
  alter column storage_path drop not null,
  add column if not exists status text not null default 'generated'
    check (status in ('draft', 'generated')),
  add column if not exists config jsonb,
  add column if not exists archived_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

drop policy if exists "authenticated update on seo_client_reports" on public.seo_client_reports;
create policy "authenticated update on seo_client_reports"
  on public.seo_client_reports for update
  to authenticated using (true) with check (true);

drop policy if exists "authenticated delete on seo_client_reports" on public.seo_client_reports;
create policy "superadmin delete on seo_client_reports"
  on public.seo_client_reports for delete
  to authenticated using ((select private.is_dashboard_superadmin()));
