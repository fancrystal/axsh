import { createHash } from 'node:crypto'
import bcrypt from 'bcryptjs'
import { amount, catalog, commission, fail, orderTitle, quote, validPassword, withdrawal } from './commerce.js'
import { listRetail, getRetail, createRetail, updateRetail, snapshotRetail } from './retail.js'
import { drawDay, defaultWeights, generatePool, poolSize, validateWeights } from './draw.js'

const fields = 'id, phone, name, role, parent_id, product, exchange_credit, balance, personal, team, created_at'
const accounts = { product: 'product', exchange: 'exchange_credit', balance: 'balance' }
const storeRoles = new Set(['flagship', 'community'])
const sessionVersion = `COALESCE((SELECT MAX(e.id) FROM user_profile_edits e
  WHERE e.user_id = u.id AND e.reset_session = 1), 0) AS session_version`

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

function passwordHash(password) {
  if (!validPassword(password)) {
    throw fail('密码至少 6 个字符，最多 72 字节')
  }
  return bcrypt.hash(password, 11)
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
  return { ...row, title: orderTitle(row.kind, row.title), status: 'completed', store_name: row.store_name ?? '公司供货' }
}

const orderSelect = `SELECT o.*, s.name AS store_name, s.phone AS store_phone, u.name AS buyer_name,
  u.phone AS buyer_phone, p.product_id, p.version AS product_version, p.description AS product_description
  FROM orders o JOIN users u ON u.id = o.user_id LEFT JOIN users s ON s.id = o.store_id
  LEFT JOIN order_products p ON p.order_id = o.id`

function subtreeSql(select) {
  return `WITH RECURSIVE network AS (
    SELECT id, parent_id FROM users WHERE parent_id = ?
    UNION ALL SELECT u.id, u.parent_id FROM users u JOIN network n ON u.parent_id = n.id
  ) ${select}`
}

async function sessionMatches(tx, id, version) {
  const account = await tx.one(`SELECT ${sessionVersion} FROM users u WHERE u.id = ?`, [id])
  return Boolean(account) && Number(account.session_version) === version
}

export function createShop(db, { clock = () => new Date() } = {}) {
  async function once(actor, requestId, data, operation, authorization) {
    if (typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(requestId)) throw fail('缺少有效请求号')
    const fingerprint = createHash('sha256').update(JSON.stringify(data)).digest('hex')
    return db.write(async tx => {
      if (authorization && !(await sessionMatches(tx, authorization.id, authorization.session))) {
        throw fail('账户资料已变更，请重新登录', 401)
      }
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
    const parentPhone = admin && !input.parentPhone ? null : phoneNumber(input.parentPhone)
    const password = await passwordHash(input.password)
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
    const account = await db.read(tx => tx.one(
      `SELECT u.id, u.password, ${sessionVersion} FROM users u WHERE u.phone = ?`, [phoneNumber(phone)]))
    if (!account || !validPassword(password) || !(await bcrypt.compare(password, account.password))) {
      throw fail('手机号或密码有误', 401)
    }
    return { id: account.id, session: Number(account.session_version) }
  }

  async function validSession(id, version) {
    return db.read(tx => sessionMatches(tx, id, version))
  }

  async function editUser(id, input) {
    const name = input.name === undefined ? undefined : clean(input.name, '用户名', 40)
    const phone = input.phone === undefined ? undefined : phoneNumber(input.phone)
    const password = input.password === undefined || input.password === '' ? undefined : await passwordHash(input.password)
    return db.write(async tx => {
      const user = await userById(tx, id)
      const nameChanged = name !== undefined && name !== user.name
      const phoneChanged = phone !== undefined && phone !== user.phone
      if (phoneChanged && await tx.one('SELECT id FROM users WHERE phone = ?', [phone])) {
        throw fail('手机号已被其他用户使用', 409)
      }
      const changes = [nameChanged && 'name', phoneChanged && 'phone', password && 'password'].filter(Boolean)
      if (!changes.length) return publicUser(user)
      await tx.run('UPDATE users SET name = ?, phone = ?, password = COALESCE(?, password) WHERE id = ?',
        [name ?? user.name, phone ?? user.phone, password ?? null, id])
      await tx.run('INSERT INTO user_profile_edits (user_id, changed_fields, reset_session) VALUES (?, ?, ?)',
        [id, changes.join(','), phoneChanged || password ? 1 : 0])
      return publicUser(await userById(tx, id))
    })
  }

  async function order(id, input, authorization) {
    const sku = clean(input.sku, '商品', 16)
    const method = input.method
    if (!['mail', 'pickup'].includes(method)) throw fail('请选择提货方式')
    const fingerprint = ['order', sku, method, input.recipient, input.phone, input.address]
    const selected = input.productId !== undefined || input.productVersion !== undefined
    if (selected) fingerprint.push(input.productId, input.productVersion)
    const order = await once(`user:${id}`, input.requestId, fingerprint, async tx => {
      const user = await userById(tx, id)
      let item = quote(sku, user.role)
      if (sku === 'retail') {
        // Clients predating the catalog only know the original retail package.
        const productId = selected ? input.productId : 1
        const product = await getRetail(tx, productId)
        if ((selected ? input.productVersion : 1) !== product.version) {
          throw fail('商品已更新，请刷新后重新下单', 409)
        }
        item = { ...item, ...product }
      } else if (selected) {
        throw fail('门店商品无需指定零售商品')
      }
      // HTTP requests carry a session. Check the quote only for new orders so historical retries still work.
      if ((authorization || input.expectedCost !== undefined) && input.expectedCost !== item.cost) {
        throw fail('价格已更新，请刷新后重新下单', 409)
      }
      if (method === 'pickup' && !item.pickup) throw fail('开店和升级订单仅支持邮寄')
      const recipient = method === 'mail' ? clean(input.recipient, '收货人') : null
      const contact = method === 'mail' ? phoneNumber(input.phone) : null
      const address = method === 'mail' ? clean(input.address, '详细地址', 255) : null
      const opening = sku !== 'retail'
      if (opening && await tx.one('SELECT id FROM orders WHERE user_id = ? AND activation = ?', [id, 'pending'])) {
        throw fail('有历史门店订单待处理，请联系商城客服', 409)
      }
      const chain = await ancestors(tx, user)
      const store = method === 'pickup' ? chain.find(parent => storeRoles.has(parent.role)) : undefined
      const result = await tx.run(`INSERT INTO orders
        (user_id, kind, title, cost, method, recipient, phone, address, store_id, target_role, activation, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, item.kind, item.title, item.cost, method, recipient, contact, address, store?.id ?? null,
        opening ? item.role : null, opening ? 'active' : 'none', 'completed'])
      const orderId = result.insertId
      if (sku === 'retail') await snapshotRetail(tx, orderId, item)
      await change(tx, id, 'product', -item.cost, 'purchase', orderId, item.title)
      await tx.run('UPDATE users SET personal = personal + ? WHERE id = ?', [item.cost, id])
      if (opening || user.role === 'guest') await tx.run('UPDATE users SET role = ? WHERE id = ?', [item.role, id])
      for (const parent of chain) await tx.run('UPDATE users SET team = team + ? WHERE id = ?', [item.cost, parent.id])
      for (const reward of commission(item.kind, chain, method, item.rates)) {
        await change(tx, reward.id, 'balance', reward.amount, 'commission', orderId, item.title)
      }
      if (method === 'pickup' && store) {
        await change(tx, store.id, 'exchange', item.cost, 'retail_pickup', orderId, '零售包自提')
      }
      if (sku === 'retail') {
        const weights = await readDrawWeights(tx)
        await tx.run('INSERT INTO draw_batches (user_id, order_id, config, results) VALUES (?, ?, ?, ?)',
          [id, orderId, JSON.stringify(weights), JSON.stringify(generatePool(weights))])
      }
      return tx.one(`${orderSelect} WHERE o.id = ?`, [orderId])
    }, authorization)
    return publicOrder(order)
  }

  async function readDrawWeights(tx) {
    const settings = await tx.one('SELECT config FROM draw_settings WHERE id = 1')
    return settings ? JSON.parse(settings.config) : defaultWeights
  }

  async function setDrawWeights(input) {
    const weights = validateWeights(input.weights)
    return db.write(async tx => {
      const config = JSON.stringify(weights)
      if (await tx.one('SELECT id FROM draw_settings WHERE id = 1')) {
        await tx.run('UPDATE draw_settings SET config = ? WHERE id = 1', [config])
      } else {
        await tx.run('INSERT INTO draw_settings (id, config) VALUES (1, ?)', [config])
      }
      return weights
    })
  }

  async function drawState(id) {
    const now = clock()
    const today = drawDay(now)
    const refreshAfterMs = Date.parse(today + 'T00:00:00+08:00') + 86400000 - now.getTime() + 100
    return db.read(async tx => {
      const rows = await tx.all(`SELECT totals.remaining, totals.awarded, active.order_id, active.used_count,
        active.awarded AS active_awarded, recent.draw_day, recent.amount, recent.created_at
        FROM (SELECT COALESCE(SUM(? - used_count), 0) AS remaining, COALESCE(SUM(awarded), 0) AS awarded
          FROM draw_batches WHERE user_id = ?) totals
        LEFT JOIN (SELECT order_id, used_count, awarded FROM draw_batches WHERE user_id = ?
          AND used_count < ? ORDER BY id LIMIT 1) active ON 1 = 1
        LEFT JOIN (SELECT draw_day, amount, created_at FROM draw_records WHERE user_id = ?
          ORDER BY draw_day DESC LIMIT 30) recent ON 1 = 1
        ORDER BY recent.draw_day DESC`, [poolSize, id, id, poolSize, id])
      const first = rows[0]
      const active = first.order_id === null ? null : { orderId: first.order_id, used: first.used_count, awarded: first.active_awarded }
      const records = first.draw_day ? rows.map(({ draw_day, amount, created_at }) => ({ draw_day, amount, created_at })) : []
      return { remaining: Number(first.remaining), awarded: Number(first.awarded), active, today, refreshAfterMs,
        drawnToday: first.draw_day === today, records }
    })
  }

  async function draw(id, input, authorization) {
    return once(`user:${id}`, input.requestId, ['draw'], async tx => {
      const today = drawDay(clock())
      if (await tx.one('SELECT id FROM draw_records WHERE user_id = ? AND draw_day = ?', [id, today])) {
        throw fail('今天已抽过奖', 409)
      }
      const batch = await tx.one(
        'SELECT id, order_id, results, used_count, awarded FROM draw_batches WHERE user_id = ? AND used_count < ? ORDER BY id LIMIT 1',
        [id, poolSize])
      if (!batch) throw fail('没有可用的抽奖机会', 409)
      const amount = JSON.parse(batch.results)[batch.used_count] * 100
      const result = await tx.run('INSERT INTO draw_records (user_id, batch_id, draw_day, amount) VALUES (?, ?, ?, ?)',
        [id, batch.id, today, amount])
      await tx.run('UPDATE draw_batches SET used_count = used_count + 1, awarded = awarded + ? WHERE id = ?',
        [amount, batch.id])
      if (amount) await change(tx, id, 'balance', amount, 'daily_draw', result.insertId, '每日抽奖')
      return { orderId: batch.order_id, amount, drawDay: today, used: batch.used_count + 1,
        awarded: Number(batch.awarded) + amount }
    }, authorization)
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

  async function transfer(id, input, authorization) {
    const receiver = phoneNumber(input.phone)
    const value = amount(input.amount)
    const current = await db.read(tx => tx.one('SELECT password FROM users WHERE id = ?', [id]))
    if (!current) throw fail('用户不存在', 404)
    if (!validPassword(input.password) || !(await bcrypt.compare(input.password, current.password))) {
      throw fail('登录密码有误', 403)
    }
    return once(`user:${id}`, input.requestId, ['transfer', receiver, value], async tx => {
      const target = await tx.one('SELECT id, name FROM users WHERE phone = ?', [receiver])
      if (!target || target.id === id) throw fail('请选择其他已注册用户')
      const sender = await userById(tx, id)
      await change(tx, id, 'product', -value, 'transfer_out', target.id, `转给 ${target.name}`)
      await change(tx, target.id, 'product', value, 'transfer_in', id, `收到 ${sender.name} 的产品券`)
      return { amount: value }
    }, authorization)
  }

  function balanceToProduct(id, input, authorization) {
    if (Object.keys(input).some(key => key !== 'amount' && key !== 'requestId')) {
      throw fail('仅支持本人余额转产品券')
    }
    if (!['string', 'number'].includes(typeof input.amount)) throw fail('请输入有效金额')
    const value = amount(input.amount)
    const entry = 'balance_to_product'
    return once(`user:${id}`, input.requestId, [entry, value], async tx => {
      await change(tx, id, 'balance', -value, entry, null, '余额转产品券')
      await change(tx, id, 'product', value, entry, null, '余额转产品券')
      const { balance, product } = await userById(tx, id)
      return { amount: value, balance, product }
    }, authorization)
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

  function payout(id, input, admin, authorization) {
    const value = amount(input.amount)
    const detail = admin ? { amount: value, fee: 0, net: value } : withdrawal(value)
    return once(admin ? 'admin' : `user:${id}`, input.requestId, ['withdrawal', id, value], async tx => {
      await userById(tx, id)
      const result = await tx.run(`INSERT INTO withdrawals (user_id, amount, fee, net, source, status, processed_at)
        VALUES (?, ?, ?, ?, ?, ?, ${admin ? 'CURRENT_TIMESTAMP' : 'NULL'})`,
      [id, detail.amount, detail.fee, detail.net, admin ? 'admin' : 'user', admin ? 'paid' : 'pending'])
      await change(tx, id, 'balance', -value, 'withdrawal', result.insertId, admin ? '管理员代提现' : '申请提现')
      return { id: result.insertId, ...detail }
    }, authorization)
  }

  return {
    register, authenticate, validSession, editUser, order, team, transfer, balanceToProduct, draw, drawState, setDrawWeights,
    catalog: () => db.read(async tx => catalog(await listRetail(tx))),
    retailProducts: () => db.read(listRetail),
    createProduct: input => once('admin', input.requestId, ['createProduct', input], tx => createRetail(tx, input)),
    updateProduct: (id, input) => db.write(tx => updateRetail(tx, id, input)),
    getDrawWeights: () => db.read(readDrawWeights),
    profile: id => db.read(async tx => publicUser(await userById(tx, id))),
    credit: (id, input) => manual(id, input, false),
    redeem: (id, input) => manual(id, input, true),
    applyWithdrawal: (id, input, authorization) => payout(id, input, false, authorization),
    directWithdrawal: (id, input) => payout(id, input, true),
    ledger(id, account) {
      if (!Object.hasOwn(accounts, account)) throw fail('账户类型无效')
      return db.read(async tx => {
        const rows = await tx.all(`SELECT l.*, o.kind AS order_kind FROM ledger l
          LEFT JOIN orders o ON l.entry IN ('purchase', 'commission') AND l.reference_id = o.id
          WHERE l.user_id = ? AND l.account = ? ORDER BY l.id DESC LIMIT 200`, [id, account])
        return rows.map(({ order_kind, ...row }) => ({ ...row, note: orderTitle(order_kind, row.note) }))
      })
    },
    redemptions: (id, before) => db.read(tx => tx.all(
      'SELECT id, delta, note, created_at FROM ledger WHERE user_id = ? AND account = ? AND entry = ? AND id < ? ORDER BY id DESC LIMIT 50',
      [id, 'exchange', 'redeem', before])),
    orders: (id, before) => db.read(async tx => (await tx.all(
      `${orderSelect} WHERE o.user_id = ? AND o.id < ? ORDER BY o.id DESC LIMIT 50`, [id, before])).map(publicOrder)),
    retailMailAddress: id => db.read(async tx => (await tx.one(
      'SELECT recipient, phone, address FROM orders WHERE user_id = ? AND kind = ? AND method = ? ORDER BY id DESC LIMIT 1',
      [id, 'retail', 'mail'])) ?? null),
    adminOrders: (before, method) => db.read(async tx => (await tx.all(
      `${orderSelect} WHERE o.id < ? ${method ? 'AND o.method = ?' : ''} ORDER BY o.id DESC LIMIT 50`,
      method ? [before, method] : [before])).map(publicOrder)),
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
