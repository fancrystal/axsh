import { fail } from './commerce.js'

const defaultRetail = {
  title: '128 产品券零售包', description: '清洁、纸品与居家日用', cost: 12800,
  rates: { member: 2200, flagship: 3500, community: 4500 }
}
const fields = 'title, description, cost, member_rate, flagship_rate, community_rate'
const originalImages = [
  '/retail/01-bundle.jpg', '/retail/02-hand-cream.jpg', '/retail/03-body-lotion.jpg',
  '/retail/04-shampoo-set.jpg', '/retail/05-oil-cleaner.jpg'
]
const selectProducts = `SELECT p.*, g.urls FROM retail_products p
  LEFT JOIN retail_galleries g ON g.product_id = p.id AND g.version = p.version`

async function saveGallery(tx, id, version, images) {
  if (!Array.isArray(images) || images.length > 10) throw fail('商品图片应为数组，最多 10 张')
  if (new Set(images).size !== images.length) throw fail('商品图片不能重复')
  const hashes = []
  for (const url of images) {
    if (originalImages.includes(url)) continue
    const match = typeof url === 'string' && /^\/api\/product-images\/([a-f0-9]{64})$/.exec(url)
    if (!match) throw fail('商品图片地址无效')
    hashes.push(match[1])
  }
  if (hashes.length) {
    const rows = await tx.all(`SELECT hash FROM product_images WHERE hash IN (${hashes.map(() => '?').join(', ')})`, hashes)
    if (rows.length !== hashes.length) throw fail('商品图片不存在，请重新上传')
  }
  await tx.run('INSERT INTO retail_galleries (product_id, version, urls) VALUES (?, ?, ?)', [id, version, JSON.stringify(images)])
}

function values({ title, description, cost, rates }) {
  return [title, description, cost, rates.member, rates.flagship, rates.community]
}

export async function seedRetail(tx, insert) {
  await tx.run(`${insert} INTO retail_products (id, ${fields}) VALUES (1, ?, ?, ?, ?, ?, ?)`, values(defaultRetail))
}

function product({ id, title, description, cost, member_rate, flagship_rate, community_rate, version, urls }) {
  const images = urls === null ? (id === 1 ? [...originalImages] : []) : JSON.parse(urls)
  return { id, title, description, cost, rates: { member: member_rate, flagship: flagship_rate, community: community_rate }, version, images }
}

function validate(input, base) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail('商品参数无效')
  const { title = base.title, description = base.description, cost = base.cost, rates = {} } = input
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 80) throw fail('请填写有效的商品名称，最多 80 字')
  if (typeof description !== 'string' || description.trim().length > 255) throw fail('商品描述最多 255 字')
  if (!Number.isSafeInteger(cost) || cost <= 0 || cost > 9999999999) throw fail('商品价格无效')
  if (!rates || typeof rates !== 'object' || Array.isArray(rates)) throw fail('商品佣金无效')
  const { member, flagship, community } = { ...base.rates, ...rates }
  if (![member, flagship, community].every(Number.isSafeInteger) ||
      member < 0 || member > flagship || flagship > community || community > cost) {
    throw fail('佣金须满足 0 ≤ 会员 ≤ 社区店 ≤ 旗舰店 ≤ 商品价格')
  }
  return { title: title.trim(), description: description.trim(), cost, rates: { member, flagship, community } }
}

export async function listRetail(tx) {
  return (await tx.all(`${selectProducts} ORDER BY p.id`)).map(product)
}

export async function getRetail(tx, id) {
  if (!Number.isSafeInteger(id) || id < 1) throw fail('商品编号无效')
  const row = await tx.one(`${selectProducts} WHERE p.id = ?`, [id])
  if (!row) throw fail('商品不存在', 404)
  return product(row)
}

export async function createRetail(tx, input) {
  const item = validate(input, defaultRetail)
  const result = await tx.run(`INSERT INTO retail_products (${fields}) VALUES (?, ?, ?, ?, ?, ?)`, values(item))
  await saveGallery(tx, result.insertId, 1, input.images === undefined ? [] : input.images)
  return getRetail(tx, result.insertId)
}

export async function updateRetail(tx, id, input) {
  const current = await getRetail(tx, id)
  if (input?.version !== current.version) throw fail('商品已更新，请刷新后重试', 409)
  const item = validate(input, current)
  const result = await tx.run(`UPDATE retail_products SET title = ?, description = ?, cost = ?,
    member_rate = ?, flagship_rate = ?, community_rate = ?, version = version + 1 WHERE id = ? AND version = ?`,
  [...values(item), id, current.version])
  if (!result.affectedRows) throw fail('商品已更新，请刷新后重试', 409)
  await saveGallery(tx, id, current.version + 1, input.images === undefined ? current.images : input.images)
  return getRetail(tx, id)
}

export async function snapshotRetail(tx, orderId, item) {
  await tx.run(`INSERT INTO order_products (order_id, product_id, version, ${fields})
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, [orderId, item.id, item.version, ...values(item)])
}
