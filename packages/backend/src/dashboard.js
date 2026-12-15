const dayMs = 86400000
const offset = 8 * 3600000
const dayLabel = ms => new Date(ms).toISOString().slice(0, 10)
const sqlTime = ms => new Date(ms).toISOString().slice(0, 19).replace('T', ' ')
const n = value => Number(value ?? 0)

export async function dashboard(db, now = Date.now()) {
  const end = Math.floor((now + offset) / dayMs) * dayMs
  const start = end - 29 * dayMs
  const range = [sqlTime(start - offset), sqlTime(end + dayMs - offset)]
  const trend = Array.from({ length: 30 }, (_, index) => ({
    day: dayLabel(start + index * dayMs), users: 0, orders: 0, sales: 0
  }))
  const days = new Map(trend.map(item => [item.day, item]))

  return db.read(async tx => {
    const [users, orders, withdrawals, rewards, draws, dailyOrders, dailyUsers] = await Promise.all([
      tx.all('SELECT role, COUNT(*) AS count, SUM(product) AS product, SUM(exchange_credit) AS exchange_total, SUM(balance) AS balance FROM users GROUP BY role'),
      tx.all('SELECT kind, method, COUNT(*) AS count, SUM(cost) AS total FROM orders GROUP BY kind, method'),
      tx.all('SELECT status, COUNT(*) AS count, SUM(net) AS net FROM withdrawals GROUP BY status'),
      tx.all("SELECT entry, COALESCE(SUM(delta), 0) AS total FROM ledger WHERE account = 'balance' AND entry IN ('commission', 'daily_draw') GROUP BY entry"),
      tx.one('SELECT COUNT(*) AS count FROM draw_records'),
      tx.all('SELECT SUBSTR(created_at,1,13) AS hour_key, COUNT(*) AS count, SUM(cost) AS total FROM orders WHERE created_at >= ? AND created_at < ? GROUP BY SUBSTR(created_at,1,13)', range),
      tx.all('SELECT SUBSTR(created_at,1,13) AS hour_key, COUNT(*) AS count FROM users WHERE created_at >= ? AND created_at < ? GROUP BY SUBSTR(created_at,1,13)', range)
    ])
    const byDay = row => days.get(dayLabel(Date.parse(row.hour_key.replace(' ', 'T') + ':00:00Z') + offset))
    for (const row of dailyOrders) {
      const day = byDay(row)
      day.orders += n(row.count)
      day.sales += n(row.total)
    }
    for (const row of dailyUsers) byDay(row).users += n(row.count)

    const sum = (rows, key) => rows.reduce((total, row) => total + n(row[key]), 0)
    const methods = { mail: 0, pickup: 0 }
    const kinds = Object.fromEntries(['retail', 'flagship', 'community', 'upgrade'].map(kind => [kind, { count: 0, total: 0 }]))
    for (const row of orders) {
      methods[row.method] += n(row.count)
      kinds[row.kind].count += n(row.count)
      kinds[row.kind].total += n(row.total)
    }
    const paid = withdrawals.find(row => row.status === 'paid')
    const pending = withdrawals.find(row => row.status === 'pending')
    return {
      users: { count: sum(users, 'count'), roles: Object.fromEntries(users.map(row => [row.role, n(row.count)])) },
      orders: { count: sum(orders, 'count'), total: sum(orders, 'total'), methods, kinds },
      wallet: { product: sum(users, 'product'), exchange: sum(users, 'exchange_total'), balance: sum(users, 'balance'),
        commission: n(rewards.find(row => row.entry === 'commission')?.total), prizes: n(rewards.find(row => row.entry === 'daily_draw')?.total) },
      withdrawals: { pendingCount: n(pending?.count), pendingNet: n(pending?.net), paidCount: n(paid?.count), paidNet: n(paid?.net) },
      draws: n(draws.count), trend
    }
  })
}
