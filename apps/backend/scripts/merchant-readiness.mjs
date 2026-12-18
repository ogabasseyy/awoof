import { pathToFileURL } from 'node:url';
import pg from 'pg';

// Operator-only diagnostic. No student lookup, key rotation, quota or payment calls.
export async function checkMerchant(client, { vendor, product, origin, amount }, keys) {
  const site = new URL(origin);
  if (site.protocol !== 'https:' || site.origin !== origin || !/^[1-9]\d*$/.test(amount) || !Number.isSafeInteger(Number(amount))) {
    throw new Error('Expected canonical HTTPS origin and positive integer kobo');
  }
  const { rows } = await client.query(`SELECT
    EXISTS (SELECT 1 FROM vendors v JOIN users u ON v.user_id = u.id
      WHERE v.id = $1 AND v.status = 'active' AND v.deleted_at IS NULL
      AND u.deleted_at IS NULL AND u.role = 'vendor') AS merchant,
    EXISTS (SELECT 1 FROM api_keys WHERE vendor_id = $1 AND status = 'active'
      AND lookup_hash IS NOT NULL AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)) AS "activeKey",
    EXISTS (SELECT 1 FROM widget_configs WHERE vendor_id = $1 AND status = 'active'
      AND $3 = ANY(allowed_origins)) AS "approvedOrigin",
    EXISTS (SELECT 1 FROM products WHERE vendor_id = $1 AND id = $2 AND deleted_at IS NULL
      AND status = 'active' AND stock > 0 AND student_price * 100 = $4::numeric) AS "stockAndQuote"`,
    [vendor, product, origin, amount]);
  const matches = Object.entries(keys).filter(([id]) => id.toLowerCase() === vendor.toLowerCase());
  const key = matches.length === 1 ? matches[0][1] : undefined;
  return { ...rows[0], testPaymentConfigured: key?.domain === 'test' && /^sk_test_\S+$/.test(key.secret) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [vendor, product, origin, amount] = process.argv.slice(2);
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000,
    options: '-c default_transaction_read_only=on -c statement_timeout=5000' });
  try {
    if (!process.env.DATABASE_URL || !vendor || !product || !origin || !amount) throw new Error();
    await client.connect();
    const checks = await checkMerchant(client, { vendor, product, origin, amount }, JSON.parse(process.env.PAYSTACK_MERCHANT_SECRET_KEYS || '{}'));
    console.log(checks);
    if (!Object.values(checks).every(value => value === true)) process.exitCode = 1;
  } catch {
    console.error('Check DATABASE_URL, payment configuration and arguments: vendor UUID, product UUID, HTTPS origin, price in kobo.');
    process.exitCode = 2;
  } finally { await client.end(); }
}
