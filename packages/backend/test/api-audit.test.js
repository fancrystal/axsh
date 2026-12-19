import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { openDatabase } from '../src/db.js'

test('all HTTP routes support the storefront and admin settlement workflow', async t => {
  const mysqlOptions = process.env.AXSH_AUDIT_MYSQL ? JSON.parse(process.env.AXSH_AUDIT_MYSQL) : undefined
  if (mysqlOptions && !/^axsh_audit_[a-z0-9_]+$/.test(mysqlOptions.database)) throw new Error('Use an isolated audit database')
  const db = await openDatabase({ mysqlOptions })
  const app = await createApp(db, { secret: 'isolated-api-audit-secret-2026', adminPassword: 'Audit6' })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await db.close()
  })

  const base = `http://127.0.0.1:${server.address().port}/api`
  async function call(path, token, body, status = 200) {
    const response = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    const payload = await response.json()
    assert.equal(response.status, status, `${path}: ${payload.error ?? ''}`)
    return payload.data
  }
  const key = () => ({ requestId: randomUUID() })
  const rootPhone = '13900000171'
  const buyerPhone = '13900000172'
  const mailing = { method: 'mail', recipient: '审核收件人', phone: buyerPhone, address: '广东省审核地址' }

  assert.deepEqual(await call('/health'), { ok: true })
  assert.deepEqual((await call('/products')).map(item => item.cost), [12800, 384000, 1996800])
  const admin = (await call('/admin/login', null, { username: 'admin', password: 'Audit6' })).token
  const root = await call('/admin/users', admin, { phone: rootPhone, name: '审核首批', password: 'Root66' })
  assert.equal((await call(`/admin/users?q=${rootPhone}`, admin))[0].id, root.id)
  await call('/register', null, { phone: buyerPhone, name: '审核用户', parentPhone: rootPhone, password: 'User66' }, 400)
  await call(`/admin/users/${root.id}/profile`, admin, { name: '审核社区' })
  const rootToken = (await call('/login', null, { phone: rootPhone, password: 'Root66' })).token
  await call(`/admin/users/${root.id}/credit`, admin, { amount: '19968', ...key() })
  await call('/orders', rootToken, { sku: 'community', expectedCost: 1996800, method: 'pickup', ...key() }, 400)
  await call('/orders', rootToken, { sku: 'community', expectedCost: 1280000, ...mailing, ...key() }, 409)
  const rootOrder = await call('/orders', rootToken, { sku: 'community', expectedCost: 1996800, ...mailing, ...key() })
  assert.equal(rootOrder.status, 'completed')
  assert.equal((await call('/admin/orders?method=mail', admin))[0].id, rootOrder.id)
  assert.equal((await call('/me', rootToken)).role, 'community')

  const buyer = (await call('/register', null, { phone: buyerPhone, name: '审核用户', parentPhone: rootPhone, password: 'User66' })).token
  const buyerProfile = await call('/me', buyer)
  assert.equal(buyerProfile.parent_id, root.id)
  await call('/orders/retail-mail-address', null, undefined, 401)
  assert.equal(await call('/orders/retail-mail-address', buyer), null)
  await call(`/admin/users/${buyerProfile.id}/credit`, admin, { amount: '20324', ...key() })
  await call('/transfer', buyer, { phone: rootPhone, password: 'bad123', amount: '100', ...key() }, 403)
  await call('/transfer', buyer, { phone: rootPhone, password: 'User66', amount: '100', ...key() })
  assert.equal((await call('/me', rootToken)).personal, 1996800)
  assert.equal((await call('/me', rootToken)).team, 0)

  const pickup = { sku: 'retail', expectedCost: 12800, method: 'pickup', ...key() }
  for (const expectedCost of [undefined, 10000, '12800']) {
    await call('/orders', buyer, { ...pickup, expectedCost }, 409)
  }
  assert.equal((await call('/me', buyer)).product, 2022400)
  const [retail1, retailRetry] = await Promise.all([call('/orders', buyer, pickup), call('/orders', buyer, pickup)])
  assert.equal(retail1.id, retailRetry.id)
  assert.equal(retail1.title, '128 产品券零售包')
  assert.equal(retail1.cost, 12800)
  assert.equal((await call('/orders', buyer, { ...pickup, expectedCost: undefined })).id, retail1.id)
  assert.equal(retail1.store_id, root.id)
  assert.equal(retail1.status, 'completed')
  const savedAddress = { recipient: '零售收件人', phone: '13900000199', address: '广东省零售测试地址' }
  await call('/orders', buyer, { sku: 'retail', expectedCost: 12800, method: 'mail', ...savedAddress, ...key() })
  assert.deepEqual(await call('/orders/retail-mail-address', buyer), savedAddress)
  assert.equal(await call('/orders/retail-mail-address', rootToken), null)
  assert.equal((await call('/me', rootToken)).exchange, 12800)
  const lottery = await call('/draw', buyer)
  assert.equal(lottery.remaining, 60)
  await call('/admin/draw/settings', buyer, undefined, 401)
  assert.deepEqual(await call('/admin/draw/settings', admin), [2600, 2100, 1700, 1400, 1000, 800, 400])
  await call('/admin/draw/settings', admin, { weights: [2600, 2100, 1700, 1400, 1000, 800, 401] }, 400)
  const adjusted = [2700, 2000, 1700, 1400, 1000, 800, 400]
  assert.deepEqual(await call('/admin/draw/settings', admin, { weights: adjusted }), adjusted)
  const won = await call('/draw', buyer, key())
  assert.ok(won.amount >= 0 && won.amount <= 600)
  assert.equal((await call('/me', buyer)).balance, won.amount)
  await call('/draw', buyer, key(), 409)
  await call(`/admin/users/${root.id}/redeem`, admin, { amount: '100', ...key() })
  assert.equal((await call('/redemptions', rootToken))[0].delta, -10000)
  assert.equal((await call('/ledger/exchange', rootToken)).length, 2)
  assert.equal((await call(`/admin/users/${root.id}/ledger/exchange`, admin)).length, 2)
  await call('/orders', buyer, { sku: 'flagship', expectedCost: 256000, ...mailing, ...key() }, 409)
  const flagship = await call('/orders', buyer, { sku: 'flagship', expectedCost: 384000, ...mailing, ...key() })
  assert.deepEqual(await call('/orders/retail-mail-address', buyer), savedAddress)
  await call('/orders', buyer, { sku: 'flagship', expectedCost: 384000, ...mailing, ...key() }, 409)
  assert.equal(flagship.activation, 'active')
  assert.equal((await call('/me', buyer)).role, 'flagship')
  await call('/orders', buyer, { sku: 'community', expectedCost: 1996800, ...mailing, ...key() }, 409)
  await call('/orders', buyer, { sku: 'community', expectedCost: 1024000, ...mailing, ...key() }, 409)
  assert.equal((await call('/me', buyer)).product, 1612800)
  const upgrade = await call('/orders', buyer, { sku: 'community', expectedCost: 1612800, ...mailing, ...key() })
  assert.equal(upgrade.cost, 1612800)
  assert.equal(upgrade.address, mailing.address)
  assert.equal(upgrade.activation, 'active')
  assert.equal((await call('/me', buyer)).role, 'community')
  assert.equal((await call('/orders', buyer)).length, 4)
  assert.equal((await call('/orders', rootToken)).length, 1)
  assert.equal((await call('/team', rootToken)).team, 2022400)
  assert.equal((await call('/team', rootToken)).teamCount, 1)
  await call(`/team?parent=${root.id}`, buyer, undefined, 404)
  assert.deepEqual(await call('/admin/orders/total', admin), { count: 5, total: 4019200 })
  assert.equal((await call('/me', rootToken)).balance, 563300)

  const withdrawal = await call('/withdrawals', rootToken, { amount: '85.50', ...key() })
  assert.equal(withdrawal.fee, 513)
  assert.equal(withdrawal.net, 8037)
  assert.equal((await call('/admin/withdrawals?status=pending', admin))[0].id, withdrawal.id)
  await call(`/admin/withdrawals/${withdrawal.id}/review`, admin, { decision: 'reject', reason: '审核测试' })
  assert.equal((await call('/me', rootToken)).balance, 563300)
  const approved = await call('/withdrawals', rootToken, { amount: '80', ...key() })
  await call(`/admin/withdrawals/${approved.id}/review`, admin, { decision: 'paid' })
  await call(`/admin/withdrawals/${approved.id}/review`, admin, { decision: 'paid' }, 409)
  const direct = await call(`/admin/users/${root.id}/withdrawals`, admin, { amount: '10', ...key() })
  assert.equal(direct.fee, 0)
  assert.equal((await call('/withdrawals', rootToken)).length, 3)
  await call('/admin/withdrawals', buyer, undefined, 401)
  await call('/admin/dashboard', buyer, undefined, 401)
  const dashboard = await call('/admin/dashboard', admin)
  assert.equal(dashboard.users.count, 2)
  assert.equal(dashboard.orders.count, 5)
  assert.equal(dashboard.orders.total, 4019200)
  assert.equal(dashboard.wallet.commission, 563300)
  assert.equal(dashboard.withdrawals.paidCount, 2)
  assert.equal(dashboard.trend.length, 30)
  assert.equal(dashboard.trend.at(-1).orders, 5)
  assert.deepEqual(dashboard.orders.methods, { mail: 4, pickup: 1 })

  const legacy = await call('/admin/users', admin, { phone: '13900000173', name: '历史门店', password: 'User66' })
  await db.write(async tx => {
    for (const [kind, id, cost] of [['flagship', legacy.id, 300000], ['community', legacy.id, 2000000], ['flagship', root.id, 300000]]) {
      await tx.run(`INSERT INTO orders (user_id, kind, title, cost, method, target_role, activation, status)
        VALUES (?, ?, ?, ?, 'mail', ?, 'pending', 'mail_pending')`, [id, kind, kind, cost, kind])
    }
  })
  assert.equal((await call('/me', rootToken)).role, 'community')
  assert.equal((await call('/admin/users?q=13900000173', admin))[0].role, 'guest')
  const oldOrders = await call('/admin/orders?method=mail', admin)
  assert.ok(oldOrders.every(order => order.status === 'completed'))
  assert.deepEqual(oldOrders.filter(order => order.user_id === legacy.id).map(order => order.cost), [2000000, 300000])
  const legacyLogin = await call('/login', null, { phone: legacy.phone, password: 'User66' })
  assert.equal((await call('/me', legacyLogin.token)).balance, 0)
  await call('/orders', legacyLogin.token, { sku: 'community', expectedCost: 1996800, ...mailing, ...key() }, 409)

  // A request completed before repricing has no expectedCost and keeps its historical response.
  const previous = { sku: 'retail', method: 'pickup', ...key() }
  const fingerprint = createHash('sha256').update(JSON.stringify(['order', 'retail', 'pickup', null, null, null])).digest('hex')
  const title = '100 产品券零售包'
  await db.write(async tx => {
    const { insertId } = await tx.run(`INSERT INTO orders (user_id, kind, title, cost, method, activation, status)
      VALUES (?, 'retail', ?, 10000, 'pickup', 'none', 'completed')`, [legacy.id, title])
    const row = await tx.one('SELECT * FROM orders WHERE id = ?', [insertId])
    await tx.run('INSERT INTO requests (actor, request_id, fingerprint, response) VALUES (?, ?, ?, ?)',
      [`user:${legacy.id}`, previous.requestId, fingerprint, JSON.stringify(row)])
  })
  const replay = await call('/orders', legacyLogin.token, previous)
  const [listed] = await call('/orders', legacyLogin.token)
  assert.equal(replay.id, listed.id)
  for (const order of [replay, listed]) {
    assert.equal(order.title, title)
    assert.equal(order.cost, 10000)
  }
  assert.equal((await call('/draw', legacyLogin.token)).remaining, 0)

  const path = '/balance-to-product'
  const convert = { amount: '12.50', ...key() }
  const before = await call('/me', rootToken)
  await call(path, null, convert, 401)
  await call(path, admin, convert, 401)
  await call(path, legacyLogin.token, convert, 409)
  await call(path, rootToken, { amount: '1' }, 400)
  for (const amount of [-1, 0, '0.001', [1], null, '1e2']) {
    await call(path, rootToken, { ...convert, amount }, 400)
  }
  await call(path, rootToken, { ...convert, direction: 'product_to_balance' }, 400)
  await call(path, rootToken, { ...convert, userId: legacy.id }, 400)
  const expected = { amount: 1250, balance: before.balance - 1250, product: before.product + 1250 }
  const replies = await Promise.all([call(path, rootToken, convert), call(path, rootToken, convert)])
  assert.deepEqual(replies, [expected, expected])
  await call(path, rootToken, { ...convert, amount: 13 }, 409)
  await call('/withdrawals', rootToken, { ...convert, amount: 80 }, 409)
  assert.deepEqual(await call('/me', rootToken), { ...before, balance: expected.balance, product: expected.product })
  for (const [account, delta] of [['balance', -1250], ['product', 1250]]) {
    const rows = await call('/ledger/' + account, rootToken)
    assert.deepEqual(rows.filter(row => row.entry === 'balance_to_product').map(row => row.delta), [delta])
  }
  assert.equal((await call('/me', legacyLogin.token)).product, legacy.product)
})
