import assert from 'node:assert/strict'
import test from 'node:test'
import { amount, commission, quote, withdrawal } from '../src/commerce.js'

test('same and lower ranks are skipped, missing rank is covered by the next higher rank', () => {
  const chain = ['member', 'member', 'community', 'flagship'].map((role, id) => ({ id, role }))
  assert.deepEqual(commission('retail', chain), [{ id: 0, amount: 2200 }, { id: 2, amount: 2300 }])
})

test('upgrade charges 16,128 and applies differential upgrade commissions', () => {
  assert.deepEqual(quote('community', 'flagship'), {
    kind: 'upgrade', title: '社区店升级旗舰店', cost: 1612800, role: 'community', pickup: false
  })
  const chain = ['member', 'flagship', 'community'].map((role, id) => ({ id, role }))
  assert.deepEqual(commission('flagship', chain, 'mail').map(entry => entry.amount), [15000, 72600, 19200])
  assert.deepEqual(commission('community', chain, 'mail').map(entry => entry.amount), [100000, 256000, 199300])
  assert.deepEqual(commission('upgrade', chain, 'mail').map(entry => entry.amount), [85000, 183400, 180100])
  assert.throws(() => quote('flagship', 'community'), /已开通/)
})

test('withdrawal applies 6% at cent precision and supports non-multiples', () => {
  assert.deepEqual(withdrawal(amount('85.50')), { amount: 8550, fee: 513, net: 8037 })
  assert.deepEqual(withdrawal(8001), { amount: 8001, fee: 480, net: 7521 })
  assert.throws(() => withdrawal(7999), /最低 80/)
  assert.throws(() => amount('80.001'), /金额/)
})
test('retail mailing keeps member commission and reduces cumulative store rates by 10', () => {
  const ancestors = ['member', 'flagship', 'community'].map((role, id) => ({ id, role }))
  assert.deepEqual(commission('retail', ancestors, 'mail').map(entry => entry.amount), [2200, 300, 1000])
  assert.deepEqual(commission('retail', ancestors, 'pickup').map(entry => entry.amount), [2200, 1300, 1000])
  assert.deepEqual(commission('retail', ancestors.slice(1), 'mail').map(entry => entry.amount), [2500, 1000])
  assert.deepEqual(commission('retail', ancestors.slice(2), 'mail').map(entry => entry.amount), [3500])
  assert.deepEqual(commission('retail', [], 'mail'), [])
})
