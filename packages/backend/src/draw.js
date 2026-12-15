import { randomInt } from 'node:crypto'
import { fail } from './commerce.js'

export const prizes = [1, 2, 3, 4, 5, 6, 0]
export const defaultWeights = [2600, 2100, 1700, 1400, 1000, 800, 400]
export const poolSize = 30
const minimum = 60
const maximum = 100
const dayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit'
})

export function drawDay(date) {
  const parts = dayFormat.formatToParts(date)
  return ['year', 'month', 'day'].map(type => parts.find(part => part.type === type).value).join('-')
}

export function validateWeights(weights) {
  if (!Array.isArray(weights) || weights.length !== prizes.length ||
    weights.some(weight => !Number.isInteger(weight) || weight <= 0 || weight >= 10000)) {
    throw fail('请填写七个大于零的权重，最多两位小数')
  }
  if (weights.reduce((total, weight) => total + weight, 0) !== 10000) throw fail('中奖权重合计须为 100%')
  if (weights.some((weight, i) => i > 0 && weight >= weights[i - 1])) throw fail('中奖权重须按奖项顺序递减')
  return [...weights]
}

export function generatePool(weights) {
  const chances = weights.map(weight => weight / 10000)
  // completion[remaining][sum] is the probability of finishing inside the guaranteed range.
  const completion = [Array.from({ length: maximum + 1 }, (_, sum) => Number(sum >= minimum))]
  for (let remaining = 1; remaining <= poolSize; remaining += 1) {
    const prior = completion[remaining - 1]
    completion.push(prior.map((_, sum) => prizes.reduce(
      (mass, prize, i) => mass + (prior[sum + prize] ?? 0) * chances[i], 0)))
  }
  const results = []
  let sum = 0
  const scale = 2 ** 48 - 1
  for (let remaining = poolSize; remaining > 0; remaining -= 1) {
    const eligible = prizes.map((prize, i) => [prize, (completion[remaining - 1][sum + prize] ?? 0) * chances[i]])
      .filter(([, mass]) => mass > 0)
    let threshold = randomInt(scale) / scale * eligible.reduce((total, [, mass]) => total + mass, 0)
    let selected = eligible.at(-1)[0]
    for (const [prize, mass] of eligible) {
      threshold -= mass
      if (threshold < 0) {
        selected = prize
        break
      }
    }
    results.push(selected)
    sum += selected
  }
  return results
}
