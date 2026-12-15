import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createApp } from './app.js'
import { openDatabase } from './db.js'
import { validPassword } from './commerce.js'

const production = process.env.NODE_ENV === 'production'
const secret = process.env.JWT_SECRET || randomBytes(32).toString('hex')
const adminPassword = process.env.ADMIN_PASSWORD
const mysqlOptions = process.env.DB_HOST ? {
  host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
  database: process.env.DB_NAME, password: process.env.DB_PASSWORD
} : undefined

if (production && (!mysqlOptions?.database || !mysqlOptions?.user || !process.env.JWT_SECRET || !adminPassword)) {
  throw new Error('生产环境需要配置 MySQL、JWT_SECRET 和 ADMIN_PASSWORD')
}
if (secret.length < 32 || (adminPassword && !validPassword(adminPassword))) {
  throw new Error('JWT_SECRET 至少 32 字符，管理员密码须至少 6 字符且不超过 72 字节')
}

const databaseFile = process.env.SQLITE_FILE || fileURLToPath(new URL('../../../data/axsh.sqlite', import.meta.url))
const db = await openDatabase({ file: databaseFile, mysqlOptions })
const app = await createApp(db, { secret, adminName: process.env.ADMIN_USERNAME, adminPassword,
  trustProxy: process.env.TRUST_PROXY === '1' })
const port = Number(process.env.API_PORT || 3200)
const server = app.listen(port, process.env.API_HOST || '127.0.0.1', () => {
  console.log(`臻选生活 API 已监听 ${port}（${mysqlOptions ? 'MySQL' : '本地 SQLite'}）`)
  if (!adminPassword) console.log('设置 ADMIN_PASSWORD 后可使用管理后台。')
})
server.on('error', async error => {
  console.error(error)
  await db.close()
  process.exitCode = 1
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close(() => db.close()))
}
