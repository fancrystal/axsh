<script setup>
import { onMounted, ref } from 'vue'
import DrawSettings from './DrawSettings.vue'
import Dashboard from './Dashboard.vue'
import { accountText, api, date, number, requestId, roleText, withdrawalText } from '../../shared/format.js'

const tabs = { dashboard: '经营大盘', users: '用户管理', orders: '订单管理', withdrawals: '提现管理', draw: '抽奖设置' }
const actionText = { create: '添加用户', edit: '编辑用户', credit: '发放产品券', redeem: '扣券提货', withdrawals: '管理员代提现',
  ledger: '账户流水', reject: '驳回提现' }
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
  orders.value = []
  withdrawals.value = []
}

async function refresh() {
  if (tab.value === 'draw' || tab.value === 'dashboard') return
  if (tab.value === 'users') users.value = await fetchApi(`/users?q=${encodeURIComponent(query.value)}`)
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
        <button v-if="tab === 'users'" class="primary" @click="modal = { type: 'create', form: { phone: '', name: '', parentPhone: '', password: '' } }">添加用户</button>
      </header>
      <p v-if="notice" class="notice" :class="{ error: isError }" role="status">{{ notice }}</p>
      <Dashboard v-if="tab === 'dashboard'" :token="token" @unauthorized="logout" @navigate="select" />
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
