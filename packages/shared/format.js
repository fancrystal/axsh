export const roleText = { guest: '游客', member: '会员', flagship: '旗舰店', community: '社区店' }
export const orderText = { pickup_pending: '待自提', collected: '已提货', mail_pending: '待发货', shipped: '已发货' }
export const withdrawalText = { pending: '待确认', paid: '已确认', rejected: '已驳回' }
export const accountText = { product: '产品券', exchange: '兑换券', balance: '余额' }
export const number = cents => new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 }).format(Number(cents || 0) / 100)
const clock = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
export const date = value => value ? clock.format(new Date(String(value).replace(' ', 'T') + 'Z')) : ''
export const requestId = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)),
  byte => byte.toString(16).padStart(2, '0')).join('')

export async function api(path, token, data) {
  const response = await fetch(`/api${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: data === undefined ? undefined : JSON.stringify(data)
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) throw Object.assign(new Error(payload.error || '请求失败，请稍后重试'), { status: response.status })
  return payload.data
}
