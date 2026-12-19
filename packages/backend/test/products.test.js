import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { createApp } from '../src/app.js'
import { openDatabase } from '../src/db.js'

const draft = {
  title: '家居精选包', description: '厨房和卫浴用品', cost: 16800,
  rates: { member: 2400, flagship: 3900, community: 4600 }
}
const quote = item => ({
  sku: 'retail', productId: item.id, productVersion: item.version,
  expectedCost: item.cost, method: 'pickup', requestId: randomUUID()
})

async function setup(t) {
  const db = await openDatabase()
  const app = await createApp(db, { secret: 'isolated-product-test-secret-2026', adminPassword: 'Audit6' })
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    await new Promise(resolve => server.close(resolve))
    await db.close()
  })
  await once(server, 'listening')
  async function api(path, token, body, status = 200) {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/api${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body)
    })
    const result = await response.json()
    assert.equal(response.status, status, `${path} ${result.error ?? ''}`)
    return result.data
  }
  const admin = (await api('/admin/login', null, { username: 'admin', password: 'Audit6' })).token
  async function account(phone, amount, parentPhone) {
    const credentials = { phone, password: 'Test66' }
    const form = { ...credentials, name: phone, parentPhone }
    if (!parentPhone) await api('/admin/users', admin, form)
    const { token } = parentPhone ? await api('/register', null, form) : await api('/login', null, credentials)
    const { id } = await api('/me', token)
    await api(`/admin/users/${id}/credit`, admin, { amount, requestId: randomUUID() })
    return { id, phone, token }
  }
  return { api, admin, account, origin: 'http://127.0.0.1:' + server.address().port }
}

test('admin uploads and edits a versioned gallery without replacing the original files', async t => {
  const { api, admin, origin } = await setup(t)
  const image = await readFile(new URL('../../h5/public/retail/01-bundle.jpg', import.meta.url))
  const upload = (body, token) => fetch(origin + '/api/admin/product-images', {
    method: 'POST', headers: { 'Content-Type': 'image/jpeg', Authorization: 'Bearer ' + token }, body
  })
  assert.equal((await upload(image, '')).status, 401)
  assert.equal((await upload('invalid', admin)).status, 400)
  assert.equal((await upload(Buffer.alloc(901 * 1024), admin)).status, 413)
  const { data: { url } } = await (await upload(image, admin)).json()
  assert.equal((await (await upload(image, admin)).json()).data.url, url)
  assert.deepEqual(Buffer.from(await (await fetch(origin + url)).arrayBuffer()), image)
  const [original] = await api('/admin/products', admin)
  assert.equal(original.images.length, 5)
  const path = '/admin/products/' + original.id
  const version = original.version
  await api(path, admin, { version, images: ['https://example.org/a.jpg'] }, 400)
  const images = [url, original.images[0]]
  const updated = await api(path, admin, { version, images })
  await api(path, admin, { version: updated.version, description: '更新文字' })
  assert.deepEqual((await api('/products'))[0].images, images)
})

test('retail catalog restricts writes, preserves store SKUs and versions the original item', async t => {
  const { api, admin, account } = await setup(t)
  const { token } = await account('13900000301', '500')
  const path = '/admin/products'
  const original = await api(path, admin)
  assert.equal(original.length, 1)
  const [item] = original
  assert.ok(Number.isInteger(item.id) && Number.isInteger(item.version))
  assert.equal(item.title, '128 产品券零售包')
  assert.equal(item.description, '清洁、纸品与居家日用')
  assert.equal(item.cost, 12800)
  assert.deepEqual(item.rates, { member: 2200, flagship: 3500, community: 4500 })
  const edit = `${path}/${item.id}`
  const update = { title: '日用新包装', version: item.version }
  for (const unauthorized of [null, token]) {
    await api(path, unauthorized, undefined, 401)
    await api(path, unauthorized, { ...draft, requestId: randomUUID() }, 401)
    await api(edit, unauthorized, update, 401)
  }
  for (const cost of [0, -1, 15000.5]) {
    await api(path, admin, { ...draft, cost, requestId: randomUUID() }, 400)
  }
  assert.deepEqual(await api(path, admin), original)
  const stores = products => products.filter(p => p.kind !== 'retail')
  const before = stores(await api('/products'))
  assert.deepEqual(before.map(p => p.cost), [384000, 1996800])
  await api(edit, admin, update)
  await api(edit, admin, { ...update, title: '并发覆盖' }, 409)
  const catalog = await api('/products')
  assert.deepEqual(stores(catalog), before)
  const current = catalog.find(p => p.kind === 'retail' && p.id === item.id)
  assert.equal(current.title, update.title)
  assert.ok(current.version > item.version)
  for (const field of ['description', 'cost', 'rates']) assert.deepEqual(current[field], item[field])
  await api('/orders', token, quote(item), 409)
  assert.equal((await api('/orders', token, quote(current))).title, update.title)
  assert.equal((await api('/me', token)).product, 37200)
})

test('custom retail orders settle per item, preserve history and replay without double credits', async t => {
  const { api, admin, account } = await setup(t)
  const create = { ...draft, requestId: randomUUID() }
  await api('/admin/products', admin, create)
  await api('/admin/products', admin, create)
  const rows = await api('/admin/products', admin)
  assert.equal(rows.length, 2)
  const item = rows.find(p => p.title === draft.title)
  const published = (await api('/products')).find(p => p.kind === 'retail' && p.id === item.id)
  for (const [key, value] of Object.entries(draft)) assert.deepEqual(published[key], value)
  assert.equal(published.version, item.version)
  const mail = { method: 'mail', phone: '13900000305', recipient: '测试收件人', address: '广东省测试地址' }
  const top = await account('13900000302', '19968')
  await api('/orders', top.token, { sku: 'community', expectedCost: 1996800, ...mail, requestId: randomUUID() })
  const shop = await account('13900000303', '3840', top.phone)
  await api('/orders', shop.token, { sku: 'flagship', expectedCost: 384000, ...mail, requestId: randomUUID() })
  const member = await account('13900000304', '128', shop.phone)
  const original = rows.find(p => p.id !== item.id)
  await api('/orders', member.token, quote(original))
  const buyer = await account(mail.phone, '1000', member.phone)
  const profiles = () => Promise.all([member, shop, top].map(u => api('/me', u.token)))
  const initial = await profiles()
  const pickup = quote(published)
  const first = await api('/orders', buyer.token, pickup)
  assert.equal(first.store_id, shop.id)
  assert.equal(first.title, draft.title)
  assert.equal(first.cost, draft.cost)
  const afterPickup = await profiles()
  assert.deepEqual(afterPickup.map((u, i) => u.balance - initial[i].balance), [2400, 1500, 700])
  await api('/orders', buyer.token, { ...quote(published), ...mail })
  await api(`/admin/products/${item.id}`, admin, {
    version: item.version, cost: 18800, title: '新款家居包', rates: original.rates
  })
  const revised = (await api('/products')).find(p => p.kind === 'retail' && p.id === item.id)
  assert.equal(revised.cost, 18800)
  assert.deepEqual(revised.rates, original.rates)
  await api('/orders', buyer.token, { ...quote(revised), expectedCost: draft.cost }, 409)
  assert.equal((await api('/orders', buyer.token, pickup)).id, first.id)
  const orders = await api('/orders', buyer.token)
  assert.deepEqual(orders.map(o => [o.title, o.cost]), [[draft.title, 16800], [draft.title, 16800]])
  const final = await profiles()
  assert.deepEqual(final.map((u, i) => u.balance - afterPickup[i].balance), [2400, 500, 700])
  assert.deepEqual(final.map((u, i) => u.exchange - initial[i].exchange), [0, 16800, 0])
  assert.deepEqual(final.map((u, i) => u.team - initial[i].team), [33600, 33600, 33600])
  const profile = await api('/me', buyer.token)
  assert.equal(profile.product, 66400)
  assert.equal(profile.personal, 33600)
  assert.equal((await api('/draw', buyer.token)).remaining, 60)
})
