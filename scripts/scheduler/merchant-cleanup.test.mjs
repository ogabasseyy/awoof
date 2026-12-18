import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, utimesSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('cleanup only marks a validated run, detects stale and failed jobs, never prints raw container errors', t => {
  const dir = mkdtempSync(join(tmpdir(), 'awoof-scheduler-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('./merchant-cleanup.sh', import.meta.url));
  const marker = join(dir,'last-success');
  writeFileSync(join(dir,'docker'), `#!/bin/sh
test "$*" = 'exec -u nodejs awoof-backend node dist/scripts/cleanup-benefit-authorizations.js' || exit 9
echo 'private diagnostic' >&2
if [ "$RC" = timeout ]; then
  kill -TERM "$RUN_PID"
  exit 0
fi
echo "$RESULT"
exit "$RC"
`, {mode: 0o700});
  const run = (action, result = '', rc = '0') => {
    const r = spawnSync('sh',['-c','export RUN_PID=$$; exec sh "$1" "$2"','scheduler',script,action],{ encoding:'utf8', env:{
      PATH:dir + ':' + process.env.PATH, HOME:dir, AWOOF_JOB_DIR:dir, RESULT:result, RC:rc,
    }});
    assert.doesNotMatch(r.stderr + r.stdout,/private diagnostic/);
    return r;
  };
  const ok = 'benefit authorization cleanup complete: restored=3 deleted=1 sessions=0';
  assert.notEqual(run('check').status,0);
  assert.notEqual(run('run',ok,'1').status,0);
  assert.notEqual(run('run','unexpected output').status,0);
  assert.equal(existsSync(marker),false);
  assert.equal(run('run',ok).status,0);
  assert.match(readFileSync(marker,'utf8'),/restored=3/);
  assert.equal(run('check').status,0);
  assert.notEqual(run('run',ok,'1').status,0);
  assert.notEqual(run('check').status,0);
  assert.equal(run('run',ok).status,0);
  assert.notEqual(run('run',ok,'timeout').status,0);
  assert.equal(existsSync(join(dir,'failed')),true);
  assert.notEqual(run('check').status,0);
  assert.equal(run('run',ok).status,0);
  assert.equal(run('check').status,0);
  utimesSync(marker,1,1);
  assert.notEqual(run('check').status,0);
});
