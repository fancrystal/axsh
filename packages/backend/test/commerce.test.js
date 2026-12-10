import assert from 'node:assert/strict'
import test from 'node:test'
import { amount, commission, quote, withdrawal } from '../src/commerce.js'

test('same and lower ranks are skipped, missing rank is covered by the next higher rank', () => {
  const chain = ['member', 'member', 'community', 'flagship'].map((role, id) => ({ id, role }))
  assert.deepEqual(commission('retail', chain), [{ id: 0, amount: 2200 }, { id: 2, amount: 1800 }])
})

test('upgrade charges 17,000 and applies differential upgrade commissions', () => {
  assert.deepEqual(quote('community', 'flagship'), {
    kind: 'upgrade', title: '旗舰店升级社区店', cost: 1700000, role: 'community', pickup: false
  })
  const chain = ['member', 'flagship', 'community'].map((role, id) => ({ id, role }))
  assert.deepEqual(commission('upgrade', chain).map(entry => entry.amount), [85000, 510000, 85000])
  assert.throws(() => quote('flagship', 'community'), /已开通/)
})

test('withdrawal applies 6% at cent precision and supports non-multiples', () => {
  assert.deepEqual(withdrawal(amount('85.50')), { amount: 8550, fee: 513, net: 8037 })
  assert.deepEqual(withdrawal(8001), { amount: 8001, fee: 480, net: 7521 })
  assert.throws(() => withdrawal(7999), /最低 80/)
  assert.throws(() => amount('80.001'), /金额/)
})
