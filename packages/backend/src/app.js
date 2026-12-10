import express from 'express'
import rateLimit from 'express-rate-limit'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { catalog, fail } from './commerce.js'
import { createShop } from './shop.js'

function positiveId(value) {
  const id = Number(value)
  if (!Number.isSafeInteger(id) || id <= 0) throw fail('编号无效')
  return id
}

export async function createApp(db, { secret, adminName = 'admin', adminPassword, trustProxy = false }) {
  const app = express()
  const shop = createShop(db)
  const adminHash = adminPassword ? await bcrypt.hash(adminPassword, 11) : null
  app.disable('x-powered-by')
  if (trustProxy) app.set('trust proxy', 1)
  app.use(express.json({ limit: '32kb' }))
  app.use('/api', (_req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' })
    next()
  })
  const authLimit = rateLimit({ windowMs: 15 * 60_000, limit: 45, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: '操作次数过多，请稍后重试' } })
  const transferLimit = rateLimit({ windowMs: 15 * 60_000, limit: 25, keyGenerator: req => String(req.identity),
    skipSuccessfulRequests: true, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: '转赠尝试次数过多，请稍后重试' } })
  const token = (type, id) => jwt.sign({ type }, secret, {
    algorithm: 'HS256', issuer: 'axsh', subject: String(id), expiresIn: type === 'admin' ? '8h' : '7d'
  })
  function guard(type) {
    return (req, _res, next) => {
      try {
        const header = req.get('authorization') || ''
        if (!header.startsWith('Bearer ')) throw fail('请先登录', 401)
        const claims = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'], issuer: 'axsh' })
        if (claims.type !== type) throw fail('登录权限不符', 401)
        req.identity = type === 'user' ? positiveId(claims.sub) : claims.sub
        next()
      } catch {
        next(fail('请先登录', 401))
      }
    }
  }
  const user = guard('user')
  const admin = guard('admin')
  const send = fn => (req, res, next) => Promise.resolve().then(() => fn(req)).then(data => res.json({ data })).catch(next)
  const body = req => req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
  const cursor = req => req.query.before ? positiveId(req.query.before) : Number.MAX_SAFE_INTEGER

  app.get('/api/health', send(async () => {
    await db.read(tx => tx.one('SELECT 1 AS ready'))
    return { ok: true }
  }))
  app.get('/api/products', send(() => catalog()))
  app.post('/api/register', authLimit, send(async req => {
    const account = await shop.register(body(req))
    return { token: token('user', account.id) }
  }))
  app.post('/api/login', authLimit, send(async req => {
    const input = body(req)
    return { token: token('user', await shop.authenticate(input.phone, input.password)) }
  }))
  app.get('/api/me', user, send(req => shop.profile(req.identity)))
  app.get('/api/team', user, send(req => shop.team(req.identity, req.query.parent ? positiveId(req.query.parent) : req.identity)))
  app.get('/api/orders', user, send(req => shop.orders(req.identity, cursor(req))))
  app.post('/api/orders', user, send(req => shop.order(req.identity, body(req))))
  app.post('/api/transfer', user, transferLimit, send(req => shop.transfer(req.identity, body(req))))
  app.get('/api/ledger/:account', user, send(req => shop.ledger(req.identity, req.params.account)))
  app.get('/api/redemptions', user, send(req => shop.redemptions(req.identity, cursor(req))))
  app.get('/api/withdrawals', user, send(req => shop.withdrawals(req.identity)))
  app.post('/api/withdrawals', user, send(req => shop.applyWithdrawal(req.identity, body(req))))

  app.post('/api/admin/login', authLimit, send(async req => {
    const { username, password } = body(req)
    if (!adminHash || typeof password !== 'string' || !(await bcrypt.compare(password, adminHash)) || username !== adminName) {
      throw fail('管理员账号或密码有误', 401)
    }
    return { token: token('admin', adminName) }
  }))
  app.get('/api/admin/users', admin, send(req => shop.users(String(req.query.q ?? ''))))
  app.post('/api/admin/users', admin, send(req => shop.register(body(req), true)))
  app.get('/api/admin/users/:id/ledger/:account', admin, send(req => shop.ledger(positiveId(req.params.id), req.params.account)))
  app.post('/api/admin/users/:id/credit', admin, send(req => shop.credit(positiveId(req.params.id), body(req))))
  app.post('/api/admin/users/:id/redeem', admin, send(req => shop.redeem(positiveId(req.params.id), body(req))))
  app.post('/api/admin/users/:id/withdrawals', admin, send(req => shop.directWithdrawal(positiveId(req.params.id), body(req))))
  app.get('/api/admin/orders', admin, send(req => shop.adminOrders(cursor(req), String(req.query.status ?? ''))))
  app.get('/api/admin/orders/total', admin, send(() => shop.orderTotal()))
  app.post('/api/admin/orders/:id/activate', admin, send(req => shop.activate(positiveId(req.params.id))))
  app.post('/api/admin/orders/:id/fulfill', admin, send(req => shop.fulfill(positiveId(req.params.id), body(req))))
  app.get('/api/admin/withdrawals', admin, send(req => shop.adminWithdrawals(cursor(req), String(req.query.status ?? ''))))
  app.post('/api/admin/withdrawals/:id/review', admin, send(req => shop.reviewWithdrawal(positiveId(req.params.id), body(req))))
  app.use((_req, _res, next) => next(fail('页面不存在', 404)))
  app.use((error, _req, res, _next) => {
    const status = Number.isInteger(error.status) ? error.status : 500
    if (status >= 500) console.error(error)
    res.status(status).json({ error: status >= 500 ? '系统暂时无法处理请求' :
      error.type === 'entity.parse.failed' ? '请求格式错误' : error.message })
  })
  return app
}
