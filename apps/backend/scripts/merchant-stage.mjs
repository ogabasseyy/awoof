import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { randomUUID, createHmac } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  utimesSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMerchant } from '../../../examples/merchant-integration/server.js';

export async function run({ f, app, token, client, config, axios, claim }) {
  const key = 'sk_test_' + randomUUID();
  const apiOrigin = 'https://api.example.test';
  const api = app.listen(0, '127.0.0.1');
  await once(api, 'listening');
  const local = 'http://127.0.0.1:' + api.address().port;
  const original = axios.defaults.adapter;
  let payment;
  const merchant = createMerchant({
    origin: f.origin,
    apiOrigin,
    webOrigin: 'https://web.example.test',
    privateKey: f.key,
    vendorId: f.vendor,
    productId: f.product,
    amountKobo: 80000,
    paymentGateway: 'paystack_merchant',
    paystackSecret: key,
    dbPath: ':memory:',
    expectedPurpose: 'student-discount',
    async fetchImpl(url, options) {
      if (url.startsWith(apiOrigin + '/'))
        return fetch(local + url.slice(apiOrigin.length), options);
      if (url === 'https://api.paystack.co/transaction/initialize') {
        const body = JSON.parse(options.body);
        assert.equal(body.amount, '80000');
        payment = {
          domain: 'test',
          currency: 'NGN',
          status: 'success',
          reference: body.reference,
          metadata: JSON.parse(body.metadata),
          amount: 81219,
          requested_amount: 80000,
          fees: 1219,
        };
        return Response.json({
          status: true,
          data: {
            reference: body.reference,
            authorization_url: 'https://checkout.paystack.com/test-only',
          },
        });
      }
      assert.equal(
        url,
        'https://api.paystack.co/transaction/verify/' + payment.reference,
      );
      return Response.json({ status: true, data: payment });
    },
  });
  try {
    await client.query(
      'UPDATE products SET price=1000,student_price=800 WHERE id=$1',
      [f.product],
    );
    config.paystack.merchantSecretKeys[f.vendor] = {
      secret: key,
      domain: 'test',
    };
    axios.defaults.adapter = async (req) => {
      assert.equal(
        req.url,
        'https://api.paystack.co/transaction/verify/' + payment.reference,
      );
      return {
        config: req,
        status: 200,
        statusText: 'OK',
        headers: {},
        data: { status: true, data: payment },
      };
    };
    merchant.server.listen(0, '127.0.0.1');
    await once(merchant.server, 'listening');
    let cookie = '';
    function visit(method, path, body = '', headers = {}) {
      return new Promise((resolve, reject) => {
        const req = request(
          {
            hostname: '127.0.0.1',
            port: merchant.server.address().port,
            method,
            path,
            headers: {
              Host: new URL(f.origin).host,
              Origin: f.origin,
              ...(path.startsWith('/webhooks') ? {} : { cookie }),
              ...headers,
            },
          },
          (res) => {
            res.resume();
            res.on('end', () =>
              resolve({ status: res.statusCode, ...res.headers }),
            );
          },
        );
        req.on('error', reject);
        req.end(body);
      });
    }
    const start = await visit('POST', '/checkout');
    assert.equal(start.status, 303, 'create session ' + start.status);
    cookie = start['set-cookie'].map((x) => x.split(';')[0]).join('; ');
    const result = await claim(
      new URL(start.location).searchParams.get('claimSession'),
    );
    assert.equal(
      (await visit('GET', '/awoof/student-claim?assertion=' + result.code))
        .status,
      303,
    );
    assert.equal(
      (
        await visit(
          'POST',
          '/payments/paystack-initialize',
          'email=stage%40example.test',
        )
      ).status,
      303,
    );
    function send(event) {
      const raw = JSON.stringify({ event, data: payment });
      return visit('POST', '/webhooks/paystack', raw, {
        'x-paystack-signature': createHmac('sha512', key)
          .update(raw)
          .digest('hex'),
      });
    }
    const receipts = await Promise.all([
      send('charge.success'),
      send('charge.success'),
      visit('GET', '/payments/paystack-return?reference=' + payment.reference),
    ]);
    assert.deepEqual(
      receipts.map((r) => r.status),
      [200, 200, 303],
    );
    const orders = async () =>
      (
        await client.query(
          'SELECT t.id,t.amount,t.recorded_savings_delta,t.status,p.stock FROM transactions t JOIN products p ON p.id=t.product_id WHERE t.product_id=$1',
          [f.product],
        )
      ).rows;
    const rows = await orders();
    assert.equal(rows.length, 1);
    const [order] = rows;
    assert.deepEqual(
      [+order.amount, +order.recorded_savings_delta, +order.stock],
      [800, 200, 3],
    );
    assert.equal((await send('refund.processed')).status, 200);
    assert.ok(
      merchant.store.find((row) => row.state === 'reconciliation_required'),
    );
    assert.equal((await orders())[0].status, order.status);
    const response = await fetch(
      local + '/api/vendors/orders/' + order.id + '/status',
      {
        method: 'PUT',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ status: 'refunded' }),
      },
    );
    assert.equal(response.status, 200);
    const [returned] = await orders();
    assert.deepEqual([returned.status, +returned.stock], ['refunded', 4]);
    rehearseMonitor();
  } finally {
    axios.defaults.adapter = original;
    delete config.paystack.merchantSecretKeys[f.vendor];
    merchant.server.close();
    merchant.store.close();
    api.close();
  }
}

// Substitute only the container transport. The real cleanup and watchdog run
// against the disposable database. Use a local file as the alert recipient.
function rehearseMonitor() {
  const dir = mkdtempSync(join(tmpdir(), 'awoof-stage-'));
  try {
    writeFileSync(
      join(dir, 'docker'),
      `#!/bin/sh
[ "$*" = "exec -u nodejs awoof-backend node dist/scripts/cleanup-benefit-authorizations.js" ] || exit 1
exec ./node_modules/.bin/tsx src/scripts/cleanup-benefit-authorizations.ts
`,
      { mode: 0o700 },
    );
    const run = (action) =>
      spawnSync(
        '/bin/sh',
        ['../../scripts/scheduler/merchant-cleanup.sh', action],
        {
          encoding: 'utf8',
          timeout: 15000,
          env: {
            ...process.env,
            PATH: dir + ':' + process.env.PATH,
            AWOOF_JOB_DIR: dir,
          },
        },
      );
    assert.equal(run('run').status, 0);
    assert.equal(run('check').status, 0);
    const marker = join(dir, 'last-success');
    assert.match(
      readFileSync(marker, 'utf8'),
      /^benefit authorization cleanup complete: restored=\d+ deleted=\d+ sessions=\d+/,
    );
    utimesSync(marker, 1, 1);
    const missed = run('check');
    assert.equal(missed.status, 1);
    const inbox = join(dir, 'alert');
    writeFileSync(inbox, missed.stderr);
    assert.match(readFileSync(inbox, 'utf8'), /more than ten minutes old/);
    assert.equal(run('run').status, 0);
    assert.equal(run('check').status, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
