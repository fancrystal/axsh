<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue'
import DrawCard from './DrawCard.vue'
import { api, accountText, date, number, requestId, roleText, withdrawalText } from '../../shared/format.js'

const navigation = [{ id: 'home', label: '首页', icon: '⌂' }, { id: 'team', label: '团队', icon: '♧' },
  { id: 'orders', label: '订单', icon: '▤' }, { id: 'me', label: '我的', icon: '◉' }]
const descriptions = { flagship: '社区服务 · 门店经营', community: '首次配货 · 门店经营' }
const thumbnail = item => item.kind === 'retail' && (item.id === 1 ? '/essentials.webp' : item.images?.[0])
const nativeApp = typeof window.AxshNative?.postMessage === 'function'
const referrals = new URLSearchParams(window.location.search).getAll('ref')
const referralPhone = referrals.length === 1 && /^1\d{10}$/.test(referrals[0]) ? referrals[0] : ''
const token = ref(localStorage.getItem('axsh-user') || '')
const invited = !token.value && Boolean(referralPhone)
const tab = ref(invited ? 'me' : 'home')
const products = ref([])
const me = ref(null)
const team = ref(null)
const orders = ref([])
const moreOrders = ref(false)
const withdrawals = ref([])
const entries = ref([])
const moreRedemptions = ref(false)
const dialog = ref(null)
const pendingItem = ref(null)
const authMode = ref(invited ? 'register' : 'login')
const auth = ref({ phone: '', name: '', parentPhone: invited ? referralPhone : '', password: '' })
const busy = ref(false)
const message = ref('')
const error = ref(false)
const notice = ref(null)

const displayedProducts = computed(() => {
  if (me.value?.role !== 'flagship') return products.value
  const currentStore = products.value.find(product => product.kind === 'flagship')
  return products.value.map(product => product.kind === 'community'
    ? { ...product, title: '社区店升级旗舰店', cost: product.cost - currentStore.cost } : product)
})
const productKey = item => item.kind === 'retail' ? 'retail-' + item.id : item.kind
const canOrder = item => item.kind === 'retail' || (me.value?.role !== 'community' &&
  !(item.kind === 'flagship' && me.value?.role === 'flagship'))
const send = (path, body) => api(path, token.value, body)
const snapshot = async () => { me.value = await send('/me') }

async function run(action) {
  if (busy.value) return
  busy.value = true
  message.value = ''
  error.value = false
  try { await action() }
  catch (err) {
    if (err.status === 401 && token.value) logout()
    await tell(err.message, true)
  } finally { busy.value = false }
}

async function tell(text, isError = false) {
  error.value = isError
  message.value = text
  await nextTick()
  if (isError) notice.value?.focus()
}

function logout() {
  localStorage.removeItem('axsh-user')
  token.value = ''
  me.value = null
  orders.value = []
  team.value = null
  withdrawals.value = []
  dialog.value = null
  pendingItem.value = null
  authMode.value = 'login'
  auth.value = { phone: '', name: '', parentPhone: '', password: '' }
  tab.value = 'me'
}

async function select(page) {
  if (busy.value) return
  dialog.value = null
  tab.value = page
  window.scrollTo(0, 0)
  if (!token.value) return
  await run(async () => {
    if (page === 'home' || page === 'team' || page === 'me') await snapshot()
    if (page === 'team') team.value = await send('/team')
    if (page === 'orders') await loadOrders()
  })
}

function setAuthMode(mode) {
  if (authMode.value === mode || busy.value) return
  authMode.value = mode
  auth.value.password = ''
  message.value = ''
}

function openAccount() {
  if (!token.value) setAuthMode('login')
  return select('me')
}

async function loadOrders(append = false) {
  const next = await send(append && orders.value.length ? `/orders?before=${orders.value.at(-1).id}` : '/orders')
  orders.value = append ? [...orders.value, ...next] : next
  moreOrders.value = next.length === 50
}

async function signIn() {
  await run(async () => {
    const data = await api(authMode.value === 'login' ? '/login' : '/register', '', auth.value)
    token.value = data.token
    localStorage.setItem('axsh-user', data.token)
    auth.value.password = ''
    await snapshot()
    if (pendingItem.value) {
      const item = displayedProducts.value.find(entry => productKey(entry) === pendingItem.value)
      pendingItem.value = null
      tab.value = 'home'
      if (item && canOrder(item)) await checkout(item)
    } else if (tab.value === 'team') team.value = await send('/team')
    else if (tab.value === 'orders') await loadOrders()
  })
}

async function checkout(item) {
  if (!token.value) {
    dialog.value = null
    pendingItem.value = productKey(item)
    tab.value = 'me'
    return
  }
  const saved = item.kind === 'retail' ? await send('/orders/retail-mail-address') : null
  dialog.value = { type: 'buy', item, savedAddress: Boolean(saved),
    form: { sku: item.kind, expectedCost: item.cost,
      ...(item.kind === 'retail' ? { productId: item.id, productVersion: item.version } : {}),
      method: item.pickup ? 'pickup' : 'mail', recipient: saved?.recipient ?? '',
      phone: saved?.phone ?? '', address: saved?.address ?? '', requestId: requestId() } }
}

function openDetail(item) {
  if (item.kind !== 'retail' || busy.value) return
  dialog.value = { type: 'detail', item }
}

async function selectProduct(item) {
  if (!token.value) return checkout(item)
  await run(async () => {
    await snapshot()
    const current = displayedProducts.value.find(product => productKey(product) === productKey(item))
    if (!canOrder(current)) return tell('当前身份已开通该门店', true)
    await checkout(current)
  })
}

async function placeOrder() {
  await run(async () => {
    const { recipient, phone, address, ...order } = dialog.value.form
    try {
      await send('/orders', order.method === 'pickup' ? order : dialog.value.form)
    } catch (err) {
      if (order.sku === 'retail' && err.status === 409) {
        products.value = await api('/products')
        const latest = products.value.find(item => productKey(item) === productKey(dialog.value.item))
        if (latest?.version !== order.productVersion) {
          dialog.value = null
          return tell('商品已更新，请核对后重新选购', true)
        }
      }
      throw err
    }
    dialog.value = null
    tab.value = 'orders'
    await tell('订单已提交')
    await Promise.all([snapshot(), loadOrders()])
  })
}

async function loadTeam(parentId) {
  await run(async () => { team.value = await send(parentId ? `/team?parent=${parentId}` : '/team') })
}

async function copyPhone() {
  try {
    await navigator.clipboard.writeText(me.value.phone)
    await tell('已复制推荐手机号')
  } catch { await tell(`推荐手机号：${me.value.phone}`) }
}

function nativeBack(event) {
  if (dialog.value) {
    event.preventDefault()
    if (!busy.value) dialog.value = null
  } else if (tab.value !== 'home') {
    event.preventDefault()
    select('home')
  }
}

function postNative(type, phone) {
  window.AxshNative?.postMessage(JSON.stringify({ type, phone }))
}

function acceptNativeReferral(event) {
  if (token.value || typeof event.detail !== 'string' || !/^1\d{10}$/.test(event.detail)) return
  event.preventDefault()
  authMode.value = 'register'
  auth.value.parentPhone = event.detail
  tab.value = 'me'
}

async function viewLedger(account) {
  await run(async () => {
    entries.value = await send(`/ledger/${account}`)
    dialog.value = { type: 'ledger', account }
  })
}

async function readRedemptions(append = false) {
  const next = await send(append && entries.value.length ? `/redemptions?before=${entries.value.at(-1).id}` : '/redemptions')
  entries.value = append ? [...entries.value, ...next] : next
  moreRedemptions.value = next.length === 50
  dialog.value = { type: 'redemptions' }
}

async function openWithdrawals() {
  await run(async () => {
    withdrawals.value = await send('/withdrawals')
    dialog.value = { type: 'withdraw', form: { amount: '', requestId: requestId() } }
  })
}

async function submitAccount() {
  await run(async () => {
    const view = dialog.value
    if (view.type === 'withdraw' && !window.confirm(`申请提现 ${view.form.amount}，手续费 6%，确认提交吗？`)) return
    if (view.type === 'convert' && Number(view.form.amount) * 100 > me.value.balance) throw new Error('可用余额不足')
    await send(view.type === 'withdraw' ? '/withdrawals' : view.type === 'convert' ? '/balance-to-product' : '/transfer', view.form)
    if (view.type === 'withdraw') {
      withdrawals.value = await send('/withdrawals')
      dialog.value.form = { amount: '', requestId: requestId() }
    } else dialog.value = null
    await snapshot()
    await tell(view.type === 'withdraw' ? '提现申请已提交' : view.type === 'convert' ? '余额已转为产品券' : '转赠成功')
  })
}

onMounted(() => {
  if (nativeApp) {
    window.addEventListener('axsh-native-back', nativeBack)
    window.addEventListener('axsh-native-referral', acceptNativeReferral)
  }
  run(async () => {
    products.value = await api('/products')
    if (token.value) await snapshot()
  })
})
onUnmounted(() => {
  window.removeEventListener('axsh-native-back', nativeBack)
  window.removeEventListener('axsh-native-referral', acceptNativeReferral)
})
</script>

<template>
  <div class="phone-shell">
    <header class="top"><span class="brand-mark">臻</span><span class="brand">臻选生活<small>福利商城</small></span>
      <div class="top-actions">
        <a v-if="!nativeApp && tab === 'home'" class="app-download" href="/download">下载 App</a>
        <button class="top-account" :disabled="busy" @click="openAccount">{{ me ? roleText[me.role] : '登录' }}</button>
      </div>
    </header>
    <main class="content">
      <template v-if="tab === 'home'">
        <section class="hero">
          <img src="/essentials.webp" alt="清洁与家居日用品">
          <div><span class="hero-kicker">臻选生活日用品</span><h1>好物福利</h1><p>用产品券选购生活好物</p></div>
        </section>
        <div class="section-heading"><h2>商城商品</h2><span>{{ displayedProducts.length }} 款</span></div>
        <div class="product-list">
          <article class="product" :class="{ 'product-clickable': item.kind === 'retail' }" v-for="item in displayedProducts" :key="productKey(item)" @click="openDetail(item)">
            <div class="product-picture" :class="item.kind"><img v-if="thumbnail(item)" :src="thumbnail(item)" alt=""><span v-else>{{ item.kind === 'retail' ? Array.from(item.title)[0] : roleText[item.kind][0] }}</span></div>
            <div class="product-info"><h3>{{ item.title }}</h3><p v-if="item.description || descriptions[item.kind]">{{ item.description || descriptions[item.kind] }}</p>
              <p class="price"><strong>{{ number(item.cost) }}</strong> 产品券<span v-if="item.kind === 'retail'" class="detail-hint">查看详情 ›</span></p>
            </div>
            <button class="buy" :disabled="busy || !canOrder(item)" @click.stop="selectProduct(item)">{{ canOrder(item) ? '选购' : '已开通' }}</button>
          </article>
          <p v-if="!displayedProducts.length" class="empty">{{ busy ? '正在加载商品…' : '暂时无法读取商品' }}</p>
        </div>
      </template>

      <template v-if="tab === 'team' && me && team">
        <h1 class="page-title">我的团队</h1>
        <div class="metrics">
          <div><small>个人业绩</small><strong>{{ number(team.personal) }}</strong></div>
          <div><small>团队业绩</small><strong>{{ number(team.team) }}</strong></div>
          <div><small>团队人数</small><strong>{{ team.teamCount }}</strong></div>
          <div><small>直属人数</small><strong>{{ team.directCount }}</strong></div>
        </div>
        <section class="panel" v-if="me.role !== 'guest'">
          <h2>推荐手机号</h2><div class="row"><strong>{{ me.phone }}</strong><button class="secondary" @click="copyPhone">复制手机号</button></div>
          <button v-if="nativeApp" class="secondary native-referral" @click="postNative('referral', me.phone)">推广二维码</button>
        </section>
        <section class="panel" v-else><h2>推荐手机号</h2><p>购买商品并开通身份后即可推广。</p></section>
        <section class="panel"><div class="row"><h2>{{ team.parent.id === me.id ? '直属成员' : team.parent.name + ' 的直属成员' }}</h2>
          <button v-if="team.parent.id !== me.id" class="secondary" @click="loadTeam(team.parent.parentId)">返回上一级</button></div>
          <button class="member" v-for="member in team.members" :key="member.id" @click="loadTeam(member.id)">
            <span><b>{{ member.name }}</b> <small>{{ roleText[member.role] }}</small><small>个人 {{ number(member.personal) }} · 团队 {{ number(member.team) }}</small></span><span aria-hidden="true">›</span>
          </button>
          <p class="empty" v-if="!team.members.length">暂无直属成员</p>
        </section>
      </template>
      <template v-if="tab === 'orders' && me">
        <h1 class="page-title">我的订单</h1>
        <article class="panel order" v-for="order in orders" :key="order.id">
          <div class="row"><small>订单 #{{ order.id }} · {{ date(order.created_at) }}</small><b>已成单</b></div>
          <h2>{{ order.title }}</h2>
          <div class="row"><span>{{ order.method === 'pickup' ? '自提 · ' + order.store_name : '邮寄' }}</span><strong>{{ number(order.cost) }} 产品券</strong></div>
          <p v-if="order.store_phone">自提联系电话 {{ order.store_phone }}</p>
          <p v-if="order.address">{{ order.recipient }} · {{ order.phone }} · {{ order.address }}</p>
          <p v-if="order.logistics">{{ order.logistics }}</p>
        </article>
        <p v-if="!orders.length" class="empty">{{ busy ? '正在加载订单…' : '暂无订单' }}</p>
        <button v-if="moreOrders" class="secondary" :disabled="busy" @click="run(() => loadOrders(true))">加载更多订单</button>
      </template>

      <template v-if="tab === 'me' && me">
        <h1 class="page-title">我的账户</h1>
        <section class="profile">
          <div class="row identity"><span class="avatar">{{ me.name.slice(0, 1) }}</span><div><h2>{{ me.name }}</h2><small>用户 ID {{ me.id }}</small></div><span class="badge">{{ roleText[me.role] }}</span></div>
          <div class="wallet">
            <button v-for="(label, key) in accountText" :key="key" @click="viewLedger(key)"><strong>{{ number(me[key]) }}</strong><small>{{ label }}</small></button>
          </div>
          <button class="primary withdraw-button" @click="openWithdrawals">提现</button>
        </section>
        <section class="panel links">
          <button @click="dialog = { type: 'convert', form: { amount: '', requestId: requestId() } }">余额转产品券 <span aria-hidden="true">›</span></button>
          <button @click="dialog = { type: 'transfer', form: { amount: '', phone: '', password: '', requestId: requestId() } }">产品券转赠 <span aria-hidden="true">›</span></button>
          <button @click="run(readRedemptions)">提货记录 <span aria-hidden="true">›</span></button>
          <button @click="select('orders')">商城订单 <span aria-hidden="true">›</span></button>
          <button @click="logout">退出登录 <span aria-hidden="true">›</span></button>
        </section>
        <DrawCard :token="token" @awarded="run(snapshot)" @unauthorized="logout" />
      </template>

      <section v-if="tab !== 'home' && !me" class="panel signin">
        <h1>{{ authMode === 'login' ? '登录臻选生活' : '注册新账号' }}</h1>
        <form @submit.prevent="signIn">
          <label>手机号<input v-model.trim="auth.phone" maxlength="11" inputmode="tel" autocomplete="username" required></label>
          <label v-if="authMode === 'register'">昵称<input v-model.trim="auth.name" maxlength="40" required></label>
          <label v-if="authMode === 'register'">上级手机号<input v-model.trim="auth.parentPhone" maxlength="11" inputmode="tel" required></label>
          <button v-if="nativeApp && authMode === 'register'" type="button" class="secondary" @click="postNative('scan')">扫码填写上级</button>
          <label>密码<input v-model="auth.password" type="password" :minlength="authMode === 'register' ? 6 : undefined" :autocomplete="authMode === 'login' ? 'current-password' : 'new-password'" required></label>
          <button class="primary" :disabled="busy">{{ authMode === 'login' ? '登录' : '注册' }}</button>
          <button type="button" class="text-button" :disabled="busy" @click="setAuthMode(authMode === 'login' ? 'register' : 'login')">{{ authMode === 'login' ? '注册账号' : '返回登录' }}</button>
        </form>
      </section>
    </main>

    <nav class="nav" aria-label="商城导航">
      <button v-for="page in navigation" :key="page.id" :class="{ active: tab === page.id }" :aria-current="tab === page.id ? 'page' : undefined" :disabled="busy" @click="select(page.id)">
        <span aria-hidden="true">{{ page.icon }}</span><strong>{{ page.label }}</strong>
      </button>
    </nav>

    <div v-if="dialog" class="overlay" @click.self="!busy && (dialog = null)">
      <section class="sheet" :class="{ 'detail-sheet': dialog.type === 'detail' }" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
        <div class="row sheet-header">
          <h2 id="sheet-title">{{ dialog.type === 'detail' ? dialog.item.title : dialog.type === 'buy' ? '确认订单' : dialog.type === 'ledger' ? accountText[dialog.account] + '明细' : dialog.type === 'redemptions' ? '提货记录' : dialog.type === 'withdraw' ? '提现' : dialog.type === 'convert' ? '余额转产品券' : '产品券转赠' }}</h2>
          <button class="close" aria-label="关闭" :disabled="busy" @click="dialog = null">×</button>
        </div>
        <div v-if="dialog.type === 'detail'" class="detail-body">
          <p v-if="dialog.item.description" class="detail-desc">{{ dialog.item.description }}</p>
          <p class="detail-desc">支持到店自提或邮寄</p>
          <div v-if="dialog.item.images?.length" class="detail-gallery">
            <img v-for="(url, idx) in dialog.item.images" :key="idx" :src="url" :alt="dialog.item.title + ' 详情图 ' + (idx + 1)" :loading="idx === 0 ? 'eager' : 'lazy'">
          </div>
          <div class="row detail-footer">
            <p class="price"><strong>{{ number(dialog.item.cost) }}</strong> 产品券</p>
            <button class="primary" :disabled="busy || !canOrder(dialog.item)" @click="selectProduct(dialog.item)">{{ canOrder(dialog.item) ? '立即选购' : '已开通' }}</button>
          </div>
        </div>
        <form v-else-if="dialog.type === 'buy'" @submit.prevent="placeOrder">
          <div class="row order-total"><strong>{{ dialog.item.title }}</strong><b>{{ number(dialog.item.cost) }} 产品券</b></div>
          <fieldset v-if="dialog.item.pickup"><legend>提货方式</legend>
            <label class="choice"><input type="radio" v-model="dialog.form.method" value="pickup">到店自提</label>
            <label class="choice"><input type="radio" v-model="dialog.form.method" value="mail">邮寄</label>
          </fieldset>
          <template v-if="dialog.form.method === 'mail'">
            <p v-if="dialog.savedAddress" class="form-help">已填入上次零售商品邮寄信息，可直接修改。</p>
            <label>收货人<input v-model.trim="dialog.form.recipient" maxlength="80" required></label>
            <label>联系电话<input v-model.trim="dialog.form.phone" inputmode="tel" maxlength="11" required></label>
            <label>详细地址<textarea v-model.trim="dialog.form.address" maxlength="255" rows="2" required></textarea></label>
          </template>
          <p class="form-help">下单后提货方式不可修改。</p>
          <button class="primary" :disabled="busy">确认扣券下单</button>
        </form>
        <template v-else-if="dialog.type === 'ledger' || dialog.type === 'redemptions'">
          <div class="entry row" v-for="entry in entries" :key="entry.id">
            <div><b>{{ entry.note }}</b><small>{{ date(entry.created_at) }}</small></div><strong>{{ entry.delta > 0 ? '+' : '' }}{{ number(entry.delta) }}</strong>
          </div>
          <p v-if="!entries.length" class="empty">{{ dialog.type === 'redemptions' ? '暂无提货记录' : '暂无流水' }}</p>
          <button v-if="dialog.type === 'redemptions' && moreRedemptions" class="secondary" :disabled="busy" @click="run(() => readRedemptions(true))">加载更多</button>
        </template>
        <template v-else>
          <form @submit.prevent="submitAccount">
            <template v-if="dialog.type === 'transfer'">
              <label>对方手机号<input v-model.trim="dialog.form.phone" inputmode="tel" maxlength="11" required></label>
              <label>登录密码<input v-model="dialog.form.password" type="password" required></label>
            </template>
            <label>{{ dialog.type === 'withdraw' ? '申请金额' : dialog.type === 'convert' ? '转换金额' : '转赠产品券' }}<input type="number" inputmode="decimal" :min="dialog.type === 'withdraw' ? 80 : 0.01" step="0.01" v-model="dialog.form.amount" required></label>
            <p v-if="dialog.type === 'withdraw'" class="form-help">可用余额 {{ number(me.balance) }} · 最低 80 · 手续费 6%</p>
            <p v-if="dialog.type === 'convert'" class="form-help">可用余额 {{ number(me.balance) }} · 按 1∶1 转为产品券，转换后不能转回余额</p>
            <button class="primary" :disabled="busy">{{ dialog.type === 'withdraw' ? '提交提现申请' : dialog.type === 'convert' ? '确认转换' : '确认转赠' }}</button>
          </form>
          <template v-if="dialog.type === 'withdraw'">
            <h3 class="list-title">提现记录</h3>
            <div class="entry" v-for="record in withdrawals" :key="record.id">
              <div class="row"><b>{{ record.source === 'admin' ? '管理员代提现' : withdrawalText[record.status] }}</b><small>{{ date(record.created_at) }}</small></div>
              <p>申请 {{ number(record.amount) }} · 手续费 {{ number(record.fee) }}{{ record.source === 'user' ? '（6%）' : '' }} · 净额 {{ number(record.net) }}</p>
              <p v-if="record.reason">{{ record.reason }}</p>
            </div>
            <p v-if="!withdrawals.length" class="empty">暂无提现记录</p>
          </template>
        </template>
      </section>
    </div>
    <div v-if="message" class="toast" :class="{ 'toast-error': error }" role="status" tabindex="-1" ref="notice">
      <span>{{ message }}</span><button aria-label="关闭提示" @click="message = ''">×</button>
    </div>
  </div>
</template>
