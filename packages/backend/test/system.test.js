import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from '../src/db.js'
import { createShop } from '../src/shop.js'

const password = 'test-password'
const mailing = { method: 'mail', address: '广东省测试地址', phone: '13800000000', recipient: '测试用户' }
const request = () => ({ requestId: randomUUID() })

test('orders, differential commissions, redemption, upgrade and withdrawal use the correct accounts', async t => {
  const db = await openDatabase()
  t.after(() => db.close())
  const shop = createShop(db)
  const create = (phone, parentPhone, root = false) => shop.register({ phone, parentPhone, name: phone, password }, root)
  const add = (id, value) => shop.credit(id, { amount: value, ...request() })
  const buy = (id, sku, fields = mailing) => shop.order(id, { sku, ...fields, ...request() })

  const c = await create('13800000001', '', true)
  await assert.rejects(create('13800000002', c.phone), /未开通/)
  await add(c.id, '20000')
  await assert.rejects(buy(c.id, 'community', { method: 'pickup' }), /仅支持邮寄/)
  const cOrder = await buy(c.id, 'community')
  assert.equal(cOrder.store_id, null)
  await shop.activate(cOrder.id)
  assert.equal((await shop.profile(c.id)).role, 'community')

  const b = await create('13800000002', c.phone)
  await add(b.id, '20000')
  await shop.activate((await buy(b.id, 'flagship')).id)
  const a = await create('13800000003', b.phone)
  await add(a.id, '100')
  await buy(a.id, 'retail')
  const d = await create('13800000004', a.phone)
  await add(d.id, '400')
  await shop.transfer(d.id, { phone: a.phone, amount: '100', password, ...request() })
  const before = await Promise.all([a, b, c].map(user => shop.profile(user.id)))
  const retail = { sku: 'retail', method: 'pickup', ...request() }
  const [first, second] = await Promise.all([shop.order(d.id, retail), shop.order(d.id, retail)])
  assert.equal(first.id, second.id)
  assert.equal(first.store_id, b.id)
  const after = await Promise.all([a, b, c].map(user => shop.profile(user.id)))
  assert.deepEqual(after.map((user, i) => user.balance - before[i].balance), [2200, 1300, 500])
  assert.equal(after[1].exchange, 10000)
  assert.equal(after[2].exchange, 0)
  assert.deepEqual(after.map((user, i) => user.team - before[i].team), [10000, 10000, 10000])
  assert.equal((await shop.profile(d.id)).personal, 10000)
  await assert.rejects(shop.order(d.id, { ...retail, method: 'mail', ...mailing }), /请求号/)
  await shop.redeem(b.id, { amount: '100', ...request() })
  assert.equal((await shop.ledger(b.id, 'exchange'))[0].entry, 'redeem')
  assert.equal((await shop.redemptions(b.id, Number.MAX_SAFE_INTEGER)).length, 1)

  const upgrade = await buy(b.id, 'community')
  assert.equal(upgrade.cost, 1700000)
  assert.equal(upgrade.store_id, null)
  await assert.rejects(buy(b.id, 'community'), /待开通/)
  await shop.activate(upgrade.id)
  assert.equal((await shop.profile(b.id)).role, 'community')
  assert.equal((await shop.profile(b.id)).personal, 2000000)
  assert.equal((await shop.team(c.id, c.id)).teamCount, 3)
  assert.deepEqual(await shop.orderTotal(), { count: 5, total: 4020000 })
  assert.equal((await shop.adminOrders(Number.MAX_SAFE_INTEGER, 'pickup_pending'))[0].id, first.id)

  const payout = await shop.applyWithdrawal(c.id, { amount: '85.50', ...request() })
  assert.equal(payout.fee, 513)
  assert.equal(payout.net, 8037)
  const balance = (await shop.profile(c.id)).balance
  await shop.reviewWithdrawal(payout.id, { decision: 'reject', reason: '测试驳回' })
  assert.equal((await shop.profile(c.id)).balance, balance + 8550)
  await assert.rejects(shop.reviewWithdrawal(payout.id, { decision: 'paid' }), /已处理/)
  const direct = await shop.directWithdrawal(c.id, { amount: '1.25', ...request() })
  assert.equal(direct.fee, 0)
  assert.equal((await shop.adminWithdrawals(Number.MAX_SAFE_INTEGER, 'paid'))[0].id, direct.id)
})

test('no upper store yields no coupon and mailing never increments coupons', async t => {
  const db = await openDatabase()
  t.after(() => db.close())
  const shop = createShop(db)
  const user = await shop.register({ phone: '13800000011', name: '初始会员', password }, true)
  await shop.credit(user.id, { amount: '200', ...request() })
  const order = await shop.order(user.id, { sku: 'retail', method: 'pickup', ...request() })
  assert.equal(order.store_id, null)
  await shop.order(user.id, { sku: 'retail', ...mailing, ...request() })
  const result = await shop.profile(user.id)
  assert.equal(result.exchange, 0)
  assert.equal(result.balance, 0)
  assert.equal(result.personal, 20000)
})
