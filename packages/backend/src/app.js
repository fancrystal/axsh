import express from 'express'
import { createHash } from 'node:crypto'
import rateLimit from 'express-rate-limit'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { fail, validPassword } from './commerce.js'
import { createShop } from './shop.js'
import { dashboard } from './dashboard.js'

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
  const token = (type, id, session) => jwt.sign({ type, ...(type === 'user' ? { session } : {}) }, secret, {
    algorithm: 'HS256', issuer: 'axsh', subject: String(id), expiresIn: type === 'admin' ? '8h' : '7d'
  })
  function guard(type) {
    return async (req, _res, next) => {
      let claims
      try {
        const header = req.get('authorization') || ''
        if (!header.startsWith('Bearer ')) throw fail('请先登录', 401)
        claims = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'], issuer: 'axsh' })
        if (claims.type !== type) throw fail('登录权限不符', 401)
        req.identity = type === 'user' ? positiveId(claims.sub) : claims.sub
      } catch {
        return next(fail('请先登录', 401))
      }
      try {
        if (type === 'user' && !(await shop.validSession(req.identity, claims.session ?? 0))) {
          return next(fail('账户资料已变更，请重新登录', 401))
        }
        if (type === 'user') req.userSession = { id: req.identity, session: claims.session ?? 0 }
        return next()
      } catch (error) {
        return next(error)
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
  app.get('/api/products', send(() => shop.catalog()))
  app.get('/api/admin/products', admin, send(() => shop.retailProducts()))
  app.post('/api/admin/products', admin, send(req => shop.createProduct(body(req))))
  app.post('/api/admin/products/:id', admin, send(req => shop.updateProduct(positiveId(req.params.id), body(req))))
  app.post('/api/admin/product-images', admin, express.raw({ type: 'image/jpeg', limit: 900 * 1024 }), send(async req => {
    const image = req.body
    if (!Buffer.isBuffer(image) || image.length < 32 || image.readUIntBE(0, 3) !== 0xffd8ff ||
        image.readUInt16BE(image.length - 2) !== 0xffd9) throw fail('请选择有效的 JPEG 图片')
    const hash = createHash('sha256').update(image).digest('hex')
    await db.write(async tx => {
      if (!await tx.one('SELECT hash FROM product_images WHERE hash = ?', [hash])) {
        await tx.run('INSERT INTO product_images (hash, content) VALUES (?, ?)', [hash, image])
      }
    })
    return { url: '/api/product-images/' + hash }
  }))
  app.get('/api/product-images/:hash', async (req, res, next) => {
    try {
      const { hash } = req.params
      if (!/^[a-f0-9]{64}$/.test(hash)) throw fail('图片不存在', 404)
      const image = await db.read(tx => tx.one('SELECT content FROM product_images WHERE hash = ?', [hash]))
      if (!image) throw fail('图片不存在', 404)
      res.set('Cache-Control', 'public, max-age=31536000, immutable').type('image/jpeg').send(Buffer.from(image.content))
    } catch (error) {
      next(error)
    }
  })
  app.post('/api/register', authLimit, send(async req => {
    const account = await shop.register(body(req))
    return { token: token('user', account.id, 0) }
  }))
  app.post('/api/login', authLimit, send(async req => {
    const input = body(req)
    const account = await shop.authenticate(input.phone, input.password)
    return { token: token('user', account.id, account.session) }
  }))
  app.get('/api/me', user, send(req => shop.profile(req.identity)))
  app.get('/api/team', user, send(req => shop.team(req.identity, req.query.parent ? positiveId(req.query.parent) : req.identity)))
  app.get('/api/orders', user, send(req => shop.orders(req.identity, cursor(req))))
  app.get('/api/orders/retail-mail-address', user, send(req => shop.retailMailAddress(req.identity)))
  app.post('/api/orders', user, send(req => shop.order(req.identity, body(req), req.userSession)))
  app.post('/api/transfer', user, transferLimit, send(req => shop.transfer(req.identity, body(req), req.userSession)))
  app.post('/api/balance-to-product', user, send(req => shop.balanceToProduct(req.identity, body(req), req.userSession)))
  app.get('/api/ledger/:account', user, send(req => shop.ledger(req.identity, req.params.account)))
  app.get('/api/redemptions', user, send(req => shop.redemptions(req.identity, cursor(req))))
  app.get('/api/withdrawals', user, send(req => shop.withdrawals(req.identity)))
  app.post('/api/withdrawals', user, send(req => shop.applyWithdrawal(req.identity, body(req), req.userSession)))
  app.get('/api/draw', user, send(req => shop.drawState(req.identity)))
  app.post('/api/draw', user, send(req => shop.draw(req.identity, body(req), req.userSession)))

  app.post('/api/admin/login', authLimit, send(async req => {
    const { username, password } = body(req)
    if (!adminHash || !validPassword(password) || !(await bcrypt.compare(password, adminHash)) || username !== adminName) {
      throw fail('管理员账号或密码有误', 401)
    }
    return { token: token('admin', adminName) }
  }))
  app.get('/api/admin/users', admin, send(req => shop.users(String(req.query.q ?? ''))))
  app.get('/api/admin/dashboard', admin, send(() => dashboard(db)))
  app.post('/api/admin/users', admin, send(req => shop.register(body(req), true)))
  app.post('/api/admin/users/:id/profile', admin, send(req => shop.editUser(positiveId(req.params.id), body(req))))
  app.get('/api/admin/users/:id/ledger/:account', admin, send(req => shop.ledger(positiveId(req.params.id), req.params.account)))
  app.post('/api/admin/users/:id/credit', admin, send(req => shop.credit(positiveId(req.params.id), body(req))))
  app.post('/api/admin/users/:id/redeem', admin, send(req => shop.redeem(positiveId(req.params.id), body(req))))
  app.post('/api/admin/users/:id/withdrawals', admin, send(req => shop.directWithdrawal(positiveId(req.params.id), body(req))))
  app.get('/api/admin/orders', admin, send(req => {
    const method = String(req.query.method ?? '')
    if (method && !['mail', 'pickup'].includes(method)) throw fail('提货方式无效')
    return shop.adminOrders(cursor(req), method)
  }))
  app.get('/api/admin/orders/total', admin, send(() => shop.orderTotal()))
  app.get('/api/admin/withdrawals', admin, send(req => shop.adminWithdrawals(cursor(req), String(req.query.status ?? ''))))
  app.post('/api/admin/withdrawals/:id/review', admin, send(req => shop.reviewWithdrawal(positiveId(req.params.id), body(req))))
  app.get('/api/admin/draw/settings', admin, send(() => shop.getDrawWeights()))
  app.post('/api/admin/draw/settings', admin, send(req => shop.setDrawWeights(body(req))))
  app.use((_req, _res, next) => next(fail('页面不存在', 404)))
  app.use((error, _req, res, _next) => {
    if (error.type === 'entity.too.large') return res.status(413).json({ error: '上传内容过大，请缩小后重试' })
    const status = Number.isInteger(error.status) ? error.status : 500
    if (status >= 500) console.error(error)
    res.status(status).json({ error: status >= 500 ? '系统暂时无法处理请求' :
      error.type === 'entity.parse.failed' ? '请求格式错误' : error.message })
  })
  return app
}
