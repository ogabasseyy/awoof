import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'

function receipt(result) {
  const fmt = new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' })
  const labels = {
    not_requested: 'Not requested',
    unverified: 'Unverified',
    observed: 'Observed',
    mismatch: 'Mismatch — review required',
  }
  const verified = result.payment === 'verified'
  return `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Awoof | Paystack Test</title>
<style>body{font:18px/1.5 system-ui;color:#182446;background:#f4f7ff;margin:12vh auto;padding:1.5rem;max-width:32rem}
main{background:white;border-radius:1rem;padding:2rem}strong{color:#204dd2}h1{line-height:1.1}</style>
<main><strong>AWOOF · PAYSTACK TEST</strong>
<h1>${verified ? 'Payment verified' : 'Waiting for verification'}</h1>
${
  verified
    ? `<p>Order · ${fmt.format(result.grossMinor / 100)}<br>Checkout total · ${fmt.format(result.chargedMinor / 100)}</p>
<p>Split allocation · ${labels[result.allocation]}</p>
${result.run === 'split' ? `<p>Flat split instruction · ${labels[result.flatInstruction]}</p>` : ''}`
    : '<p>Refresh to check again. Do not repeat the payment.</p>'
}
<p>No real money moved. Settlement and cashback payout remain unverified.</p></main></html>`
}

export async function listenForReturn(client, attempt, report) {
  const route = '/return/' + randomBytes(16).toString('hex')
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
    )
    res.setHeader('Referrer-Policy', 'no-referrer')
    if (req.method !== 'GET' || req.headers.host !== host || !req.url.startsWith(route + '?'))
      return res.writeHead(400).end()
    const params = new URLSearchParams(req.url.slice(route.length + 1))
    if (
      params.getAll('reference').length !== 1 ||
      params.get('reference') !== attempt.reference ||
      params.getAll('trxref').some((v) => v !== attempt.reference)
    )
      return res.writeHead(400).end()
    try {
      const result = await client.verify(attempt)
      report(result)
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(receipt(result))
      if (result.payment === 'verified') close()
    } catch {
      res
        .writeHead(503, { 'Content-Type': 'text/plain' })
        .end('Unable to verify. Refresh to retry verification only.')
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const host = '127.0.0.1:' + server.address().port
  const timer = setTimeout(close, 15 * 60 * 1000)
  function close() {
    clearTimeout(timer)
    if (server.listening) server.close()
  }
  return { callback: 'http://' + host + route, close }
}
