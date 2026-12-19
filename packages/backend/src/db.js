import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import mysql from 'mysql2/promise'
import { seedRetail } from './retail.js'

const retailFields = `title VARCHAR(80) NOT NULL, description VARCHAR(255) NOT NULL, cost BIGINT NOT NULL,
  member_rate BIGINT NOT NULL, flagship_rate BIGINT NOT NULL, community_rate BIGINT NOT NULL,
  version BIGINT NOT NULL DEFAULT 1`

const tables = ({ id, text, blob }) => [
  'CREATE TABLE IF NOT EXISTS write_lock (id INTEGER PRIMARY KEY)',
  `CREATE TABLE IF NOT EXISTS users (
    id ${id}, phone VARCHAR(20) NOT NULL UNIQUE, name VARCHAR(80) NOT NULL, password VARCHAR(100) NOT NULL,
    role VARCHAR(16) NOT NULL, parent_id BIGINT, product BIGINT NOT NULL DEFAULT 0,
    exchange_credit BIGINT NOT NULL DEFAULT 0, balance BIGINT NOT NULL DEFAULT 0,
    personal BIGINT NOT NULL DEFAULT 0, team BIGINT NOT NULL DEFAULT 0, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (parent_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS orders (
    id ${id}, user_id BIGINT NOT NULL, kind VARCHAR(16) NOT NULL, title VARCHAR(80) NOT NULL,
    cost BIGINT NOT NULL, method VARCHAR(12) NOT NULL, recipient VARCHAR(80), phone VARCHAR(20), address VARCHAR(255),
    store_id BIGINT, target_role VARCHAR(16), activation VARCHAR(12) NOT NULL,
    status VARCHAR(20) NOT NULL, logistics VARCHAR(255), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (store_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS retail_products (id ${id}, ${retailFields})`,
  `CREATE TABLE IF NOT EXISTS product_images (hash VARCHAR(64) NOT NULL PRIMARY KEY, content ${blob} NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS retail_galleries (
    product_id BIGINT NOT NULL, version BIGINT NOT NULL, urls ${text} NOT NULL,
    PRIMARY KEY (product_id, version), FOREIGN KEY (product_id) REFERENCES retail_products(id)
  )`,
  `CREATE TABLE IF NOT EXISTS order_products (
    order_id BIGINT PRIMARY KEY, product_id BIGINT NOT NULL, ${retailFields},
    FOREIGN KEY (order_id) REFERENCES orders(id), FOREIGN KEY (product_id) REFERENCES retail_products(id)
  )`,
  `CREATE TABLE IF NOT EXISTS ledger (
    id ${id}, user_id BIGINT NOT NULL, account VARCHAR(16) NOT NULL, delta BIGINT NOT NULL,
    entry VARCHAR(30) NOT NULL, reference_id BIGINT, note VARCHAR(255) NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS withdrawals (
    id ${id}, user_id BIGINT NOT NULL, amount BIGINT NOT NULL, fee BIGINT NOT NULL, net BIGINT NOT NULL,
    source VARCHAR(12) NOT NULL, status VARCHAR(12) NOT NULL, reason VARCHAR(255), created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    processed_at TIMESTAMP NULL, FOREIGN KEY (user_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS user_profile_edits (
    id ${id}, user_id BIGINT NOT NULL, changed_fields VARCHAR(32) NOT NULL,
    reset_session INTEGER NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
  )`,
  `CREATE TABLE IF NOT EXISTS draw_settings (id INTEGER PRIMARY KEY, config ${text} NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS draw_batches (
    id ${id}, user_id BIGINT NOT NULL, order_id BIGINT NOT NULL UNIQUE, config ${text} NOT NULL,
    results ${text} NOT NULL, used_count INTEGER NOT NULL DEFAULT 0, awarded BIGINT NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (order_id) REFERENCES orders(id)
  )`,
  `CREATE TABLE IF NOT EXISTS draw_records (
    id ${id}, user_id BIGINT NOT NULL, batch_id BIGINT NOT NULL, draw_day VARCHAR(10) NOT NULL,
    amount BIGINT NOT NULL, created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE (user_id, draw_day),
    FOREIGN KEY (user_id) REFERENCES users(id), FOREIGN KEY (batch_id) REFERENCES draw_batches(id)
  )`,
  `CREATE TABLE IF NOT EXISTS requests (
    actor VARCHAR(32) NOT NULL, request_id VARCHAR(64) NOT NULL, fingerprint VARCHAR(64) NOT NULL,
    response ${text} NOT NULL, PRIMARY KEY (actor, request_id)
  )`
]

function scoped(query) {
  return {
    query,
    async one(sql, args = []) { return (await query(sql, args))[0] },
    async all(sql, args = []) { return query(sql, args) },
    async run(sql, args = []) { return query(sql, args) }
  }
}

export async function openDatabase({ file = ':memory:', mysqlOptions } = {}) {
  if (mysqlOptions) {
    const pool = mysql.createPool({ ...mysqlOptions, dateStrings: true, connectionLimit: 8, charset: 'utf8mb4' })
    pool.on('connection', connection => connection.query("SET time_zone = '+00:00'"))
    const source = connection => scoped(async (sql, args) => (await connection.execute(sql, args))[0])
    try {
      for (const sql of tables({ id: 'BIGINT AUTO_INCREMENT PRIMARY KEY', text: 'TEXT', blob: 'MEDIUMBLOB' })) await pool.query(sql + ' ENGINE=InnoDB')
      await pool.query('INSERT IGNORE INTO write_lock (id) VALUES (1)')
      await seedRetail(source(pool), 'INSERT IGNORE')
    } catch (error) {
      await pool.end()
      throw error
    }
    return {
      read: operation => operation(source(pool)),
      async write(operation) {
        const connection = await pool.getConnection()
        try {
          await connection.beginTransaction()
          await connection.query('SELECT id FROM write_lock WHERE id = 1 FOR UPDATE')
          const result = await operation(source(connection))
          await connection.commit()
          return result
        } catch (error) {
          await connection.rollback()
          throw error
        } finally {
          connection.release()
        }
      },
      close: () => pool.end()
    }
  }

  const { DatabaseSync } = await import('node:sqlite')
  if (file !== ':memory:') mkdirSync(dirname(resolve(file)), { recursive: true })
  const database = new DatabaseSync(file)
  database.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')
  for (const sql of tables({ id: 'INTEGER PRIMARY KEY AUTOINCREMENT', text: 'TEXT', blob: 'BLOB' })) database.exec(sql)
  database.exec(`CREATE INDEX IF NOT EXISTS team_parent ON users(parent_id);
    CREATE INDEX IF NOT EXISTS orders_buyer ON orders(user_id);
    CREATE INDEX IF NOT EXISTS ledger_account ON ledger(user_id, account);
    CREATE INDEX IF NOT EXISTS withdrawals_buyer ON withdrawals(user_id);
    CREATE INDEX IF NOT EXISTS profile_edits_user ON user_profile_edits(user_id, reset_session, id);
    CREATE INDEX IF NOT EXISTS draw_batches_user ON draw_batches(user_id, id);`)
  database.exec('INSERT OR IGNORE INTO write_lock (id) VALUES (1)')
  const connection = scoped(async (sql, args) => {
    const statement = database.prepare(sql)
    if (/^(SELECT|WITH)\b/i.test(sql)) return statement.all(...args)
    const result = statement.run(...args)
    return { insertId: Number(result.lastInsertRowid), affectedRows: Number(result.changes) }
  })
  await seedRetail(connection, 'INSERT OR IGNORE')
  let tail = Promise.resolve()
  function queue(operation) {
    const pending = tail.then(operation)
    tail = pending.catch(() => {})
    return pending
  }
  return {
    read: operation => queue(() => operation(connection)),
    write: operation => queue(async () => {
      database.exec('BEGIN IMMEDIATE')
      try {
        const result = await operation(connection)
        database.exec('COMMIT')
        return result
      } catch (error) {
        database.exec('ROLLBACK')
        throw error
      }
    }),
    close: () => queue(() => database.close())
  }
}
