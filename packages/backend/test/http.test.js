import test from 'node:test'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { openDatabase } from '../src/db.js'
import { createApp } from '../src/app.js'

test('HTTP requires role-specific tokens and exposes only the authenticated account', async t => {
  const db = await openDatabase()
  const app = await createApp(db, { secret: 'api-test-only-secret-longer-than-32', adminPassword: 'test-admin-123' })
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await db.close()
  })
  const base = `http://127.0.0.1:${server.address().port}/api`
  const api = (url, token, body) => fetch(base + url, { method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined })
  assert.equal((await api('/products')).status, 200)
  assert.equal((await api('/me')).status, 401)
  const adminLogin = await api('/admin/login', null, { username: 'admin', password: 'test-admin-123' })
  const admin = (await adminLogin.json()).data.token
  await api('/admin/users', admin, { phone: '13900000031', name: '首批用户', password: 'user-password' })
  const login = await api('/login', null, { phone: '13900000031', password: 'user-password' })
  const user = (await login.json()).data.token
  assert.equal((await api('/admin/users', user)).status, 401)
  assert.equal((await api('/me', admin)).status, 401)
  const profile = (await (await api('/me', user)).json()).data
  assert.equal(profile.phone, '13900000031')
  assert.equal(profile.role, 'guest')
  assert.equal(Object.hasOwn(profile, 'password'), false)
})
