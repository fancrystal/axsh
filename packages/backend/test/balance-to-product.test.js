import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { openDatabase } from '../src/db.js'
import { createShop } from '../src/shop.js'

test('conversion rolls back both accounts and cannot spend a withdrawal twice', async t => {
  const db = await openDatabase()
  t.after(() => db.close())
  const shop = createShop(db)
  const { id } = await shop.register({ phone: '13900000178', name: '转换测试', password: 'User66' }, true)
  await db.write(async tx => {
    await tx.run('UPDATE users SET balance = 8001 WHERE id = ?', [id])
    await tx.run(`CREATE TRIGGER fail_product BEFORE INSERT ON ledger WHEN NEW.account = 'product'
      BEGIN SELECT RAISE(ABORT, 'product ledger failure'); END`)
  })
  const input = { amount: '0.01', requestId: randomUUID() }
  const before = await shop.profile(id)
  await assert.rejects(shop.balanceToProduct(id, input), /product ledger failure/)
  assert.deepEqual(await shop.profile(id), before)
  assert.deepEqual(await shop.ledger(id, 'balance'), [])
  await db.write(tx => tx.run('DROP TRIGGER fail_product'))
  assert.deepEqual(await shop.balanceToProduct(id, input), { amount: 1, balance: 8000, product: 1 })

  const outcomes = await Promise.allSettled([
    shop.applyWithdrawal(id, { amount: 80, requestId: randomUUID() }),
    shop.balanceToProduct(id, { amount: 80, requestId: randomUUID() })
  ])
  assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1)
  assert.equal(outcomes.find(r => r.status === 'rejected').reason.status, 409)
  const after = await shop.profile(id)
  assert.equal(after.balance, 0)
  assert.equal(after.product + (await shop.withdrawals(id)).length * 8000, 8001)
  assert.equal((await shop.ledger(id, 'balance')).length, 2)
})
