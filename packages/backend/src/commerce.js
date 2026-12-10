export const roles = { guest: '游客', member: '会员', flagship: '旗舰店', community: '社区店' }

const products = {
  retail: { kind: 'retail', title: '100 产品券零售包', cost: 10000, role: 'member', pickup: true },
  flagship: { kind: 'flagship', title: '旗舰店', cost: 300000, role: 'flagship', pickup: false },
  community: { kind: 'community', title: '社区店', cost: 2000000, role: 'community', pickup: false }
}
const upgrade = { kind: 'upgrade', title: '旗舰店升级社区店', cost: 1700000, role: 'community', pickup: false }
const rates = {
  retail: { member: 2200, flagship: 3500, community: 4000 },
  flagship: { member: 15000, flagship: 105000, community: 120000 },
  community: { member: 100000, flagship: 700000, community: 800000 },
  upgrade: { member: 85000, flagship: 595000, community: 680000 }
}

export function fail(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export function catalog() {
  return Object.values(products)
}

export function quote(kind, role) {
  if (!Object.hasOwn(products, kind)) throw fail('商品不存在', 404)
  if (kind === 'retail') return products.retail
  if (role === 'community' || (kind === 'flagship' && role === 'flagship')) throw fail('已开通门店，无法重复购买', 409)
  return kind === 'community' && role === 'flagship' ? upgrade : products[kind]
}

export function commission(kind, ancestors) {
  let paid = 0
  const recipients = []
  for (const { id, role } of ancestors) {
    const value = rates[kind][role] ?? 0
    if (value <= paid) continue
    recipients.push({ id, amount: value - paid })
    paid = value
  }
  return recipients
}

export function amount(value) {
  const match = /^(0|[1-9]\d{0,7})(?:\.(\d{1,2}))?$/.exec(String(value ?? ''))
  if (!match) throw fail('请输入有效金额，最多两位小数')
  const cents = Number(match[1]) * 100 + Number((match[2] || '').padEnd(2, '0'))
  if (cents <= 0) throw fail('金额必须大于零')
  return cents
}

export function withdrawal(cents) {
  if (cents < 8000) throw fail('提现最低 80')
  const fee = Math.floor((cents * 6 + 50) / 100)
  return { amount: cents, fee, net: cents - fee }
}
