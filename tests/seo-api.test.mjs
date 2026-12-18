import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const root = new URL('../', import.meta.url);

test('site-wide SEO audits cannot invoke Next.js APIs or the scheduled runner', () => {
  for (const relative of [
    'app/api/admin/seo/route.ts',
    'app/api/cron/seo/route.ts',
    '.github/workflows/seo-audit.yml',
    'components/seo-audit-dashboard.tsx',
  ]) {
    assert.equal(fs.existsSync(new URL(relative, root)), false, relative);
  }
  const studio = fs.readFileSync(new URL('components/admin-page.tsx', root), 'utf8');
  assert.doesNotMatch(studio, /SeoAuditDashboard|\["seo","SEO Audit"/);
  assert.match(studio, /PropertySeoPanel/);
  assert.match(studio, /HomepageSeoPanel/);
  assert.ok(fs.existsSync(new URL('supabase/migrations/20261110090607_seo_audit_system.sql', root)));
});
