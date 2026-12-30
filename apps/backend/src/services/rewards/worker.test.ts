import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import type { Pool } from 'pg';
import type { Rail, RewardLedger } from './ledger.js';
import { RewardWorker } from './worker.js';

for (const phase of ['load', 'recovery', 'tick']) {
    test(`losing the advisory lock during ${phase} aborts the sweep and releases the client`, async () => {
        let released = false;
        let ticks = 0;
        const client = Object.assign(new EventEmitter(), {
            async query(sql: string) {
                if (sql.includes('unlock')) assert.fail('should discard the broken connection');
                return { rowCount: 1, rows: [{ ok: true, merchant: 'shop', connection: 'test' }] };
            },
            release(destroy: boolean) { released = destroy; },
        });
        function disconnect(step: string) {
            if (phase === step) client.emit('error', new Error('connection lost'));
        }
        const db = { connect: async () => client } as unknown as Pool;
        const ledger = {
            async recover() { disconnect('recovery'); return []; },
            async tick(_rail: Rail, signal: AbortSignal) {
                ticks++;
                disconnect('tick');
                assert.equal(signal.aborted, true);
                return [];
            },
        } as unknown as RewardLedger;
        const worker = new RewardWorker(db, ledger, { pool: 'qa' } as Rail);
        await assert.rejects(worker.sweep(async () => {
            disconnect('load');
            return [{ merchant: 'shop', connectionId: 'test', events: [], statements: [] }];
        }), /connection lost/);
        assert.equal(ticks, phase === 'tick' ? 1 : 0);
        assert.equal(released, true);
        assert.equal(client.listenerCount('error'), 0);
    });
}
