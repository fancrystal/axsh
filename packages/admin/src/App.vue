<script setup>
import { onMounted, ref } from 'vue'
import DrawSettings from './DrawSettings.vue'
import ProductImages from './ProductImages.vue'
import Dashboard from './Dashboard.vue'
import { accountText, api, date, number, requestId, roleText, withdrawalText } from '../../shared/format.js'

const tabs = { dashboard: '经营大盘', users: '用户管理', products: '商品管理', orders: '订单管理', withdrawals: '提现管理', draw: '抽奖设置' }
const tiers = ['member', 'flagship', 'community']
const products = ref([])
const actionText = { create: '添加用户', edit: '编辑用户', credit: '发放产品券', redeem: '扣券提货', withdrawals: '管理员代提现',
  ledger: '账户流水', reject: '驳回提现', addProduct: '新增零售商品', editProduct: '编辑零售商品' }
const token = ref(sessionStorage.getItem('axsh-admin') || '')
const tab = ref('dashboard')
const login = ref({ username: 'admin', password: '' })
const users = ref([])
const orders = ref([])
const withdrawals = ref([])
const query = ref('')
const filter = ref('')
const totals = ref({ count: 0, total: 0 })
const more = ref(false)
const busy = ref(false)
const notice = ref('')
const isError = ref(false)
const modal = ref(null)
const ledger = ref([])
const ledgerAccount = ref('product')

const fetchApi = (path, data) => api(`/admin${path}`, token.value, data)

async function run(action, success = '') {
  if (busy.value) return
  busy.value = true
  notice.value = ''
  isError.value = false
  try {
    await action()
    if (success) notice.value = success
  } catch (err) {
    if (err.status === 401 && token.value) logout()
    isError.value = true
    notice.value = err.message
  } finally { busy.value = false }
}

function logout() {
  sessionStorage.removeItem('axsh-admin')
  token.value = ''
  tab.value = 'dashboard'
  modal.value = null
  users.value = []
  products.value = []
  orders.value = []
  withdrawals.value = []
}

async function refresh() {
  if (tab.value === 'draw' || tab.value === 'dashboard') return
  if (tab.value === 'products') products.value = await fetchApi('/products')
  else if (tab.value === 'users') users.value = await fetchApi(`/users?q=${encodeURIComponent(query.value)}`)
  else {
    if (tab.value === 'orders') totals.value = await fetchApi('/orders/total')
    await loadPage()
  }
}

async function loadPage(append = false) {
  const target = tab.value === 'orders' ? orders : withdrawals
  const parameters = new URLSearchParams()
  if (filter.value) parameters.set(tab.value === 'orders' ? 'method' : 'status', filter.value)
  if (append && target.value.length) parameters.set('before', target.value.at(-1).id)
  const next = await fetchApi(`/${tab.value}?${parameters}`)
  target.value = append ? [...target.value, ...next] : next
  more.value = next.length === 50
}

async function signIn() {
  await run(async () => {
    const data = await api('/admin/login', '', login.value)
    token.value = data.token
    sessionStorage.setItem('axsh-admin', data.token)
    login.value.password = ''
    await refresh()
  })
}

async function select(key, status = '') {
  if (busy.value) return
  tab.value = key
  filter.value = status
  more.value = false
  await run(refresh)
}

function editProduct(product) {
  notice.value = ''
  modal.value = {
    type: product ? 'editProduct' : 'addProduct',
    product,
    pictures: (product?.images ?? []).map(url => ({ url })),
    form: {
      title: product?.title ?? '128 产品券零售包', description: product?.description ?? '清洁、纸品与居家日用',
      cost: product ? product.cost / 100 : 128,
      rates: product ? Object.fromEntries(tiers.map(key => [key, product.rates[key] / 100]))
        : { member: 22, flagship: 35, community: 45 },
      ...(product ? { version: product.version } : { requestId: requestId() })
    }
  }
}

function cents(value) {
  if (!/^\d+(\.\d{1,2})?$/.test(value)) throw new Error('金额须为非负数，最多两位小数')
  const [whole, fraction = ''] = String(value).split('.')
  const amount = Number(whole + fraction.padEnd(2, '0'))
  if (!Number.isSafeInteger(amount) || amount > 9999999999) throw new Error('金额不能超过 99,999,999.99')
  return amount
}

function saveProduct() {
  const { product, form, pictures } = modal.value
  return run(async () => {
    if (!form.title.trim()) throw new Error('请填写商品名称')
    const cost = cents(form.cost)
    const rates = Object.fromEntries(tiers.map(key => [key, cents(form.rates[key])]))
    if (!cost) throw new Error('售价必须大于 0')
    if (rates.member > rates.flagship || rates.flagship > rates.community || rates.community > cost)
      throw new Error('佣金档位需满足会员 ≤ 社区店 ≤ 旗舰店 ≤ 售价')
    const images = []
    for (const picture of pictures) {
      if (!picture.url) {
        const uploaded = await fetchApi('/product-images', picture.file)
        if (!uploaded?.url) throw new Error('图片上传失败，请重新保存')
        picture.url = uploaded.url
      }
      if (images.includes(picture.url)) throw new Error('详情图重复，请移除重复图片')
      images.push(picture.url)
    }
    await fetchApi(product ? `/products/${product.id}` : '/products', { ...form, cost, rates, images })
    modal.value = null
    await refresh()
  }, '商品已保存')
}

function userAction(type, user) {
  modal.value = { type, user, form: { amount: '', note: '', requestId: requestId() } }
}

function editUser(user) {
  modal.value = { type: 'edit', user, form: { phone: user.phone, name: user.name, password: '' } }
}

async function readLedger(user, account = 'product') {
  await run(async () => {
    ledger.value = await fetchApi(`/users/${user.id}/ledger/${account}`)
    ledgerAccount.value = account
    modal.value = { type: 'ledger', user }
  })
}

async function submit() {
  const item = modal.value
  await run(async () => {
    let path
    if (item.type === 'create') path = '/users'
    else if (item.type === 'edit') path = `/users/${item.user.id}/profile`
    else if (item.type === 'reject') path = `/withdrawals/${item.record.id}/review`
    else path = `/users/${item.user.id}/${item.type}`
    if (['credit', 'redeem', 'withdrawals'].includes(item.type) &&
      !window.confirm(`确认对 ${item.user.name} 执行${actionText[item.type]} ${item.form.amount}？`)) return
    const payload = item.type === 'edit'
      ? {
          ...(item.form.name !== item.user.name ? { name: item.form.name } : {}),
          ...(item.form.phone !== item.user.phone ? { phone: item.form.phone } : {}),
          ...(item.form.password ? { password: item.form.password } : {})
        }
      : item.form
    const result = await fetchApi(path, payload)
    if (item.type === 'edit' && query.value) query.value = result.phone
    modal.value = null
    await refresh()
    notice.value = '操作已完成'
  })
}

async function confirmAction(question, path, data = {}) {
  if (!window.confirm(question)) return
  await run(async () => {
    await fetchApi(path, data)
    await refresh()
  }, '操作已完成')
}

onMounted(() => { if (token.value) run(refresh) })
</script>

<template>
  <main v-if="!token" class="signin">
    <div class="mark">臻</div>
    <h1>臻选生活</h1><p>运营后台</p>
    <form @submit.prevent="signIn">
      <label>管理员账号<input v-model.trim="login.username" autocomplete="username" required></label>
      <label>密码<input v-model="login.password" type="password" autocomplete="current-password" required></label>
      <button class="primary" :disabled="busy">登录后台</button>
    </form>
    <p v-if="notice" class="notice error" role="alert">{{ notice }}</p>
  </main>
  <div v-else class="layout">
    <aside><div class="brand"><span class="mark">臻</span><strong>臻选生活<small>运营后台</small></strong></div>
      <nav aria-label="后台导航"><button v-for="(label, key) in tabs" :key="key" :class="{ current: tab === key }" :disabled="busy" @click="select(key)">{{ label }}</button></nav>
      <button class="logout" @click="logout">退出登录</button>
    </aside>
    <main class="workspace">
      <header class="row"><h1>{{ tabs[tab] }}</h1>
        <button v-if="tab === 'products'" class="primary" :disabled="busy" @click="editProduct()">新增零售商品</button>
        <button v-if="tab === 'users'" class="primary" @click="modal = { type: 'create', form: { phone: '', name: '', parentPhone: '', password: '' } }">添加用户</button>
      </header>
      <p v-if="notice" class="notice" :class="{ error: isError }" role="status">{{ notice }}</p>
      <Dashboard v-if="tab === 'dashboard'" :token="token" @unauthorized="logout" @navigate="select" />
      <section v-if="tab === 'products'" class="panel">
        <div class="filters"><button :disabled="busy" @click="run(refresh)">刷新</button>零售商品共 {{ products.length }} 款</div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>商品名称与简介</th><th>售价（产品券）</th>
              <th v-for="tier in tiers" :key="tier">{{ roleText[tier] }}佣金<small>自提 / 邮寄（元）</small></th>
              <th>操作</th></tr></thead>
            <tbody><tr v-for="product in products" :key="product.id">
              <td><b>{{ product.title }}</b><small>{{ product.description }}</small></td>
              <td>{{ number(product.cost) }}</td>
              <td v-for="tier in tiers" :key="tier">{{ number(product.rates[tier]) }} /
                {{ number(Math.max(0, product.rates[tier] - (tier === 'member' ? 0 : 1000))) }}</td>
              <td><button :disabled="busy" @click="editProduct(product)">编辑</button></td>
            </tr></tbody>
          </table>
        </div>
        <small>表中为各档累计佣金，实际按级差发放。邮寄时社区店、旗舰店档位各减 10 元，最低为 0，会员不变。</small>
      </section>
      <section v-if="tab === 'users'" class="panel">
        <form class="filters" @submit.prevent="run(refresh)">
          <input aria-label="搜索用户" v-model.trim="query" placeholder="搜索手机号或用户名"><button>搜索</button>
        </form>
        <div class="table-wrap">
          <table><thead><tr><th>用户</th><th>身份 / 上级</th><th>产品券</th><th>兑换券</th><th>余额</th><th>个人 / 团队业绩</th><th>操作</th></tr></thead>
            <tbody><tr v-for="user in users" :key="user.id">
              <td><b>{{ user.name }}</b><small>{{ user.phone }} · #{{ user.id }}</small></td>
              <td>{{ roleText[user.role] }}<small>{{ user.parent_id ? '上级 #' + user.parent_id : '无上级' }}</small></td>
              <td>{{ number(user.product) }}</td><td>{{ number(user.exchange) }}</td><td>{{ number(user.balance) }}</td>
              <td>{{ number(user.personal) }} / {{ number(user.team) }}</td>
              <td class="actions">
                <button @click="editUser(user)">编辑</button><button @click="userAction('credit', user)">发放产品券</button><button @click="userAction('redeem', user)">扣券提货</button>
                <button @click="userAction('withdrawals', user)">代提现</button><button @click="readLedger(user)">流水</button>
              </td>
            </tr></tbody>
          </table>
        </div>
        <p v-if="!users.length" class="empty">{{ busy ? '正在加载…' : '没有匹配的用户' }}</p>
      </section>
      <section v-if="tab === 'orders'" class="panel">
        <p class="totals">累计成交额 <strong>{{ number(totals.total) }}</strong> 产品券 · {{ totals.count }} 笔</p>
        <div class="filters"><label>提货方式 <select v-model="filter" :disabled="busy" @change="run(loadPage)">
          <option value="">全部订单</option><option value="mail">邮寄</option><option value="pickup">自提</option></select></label></div>
        <div class="table-wrap">
          <table><thead><tr><th>订单</th><th>买家</th><th>扣券</th><th>履约门店 / 地址</th><th>状态</th></tr></thead>
            <tbody><tr v-for="order in orders" :key="order.id">
              <td><b>{{ order.title }}</b><small>#{{ order.id }} · {{ date(order.created_at) }}</small></td>
              <td>{{ order.buyer_name }}<small>{{ order.buyer_phone }}</small></td><td>{{ number(order.cost) }}</td>
              <td>{{ order.method === 'pickup' ? '自提 · ' + order.store_name : '邮寄' }}
                <small v-if="order.store_phone">门店电话 {{ order.store_phone }}</small>
                <small v-if="order.address">{{ order.recipient }} · {{ order.phone }} · {{ order.address }}</small>
                <small v-if="order.logistics">{{ order.logistics }}</small>
              </td>
              <td><span class="state">已成单</span></td>
            </tr></tbody>
          </table>
        </div>
        <p v-if="!orders.length" class="empty">{{ busy ? '正在加载…' : '暂无订单' }}</p>
        <button v-if="more" class="load-more" :disabled="busy" @click="run(() => loadPage(true))">加载更多订单</button>
      </section>
      <section v-if="tab === 'withdrawals'" class="panel">
        <div class="filters"><label>提现筛选<select v-model="filter" :disabled="busy" @change="run(loadPage)">
          <option value="">全部提现</option><option value="pending">待确认</option><option value="paid">已确认</option><option value="rejected">已驳回</option></select></label></div>
        <div class="table-wrap">
          <table><thead><tr><th>用户</th><th>申请金额</th><th>手续费</th><th>净额</th><th>状态</th><th>操作</th></tr></thead>
            <tbody><tr v-for="record in withdrawals" :key="record.id">
              <td>{{ record.name }}<small>{{ record.phone }} · #{{ record.id }} · {{ date(record.created_at) }}</small></td>
              <td>{{ number(record.amount) }}</td><td>{{ number(record.fee) }}<small v-if="record.source === 'user'">6%</small></td><td>{{ number(record.net) }}</td>
              <td><span class="state">{{ record.source === 'admin' ? '管理员代提现' : withdrawalText[record.status] }}</span><small v-if="record.reason">{{ record.reason }}</small></td>
              <td class="actions" v-if="record.status === 'pending'">
                <button @click="confirmAction('确认这笔提现已处理？', '/withdrawals/' + record.id + '/review', { decision: 'paid' })">确认提现</button>
                <button @click="modal = { type: 'reject', record, form: { decision: 'reject', reason: '' } }">驳回</button>
              </td><td v-else></td>
            </tr></tbody>
          </table>
        </div>
        <p v-if="!withdrawals.length" class="empty">{{ busy ? '正在加载…' : '暂无提现' }}</p>
        <button v-if="more" class="load-more" :disabled="busy" @click="run(() => loadPage(true))">加载更多提现记录</button>
      </section>
      <DrawSettings v-if="tab === 'draw'" :token="token" @unauthorized="logout" />
    </main>
  </div>
  <div v-if="modal" class="overlay" @click.self="!busy && (modal = null)">
    <section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
      <div class="row"><h2 id="dialog-title">{{ actionText[modal.type] }}</h2><button aria-label="关闭" :disabled="busy" @click="modal = null">×</button></div>
      <p v-if="modal.user">{{ modal.user.name }} · {{ modal.user.phone }}</p>
      <p v-if="notice && isError" class="notice error" role="alert">{{ notice }}</p>
      <template v-if="modal.type === 'ledger'">
        <div class="filters"><button v-for="(label, key) in accountText" :key="key" :class="{ primary: ledgerAccount === key }" @click="readLedger(modal.user, key)">{{ label }}</button></div>
        <div class="row record" v-for="entry in ledger" :key="entry.id">
          <div>{{ entry.note }}<small>{{ date(entry.created_at) }}</small></div><strong>{{ entry.delta > 0 ? '+' : '' }}{{ number(entry.delta) }}</strong>
        </div>
        <p v-if="!ledger.length" class="empty">暂无流水</p>
      </template>
      <form v-else-if="modal.type === 'addProduct' || modal.type === 'editProduct'" @submit.prevent="saveProduct">
        <label>商品名称<input v-model.trim="modal.form.title" maxlength="80" required :disabled="busy"></label>
        <label>商品简介（可选）<textarea v-model.trim="modal.form.description" rows="3" maxlength="255" :disabled="busy"></textarea></label>
        <label>售价（产品券）<input v-model.trim="modal.form.cost" inputmode="decimal" required :disabled="busy"></label>
        <label v-for="tier in tiers" :key="tier">{{ roleText[tier] }}佣金（元）
          <input v-model.trim="modal.form.rates[tier]" inputmode="decimal" required :disabled="busy">
        </label>
        <small>按自提档位填写，会员 ≤ 社区店 ≤ 旗舰店 ≤ 售价。邮寄时两个门店档位各减 10 元，会员不变。</small>
        <ProductImages v-model="modal.pictures" :busy="busy" :original="modal.product?.id === 1" @process="run" />
        <button class="primary" :disabled="busy">{{ busy ? '处理中…' : '保存商品' }}</button>
      </form>
      <form v-else @submit.prevent="submit">
        <template v-if="modal.type === 'create'">
          <label>手机号<input v-model.trim="modal.form.phone" maxlength="11" required></label>
          <label>用户名<input v-model.trim="modal.form.name" maxlength="40" required></label>
          <label>上级手机号（首批用户可留空）<input v-model.trim="modal.form.parentPhone" maxlength="11"></label>
          <label>初始密码<input v-model="modal.form.password" type="password" minlength="6" autocomplete="new-password" required></label>
        </template>
        <template v-else-if="modal.type === 'edit'">
          <label>用户名<input v-model.trim="modal.form.name" maxlength="40" required></label>
          <label>手机号<input v-model.trim="modal.form.phone" inputmode="tel" maxlength="11" required></label>
          <label>新密码（留空保留原密码）<input v-model="modal.form.password" type="password" minlength="6" autocomplete="new-password"></label>
          <p>修改手机号或密码后，用户需要重新登录。</p>
        </template>
        <label v-else-if="modal.type === 'reject'">驳回原因<textarea v-model.trim="modal.form.reason" maxlength="255" required></textarea></label>
        <template v-else>
          <label>金额<input type="number" step="0.01" min="0.01" v-model="modal.form.amount" required></label>
          <label v-if="modal.type !== 'withdrawals'">备注（可选）<input v-model.trim="modal.form.note" maxlength="200"></label>
        </template>
        <button class="primary" :disabled="busy">确认提交</button>
      </form>
    </section>
  </div>
</template>
