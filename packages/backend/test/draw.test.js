import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from '../src/db.js'
import { generatePool, defaultWeights, drawDay, validateWeights } from '../src/draw.js'
import { createShop } from '../src/shop.js'

test('draw pools remain within the guarantee even with weights skewed to the lowest prize', () => {
  const extreme = [9979, 6, 5, 4, 3, 2, 1]
  assert.deepEqual(validateWeights(extreme), extreme)
  assert.throws(() => validateWeights([2600, 2100, 1700, 1400, 1000, 750, 451]), /100%/)
  assert.throws(() => validateWeights([2100, 2600, 1700, 1400, 1000, 800, 400]), /递减/)
  for (const weights of [defaultWeights, extreme]) {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const pool = generatePool(weights)
      assert.equal(pool.length, 30)
      const total = pool.reduce((sum, prize) => sum + prize, 0)
      assert.ok(total >= 60 && total <= 100)
    }
  }
  assert.equal(drawDay(new Date('2026-12-11T15:59:59Z')), '2026-12-11')
  assert.equal(drawDay(new Date('2026-12-11T16:00:00Z')), '2026-12-12')
})

test('retail grants one pool, daily draw is idempotent and winnings credit the existing balance', async t => {
  const mysqlOptions = process.env.AXSH_AUDIT_MYSQL ? JSON.parse(process.env.AXSH_AUDIT_MYSQL) : undefined
  if (mysqlOptions && !/^axsh_audit_[a-z0-9_]+$/.test(mysqlOptions.database)) throw new Error('Use an isolated audit database')
  const db = await openDatabase({ mysqlOptions })
  t.after(() => db.close())
  let now = new Date('2026-12-11T15:59:59Z')
  const shop = createShop(db, { clock: () => now })
  const request = () => ({ requestId: randomUUID() })
  const shopper = await shop.register({ phone: '13800000421', name: '抽奖验收', password: 'User66' }, true)
  await db.write(tx => tx.run(`INSERT INTO orders (user_id, kind, title, cost, method, activation, status)
    VALUES (?, 'retail', '历史零售单', 10000, 'pickup', 'none', 'collected')`, [shopper.id]))
  await shop.credit(shopper.id, { amount: '4480', ...request() })
  await shop.order(shopper.id, { sku: 'flagship', method: 'mail', recipient: '审核用户',
    phone: shopper.phone, address: '审核地址', ...request() })
  assert.equal((await shop.drawState(shopper.id)).remaining, 0)
  await assert.rejects(shop.draw(shopper.id, request()), /没有可用/)

  const purchase = { sku: 'retail', method: 'pickup', ...request() }
  const [order, retry] = await Promise.all([shop.order(shopper.id, purchase), shop.order(shopper.id, purchase)])
  assert.equal(order.id, retry.id)
  const before = await shop.drawState(shopper.id)
  assert.equal(before.remaining, 30)
  assert.equal(before.refreshAfterMs, 1100)
  assert.equal(Object.hasOwn(before.active, 'results'), false)
  const config = [2700, 2000, 1700, 1400, 1000, 800, 400]
  await shop.setDrawWeights({ weights: config })
  await shop.order(shopper.id, { sku: 'retail', method: 'mail', recipient: '审核用户',
    phone: shopper.phone, address: '审核地址', ...request() })
  assert.equal((await shop.drawState(shopper.id)).remaining, 60)
  assert.deepEqual(await shop.getDrawWeights(), config)
  const batches = await db.read(tx => tx.all('SELECT config FROM draw_batches ORDER BY id'))
  assert.deepEqual(batches.map(row => JSON.parse(row.config)), [defaultWeights, config])

  const drawRequest = request()
  const [first, repeated] = await Promise.all([shop.draw(shopper.id, drawRequest), shop.draw(shopper.id, drawRequest)])
  assert.deepEqual(first, repeated)
  assert.equal(first.orderId, order.id)
  await assert.rejects(shop.draw(shopper.id, request()), /今天已抽/)
  assert.equal((await shop.drawState(shopper.id)).remaining, 59)
  now = new Date('2026-12-11T16:00:00Z')
  const competing = await Promise.allSettled([shop.draw(shopper.id, request()), shop.draw(shopper.id, request())])
  assert.equal(competing.filter(entry => entry.status === 'fulfilled').length, 1)
  assert.match(competing.find(entry => entry.status === 'rejected').reason.message, /今天已抽/)
  now = new Date(now.getTime() + 86400000)
  for (let day = 2; day < 30; day += 1) {
    const result = await shop.draw(shopper.id, request())
    assert.equal(result.orderId, order.id)
    now = new Date(now.getTime() + 86400000)
  }
  const end = await shop.drawState(shopper.id)
  assert.equal(end.remaining, 30)
  assert.equal(end.active.used, 0)
  assert.equal(end.records.length, 30)
  assert.ok(end.awarded >= 6000 && end.awarded <= 10000)
  assert.equal((await shop.profile(shopper.id)).balance, end.awarded)
  assert.equal((await shop.ledger(shopper.id, 'balance')).reduce((sum, entry) => sum + entry.delta, 0), end.awarded)
})
