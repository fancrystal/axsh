// Keep persisted tier codes stable after renaming the stores.
export const roles = { guest: '游客', member: '会员', flagship: '社区店', community: '旗舰店' }

const products = {
  retail: { kind: 'retail', title: '128 产品券零售包', cost: 12800, role: 'member', pickup: true },
  flagship: { kind: 'flagship', title: roles.flagship, cost: 384000, role: 'flagship', pickup: false },
  community: { kind: 'community', title: roles.community, cost: 1996800, role: 'community', pickup: false }
}
const upgrade = { ...products.community, kind: 'upgrade', title: '社区店升级旗舰店', cost: products.community.cost - products.flagship.cost }
const rates = {
  retail: { member: 2200, flagship: 3500, community: 4500 },
  flagship: { member: 15000, flagship: 87600, community: 106800 },
  community: { member: 100000, flagship: 356000, community: 555300 }
}
rates.upgrade = Object.fromEntries(Object.entries(rates.community).map(([role, value]) => [role, value - rates.flagship[role]]))

export function fail(message, status = 400) {
  return Object.assign(new Error(message), { status })
}

export function validPassword(password) {
  return typeof password === 'string' && password.length >= 6 && Buffer.byteLength(password) <= 72
}

export function orderTitle(kind, fallback) {
  if (kind === 'upgrade') return upgrade.title
  if (kind === 'flagship' || kind === 'community') return products[kind].title
  return fallback
}

export function catalog(retailProducts) {
  return [
    ...retailProducts.map(product => ({ ...products.retail, ...product })),
    products.flagship, products.community
  ]
}

export function quote(kind, role) {
  if (!Object.hasOwn(products, kind)) throw fail('商品不存在', 404)
  if (kind === 'retail') return products.retail
  if (role === 'community' || (kind === 'flagship' && role === 'flagship')) throw fail('已开通门店，无法重复购买', 409)
  return kind === 'community' && role === 'flagship' ? upgrade : products[kind]
}

export function commission(kind, ancestors, method, schedule = rates[kind]) {
  const mailingDeduction = kind === 'retail' && method === 'mail' ? 1000 : 0
  let paid = 0
  const recipients = []
  for (const { id, role } of ancestors) {
    const isStore = role === 'flagship' || role === 'community'
    const value = (schedule[role] ?? 0) - (isStore ? mailingDeduction : 0)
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
