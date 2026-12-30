import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('students can review disclosure guidance without leaving the merchant attempt', () => {
  const source = readFileSync('src/app/verify/student/Enrollment.tsx', 'utf8');
  const consent = source.slice(source.indexOf('<p>{status.notices.merchantDisclosure.text}'), source.indexOf('onClick={share}'));
  for (const route of ['privacy', 'trust', 'help']) {
    const link = consent.match(new RegExp(`<Link[^>]*href="/${route}"[^>]*>`))?.[0];
    assert.ok(link, route);
    assert.match(link, /target="_blank"/);
    assert.match(link, /rel="noopener noreferrer"/);
    assert.ok(readFileSync(`src/app/${route}/page.tsx`, 'utf8').length);
  }
});
