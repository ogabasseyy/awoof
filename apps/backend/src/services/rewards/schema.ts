// Install once in a dedicated, empty sandbox database, never in the commerce database.
export const rewardSchema = `
-- Separate from marketplace payments. No live environment, student identifiers or bank details.
CREATE TABLE reward_test_pools (
    id uuid PRIMARY KEY,
    available bigint NOT NULL CHECK (available BETWEEN 0 AND 9007199254740991),
    paused boolean NOT NULL DEFAULT false
);

CREATE TABLE reward_test_orders (
    id uuid PRIMARY KEY,
    pool uuid NOT NULL REFERENCES reward_test_pools,
    terms jsonb NOT NULL,
    blocked boolean NOT NULL DEFAULT false,
    projection jsonb NOT NULL DEFAULT '{}',
    last_scan timestamptz
);
CREATE UNIQUE INDEX reward_test_purchase ON reward_test_orders ((terms->>'merchant'), (terms->>'purchaseRef'));
CREATE UNIQUE INDEX reward_test_attempt ON reward_test_orders ((terms->>'connectionId'), (terms->>'attemptRef'));
CREATE UNIQUE INDEX reward_test_charge ON reward_test_orders ((terms->>'connectionId'), (terms->>'paymentRef'));
CREATE UNIQUE INDEX reward_test_hold ON reward_test_orders ((terms->>'connectionId'), (terms->>'holdRef'));
CREATE INDEX reward_test_work ON reward_test_orders (pool, last_scan NULLS FIRST, id);

CREATE TABLE reward_test_events (
    connection text NOT NULL,
    event_id text NOT NULL,
    reward_id uuid NOT NULL REFERENCES reward_test_orders,
    evidence jsonb NOT NULL,
    PRIMARY KEY (connection,event_id)
);
CREATE TABLE reward_test_effects (
    connection text NOT NULL,
    effect text NOT NULL,
    reward_id uuid NOT NULL REFERENCES reward_test_orders,
    evidence jsonb NOT NULL,
    PRIMARY KEY (connection,effect)
);
CREATE INDEX reward_test_evidence ON reward_test_effects (reward_id);

-- One durable instruction per obligation. Never implicitly resubmit an ambiguous transfer.
CREATE TABLE reward_test_outbox (
    reward_id uuid PRIMARY KEY REFERENCES reward_test_orders,
    reference uuid NOT NULL,
    amount bigint NOT NULL CHECK (amount > 0),
    fee bigint NOT NULL CHECK (fee >= 0),
    status text NOT NULL CHECK (status IN ('processing','success','failed','reversed'))
);
CREATE INDEX reward_test_reference ON reward_test_outbox(reference);
CREATE TABLE reward_test_journal (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    reward_id uuid NOT NULL REFERENCES reward_test_orders,
    entry uuid NOT NULL,
    account text NOT NULL,
    amount bigint NOT NULL CHECK (amount <> 0),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE (entry, account)
);
CREATE INDEX reward_test_history ON reward_test_journal (reward_id);

CREATE TABLE reward_test_batches (
    connection text NOT NULL,
    batch text NOT NULL,
    manifest jsonb NOT NULL,
    PRIMARY KEY(connection,batch)
);

CREATE TABLE reward_test_connections (
    connection text PRIMARY KEY,
    merchant text NOT NULL,
    pool uuid NOT NULL REFERENCES reward_test_pools,
    enabled boolean NOT NULL DEFAULT false
);
CREATE INDEX reward_connections_pool ON reward_test_connections(pool);
CREATE TABLE reward_test_snapshots (
    connection text PRIMARY KEY REFERENCES reward_test_connections,
    observed bigint NOT NULL,
    feed jsonb NOT NULL
);
`;
