import { createHash } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { amount, commission, fail, quote, withdrawal } from './commerce.js'

const fields = 'id, phone, name, role, parent_id, product, exchange_credit, balance, personal, team, created_at'
const accounts = { product: 'product', exchange: 'exchange_credit', balance: 'balance' }
const storeRoles = new Set(['flagship', 'community'])

function clean(value, label, max = 80, optional = false) {
  const result = typeof value === 'string' ? value.trim() : ''
  if ((!result && !optional) || result.length > max) throw fail(`请填写有效的${label}`)
  return result
}

function phoneNumber(value) {
  const phone = clean(value, '手机号', 11)
  if (!/^1\d{10}$/.test(phone)) throw fail('请输入 11 位手机号')
  return phone
}

function publicUser(row) {
  const { exchange_credit, ...user } = row
  return { ...user, exchange: exchange_credit }
}

async function userById(db, id) {
  const user = await db.one(`SELECT ${fields} FROM users WHERE id = ?`, [id])
  if (!user) throw fail('用户不存在', 404)
  return user
}

async function ancestors(db, user) {
  const results = []
  let id = user.parent_id
  const seen = new Set([user.id])
  while (id !== null) {
    if (seen.has(id)) throw fail('上级关系异常', 409)
    seen.add(id)
    const parent = await userById(db, id)
    results.push(parent)
    id = parent.parent_id
  }
  return results
}

async function change(db, userId, account, delta, entry, referenceId, note) {
  const column = accounts[account]
  const result = await db.run(`UPDATE users SET ${column} = ${column} + ? WHERE id = ? AND ${column} >= ?`,
    [delta, userId, Math.max(0, -delta)])
  if (!result.affectedRows) throw fail({ product: '产品券不足', exchange: '兑换券不足', balance: '可提现余额不足' }[account], 409)
  await db.run('INSERT INTO ledger (user_id, account, delta, entry, reference_id, note) VALUES (?, ?, ?, ?, ?, ?)',
    [userId, account, delta, entry, referenceId, note])
}

function publicOrder(row) {
  return { ...row, store_name: row.store_name ?? '公司供货' }
}

const orderSelect = 'SELECT o.*, s.name AS store_name, s.phone AS store_phone, u.name AS buyer_name, u.phone AS buyer_phone FROM orders o JOIN users u ON u.id = o.user_id LEFT JOIN users s ON s.id = o.store_id'

function subtreeSql(select) {
  return `WITH RECURSIVE network AS (
    SELECT id, parent_id FROM users WHERE parent_id = ?
    UNION ALL SELECT u.id, u.parent_id FROM users u JOIN network n ON u.parent_id = n.id
  ) ${select}`
}

export function createShop(db) {
  async function once(actor, requestId, data, operation) {
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(requestId)) throw fail('缺少有效请求号')
    const fingerprint = createHash('sha256').update(JSON.stringify(data)).digest('hex')
    return db.write(async tx => {
      const old = await tx.one('SELECT fingerprint, response FROM requests WHERE actor = ? AND request_id = ?', [actor, requestId])
      if (old) {
        if (old.fingerprint !== fingerprint) throw fail('请求号已用于其他操作', 409)
        return JSON.parse(old.response)
      }
      const result = await operation(tx)
      await tx.run('INSERT INTO requests (actor, request_id, fingerprint, response) VALUES (?, ?, ?, ?)',
        [actor, requestId, fingerprint, JSON.stringify(result)])
      return result
    })
  }

  async function register(input, admin = false) {
    const phone = phoneNumber(input.phone)
    const name = clean(input.name, '昵称', 40)
    if (typeof input.password !== 'string' || input.password.length < 8 || Buffer.byteLength(input.password) > 72) {
      throw fail('密码至少 8 个字符，最多 72 字节')
    }
    const parentPhone = admin && !input.parentPhone ? null : phoneNumber(input.parentPhone)
    const password = await bcrypt.hash(input.password, 11)
    return db.write(async tx => {
      if (await tx.one('SELECT id FROM users WHERE phone = ?', [phone])) throw fail('手机号已注册', 409)
      let parentId = null
      if (parentPhone) {
        const parent = await tx.one('SELECT id, role FROM users WHERE phone = ?', [parentPhone])
        if (!parent) throw fail('上级手机号不存在')
        if (parent.role === 'guest') throw fail('该用户未开通会员，不能推广')
        parentId = parent.id
      }
      const result = await tx.run('INSERT INTO users (phone, name, password, role, parent_id) VALUES (?, ?, ?, ?, ?)',
        [phone, name, password, 'guest', parentId])
      return publicUser(await userById(tx, result.insertId))
    })
  }

  async function authenticate(phone, password) {
    const account = await db.read(tx => tx.one('SELECT id, password FROM users WHERE phone = ?', [phoneNumber(phone)]))
    if (!account || typeof password !== 'string' || !(await bcrypt.compare(password, account.password))) {
      throw fail('手机号或密码有误', 401)
    }
    return account.id
  }

  async function order(id, input) {
    const sku = clean(input.sku, '商品', 16)
    const method = input.method
    if (!['mail', 'pickup'].includes(method)) throw fail('请选择提货方式')
    return once(`user:${id}`, input.requestId, ['order', sku, method, input.recipient, input.phone, input.address], async tx => {
      const user = await userById(tx, id)
      const item = quote(sku, user.role)
      if (method === 'pickup' && !item.pickup) throw fail('开店和升级订单仅支持邮寄')
      const recipient = method === 'mail' ? clean(input.recipient, '收货人') : null
      const contact = method === 'mail' ? phoneNumber(input.phone) : null
      const address = method === 'mail' ? clean(input.address, '详细地址', 255) : null
      const opening = sku !== 'retail'
      if (opening && await tx.one('SELECT id FROM orders WHERE user_id = ? AND activation = ?', [id, 'pending'])) {
        throw fail('已有待开通门店订单', 409)
      }
      const chain = await ancestors(tx, user)
      const store = method === 'pickup' ? chain.find(parent => storeRoles.has(parent.role)) : undefined
      const result = await tx.run(`INSERT INTO orders
        (user_id, kind, title, cost, method, recipient, phone, address, store_id, target_role, activation, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, item.kind, item.title, item.cost, method, recipient, contact, address, store?.id ?? null,
        opening ? item.role : null, opening ? 'pending' : 'none', method === 'pickup' ? 'pickup_pending' : 'mail_pending'])
      const orderId = result.insertId
      await change(tx, id, 'product', -item.cost, 'purchase', orderId, item.title)
      await tx.run('UPDATE users SET personal = personal + ? WHERE id = ?', [item.cost, id])
      if (!opening && user.role === 'guest') await tx.run('UPDATE users SET role = ? WHERE id = ?', ['member', id])
      for (const parent of chain) await tx.run('UPDATE users SET team = team + ? WHERE id = ?', [item.cost, parent.id])
      for (const reward of commission(item.kind, chain)) {
        await change(tx, reward.id, 'balance', reward.amount, 'commission', orderId, item.title)
      }
      if (method === 'pickup' && store) {
        await change(tx, store.id, 'exchange', 10000, 'retail_pickup', orderId, '零售包自提')
      }
      return publicOrder(await tx.one(`${orderSelect} WHERE o.id = ?`, [orderId]))
    })
  }

  async function team(id, parentId) {
    return db.read(async tx => {
      const root = await userById(tx, id)
      if (parentId !== id) {
        const present = await tx.one(subtreeSql('SELECT id FROM network WHERE id = ?'), [id, parentId])
        if (!present) throw fail('成员不在你的团队中', 404)
      }
      const parent = parentId === id ? root : await userById(tx, parentId)
      const totals = await tx.one(subtreeSql('SELECT COUNT(*) AS total FROM network'), [id])
      const direct = await tx.one('SELECT COUNT(*) AS total FROM users WHERE parent_id = ?', [id])
      const members = await tx.all('SELECT id, name, role, personal, team, created_at FROM users WHERE parent_id = ? ORDER BY id', [parentId])
      return { teamCount: totals.total, directCount: direct.total, parent: { id: parent.id, name: parent.name, parentId: parent.parent_id },
        personal: root.personal, team: root.team, members }
    })
  }

  async function transfer(id, input) {
    const receiver = phoneNumber(input.phone)
    const value = amount(input.amount)
    const current = await db.read(tx => tx.one('SELECT password FROM users WHERE id = ?', [id]))
    if (!current) throw fail('用户不存在', 404)
    if (typeof input.password !== 'string' || !(await bcrypt.compare(input.password, current.password))) {
      throw fail('登录密码有误', 403)
    }
    return once(`user:${id}`, input.requestId, ['transfer', receiver, value], async tx => {
      const target = await tx.one('SELECT id, name FROM users WHERE phone = ?', [receiver])
      if (!target || target.id === id) throw fail('请选择其他已注册用户')
      const sender = await userById(tx, id)
      await change(tx, id, 'product', -value, 'transfer_out', target.id, `转给 ${target.name}`)
      await change(tx, target.id, 'product', value, 'transfer_in', id, `收到 ${sender.name} 的产品券`)
      return { amount: value }
    })
  }

  function manual(id, input, isRedemption) {
    const value = amount(input.amount)
    const note = clean(input.note, '备注', 200, true)
    const entry = isRedemption ? 'redeem' : 'credit'
    return once('admin', input.requestId, [entry, id, value, note], async tx => {
      await userById(tx, id)
      await change(tx, id, isRedemption ? 'exchange' : 'product', isRedemption ? -value : value,
        entry, null, note || (isRedemption ? '管理员扣券提货' : '管理员发放产品券'))
      return { amount: value }
    })
  }

  function payout(id, input, admin) {
    const value = amount(input.amount)
    const detail = admin ? { amount: value, fee: 0, net: value } : withdrawal(value)
    return once(admin ? 'admin' : `user:${id}`, input.requestId, ['withdrawal', id, value], async tx => {
      await userById(tx, id)
      const result = await tx.run(`INSERT INTO withdrawals (user_id, amount, fee, net, source, status, processed_at)
        VALUES (?, ?, ?, ?, ?, ?, ${admin ? 'CURRENT_TIMESTAMP' : 'NULL'})`,
      [id, detail.amount, detail.fee, detail.net, admin ? 'admin' : 'user', admin ? 'paid' : 'pending'])
      await change(tx, id, 'balance', -value, 'withdrawal', result.insertId, admin ? '管理员代提现' : '申请提现')
      return { id: result.insertId, ...detail }
    })
  }

  return {
    register, authenticate, order, team, transfer,
    profile: id => db.read(async tx => publicUser(await userById(tx, id))),
    credit: (id, input) => manual(id, input, false),
    redeem: (id, input) => manual(id, input, true),
    applyWithdrawal: (id, input) => payout(id, input, false),
    directWithdrawal: (id, input) => payout(id, input, true),
    ledger(id, account) {
      if (!Object.hasOwn(accounts, account)) throw fail('账户类型无效')
      return db.read(tx => tx.all('SELECT * FROM ledger WHERE user_id = ? AND account = ? ORDER BY id DESC LIMIT 200', [id, account]))
    },
    redemptions: (id, before) => db.read(tx => tx.all(
      'SELECT id, delta, note, created_at FROM ledger WHERE user_id = ? AND account = ? AND entry = ? AND id < ? ORDER BY id DESC LIMIT 50',
      [id, 'exchange', 'redeem', before])),
    orders: (id, before) => db.read(async tx => (await tx.all(
      `${orderSelect} WHERE o.user_id = ? AND o.id < ? ORDER BY o.id DESC LIMIT 50`, [id, before])).map(publicOrder)),
    adminOrders: (before, status) => db.read(async tx => {
      const constraint = status === 'pending' ? 'o.activation = ?' : 'o.status = ?'
      return (await tx.all(`${orderSelect} WHERE o.id < ? ${status ? `AND ${constraint}` : ''} ORDER BY o.id DESC LIMIT 50`,
        status ? [before, status] : [before])).map(publicOrder)
    }),
    orderTotal: () => db.read(async tx => {
      const entry = await tx.one('SELECT COUNT(*) AS count, COALESCE(SUM(cost), 0) AS total FROM orders')
      return { count: Number(entry.count), total: Number(entry.total) }
    }),
    withdrawals: id => db.read(tx => tx.all('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 200', [id])),
    adminWithdrawals: (before, status) => db.read(tx => tx.all(
      `SELECT w.*, u.name, u.phone FROM withdrawals w JOIN users u ON u.id = w.user_id
       WHERE w.id < ? ${status ? 'AND w.status = ?' : ''} ORDER BY w.id DESC LIMIT 50`, status ? [before, status] : [before])),
    users: (term = '') => db.read(async tx => (await tx.all(
      `SELECT ${fields} FROM users WHERE phone LIKE ? OR name LIKE ? ORDER BY id DESC LIMIT 200`,
      [`%${term.slice(0, 40)}%`, `%${term.slice(0, 40)}%`])).map(publicUser)),
    activate: id => db.write(async tx => {
      const item = await tx.one('SELECT id, user_id, activation, target_role FROM orders WHERE id = ?', [id])
      if (!item || item.activation !== 'pending') throw fail('订单没有待开通门店', 409)
      await tx.run('UPDATE users SET role = ? WHERE id = ?', [item.target_role, item.user_id])
      await tx.run('UPDATE orders SET activation = ? WHERE id = ?', ['active', id])
      return { id }
    }),
    fulfill: (id, input) => db.write(async tx => {
      const item = await tx.one('SELECT method, status FROM orders WHERE id = ?', [id])
      if (!item) throw fail('订单不存在', 404)
      const mail = item.method === 'mail'
      if (item.status !== (mail ? 'mail_pending' : 'pickup_pending')) throw fail('订单已处理', 409)
      const logistics = mail ? clean(input.logistics, '物流信息', 255) : null
      await tx.run('UPDATE orders SET status = ?, logistics = ? WHERE id = ?', [mail ? 'shipped' : 'collected', logistics, id])
      return { id }
    }),
    reviewWithdrawal: (id, input) => db.write(async tx => {
      const decision = input.decision
      if (!['paid', 'reject'].includes(decision)) throw fail('处理方式无效')
      const item = await tx.one('SELECT * FROM withdrawals WHERE id = ?', [id])
      if (!item || item.status !== 'pending') throw fail('提现已处理或不存在', 409)
      const reason = decision === 'reject' ? clean(input.reason, '驳回原因', 255) : null
      await tx.run('UPDATE withdrawals SET status = ?, reason = ?, processed_at = CURRENT_TIMESTAMP WHERE id = ?',
        [decision === 'reject' ? 'rejected' : 'paid', reason, id])
      if (reason) await change(tx, item.user_id, 'balance', item.amount, 'withdrawal_return', id, '提现驳回退回')
      return { id }
    })
  }
}
