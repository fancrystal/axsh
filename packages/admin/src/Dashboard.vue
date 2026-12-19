<script setup>
import { computed, onMounted, ref } from 'vue'
import { api, number, roleText } from '../../shared/format.js'

const props = defineProps({ token: { type: String, required: true } })
const emit = defineEmits(['unauthorized', 'navigate'])
const data = ref(null)
const error = ref('')
const busy = ref(false)
const period = ref(7)
const metric = ref('sales')
const metrics = { sales: '成交额', orders: '订单量', users: '新增用户' }
const productNames = { retail: '零售商品', flagship: roleText.flagship, community: roleText.community, upgrade: '社区店升级旗舰店' }
const count = value => Number(value || 0).toLocaleString('zh-CN')
const trend = computed(() => data.value?.trend.slice(-period.value) ?? [])
const max = computed(() => Math.max(1, ...trend.value.map(day => day[metric.value])))
const showValue = value => metric.value === 'sales' ? number(value) : count(value)
const totalInPeriod = computed(() => trend.value.reduce((total, day) => total + day[metric.value], 0))
const products = computed(() => Object.entries(data.value?.orders.kinds ?? {}).map(([key, item]) => ({ name: productNames[key], ...item })))
const roles = computed(() => Object.entries(roleText).map(([key, label]) => ({
  label, count: data.value?.users.roles[key] ?? 0
})))
const colors = ['#b9c7ae', '#6b987d', '#436f60', '#d4a45f']
const ring = computed(() => {
  const total = data.value?.users.count
  if (!total) return '#e8ede6'
  let angle = 0
  return 'conic-gradient(' + roles.value.map((item, index) => {
    const start = angle
    angle += item.count / total * 360
    return `${colors[index]} ${start}deg ${angle}deg`
  }).join(',') + ')'
})

async function refresh() {
  if (busy.value) return
  busy.value = true
  error.value = ''
  try { data.value = await api('/admin/dashboard', props.token) }
  catch (err) {
    if (err.status === 401) emit('unauthorized')
    else error.value = err.message
  } finally { busy.value = false }
}
onMounted(refresh)
</script>

<template>
  <div class="board">
    <div class="board-toolbar"><span>累计指标与近期趋势 · 北京时间</span><button :disabled="busy" @click="refresh">{{ busy ? '刷新中…' : '刷新数据' }}</button></div>
    <p v-if="error" class="notice error" role="alert">{{ error }}</p>
    <p v-if="busy && !data" class="panel empty" role="status">正在加载经营数据…</p>
    <template v-if="data">
      <div class="key-figures">
        <article><span>累计成交额</span><strong>{{ number(data.orders.total) }}</strong><small>产品券</small></article>
        <article><span>累计订单</span><strong>{{ count(data.orders.count) }}</strong><small>笔</small></article>
        <article><span>注册用户</span><strong>{{ count(data.users.count) }}</strong><small>人</small></article>
        <article><span>待确认提现</span><strong>{{ count(data.withdrawals.pendingCount) }}</strong><small>笔 · 净额 {{ number(data.withdrawals.pendingNet) }}</small></article>
      </div>
      <div class="charts">
        <section class="panel chart">
          <div class="chart-heading">
            <div><h2>经营趋势</h2><p>近 {{ period }} 天{{ metrics[metric] }} <b>{{ showValue(totalInPeriod) }}</b></p></div>
            <div class="switches">
              <button v-for="size in [7, 30]" :key="size" :aria-pressed="period === size" @click="period = size">{{ size }} 天</button>
            </div>
          </div>
          <div class="switches metric-switch">
            <button v-for="(label, key) in metrics" :key="key" :aria-pressed="metric === key" @click="metric = key">{{ label }}</button>
          </div>
          <div class="bars" :class="{ dense: period === 30 }" :aria-label="metrics[metric] + '每日明细'">
            <div v-for="day in trend" :key="day.day" class="bar-col" :title="day.day + ' · ' + showValue(day[metric])">
              <div class="bar-track"><span class="bar-fill" :style="{ height: day[metric] / max * 100 + '%' }"></span></div>
            </div>
          </div>
          <div class="chart-axis" :class="{ 'axis-week': period === 7 }">
            <time v-for="(day, index) in trend" v-show="period === 7 || [0, 7, 14, 21, 29].includes(index)"
              :key="day.day" :datetime="day.day">{{ day.day.slice(5) }}</time>
          </div>
          <p v-if="!totalInPeriod" class="chart-empty">该时段暂无{{ metrics[metric] }}</p>
        </section>
        <section class="panel chart">
          <h2>用户构成</h2>
          <div class="role-chart">
            <div class="ring" :style="{ background: ring }" aria-hidden="true"><span><b>{{ count(data.users.count) }}</b>注册用户</span></div>
            <dl><div v-for="(item, index) in roles" :key="item.label"><dt><i :style="{ background: colors[index] }"></i>{{ item.label }}</dt><dd>{{ count(item.count) }}</dd></div></dl>
          </div>
        </section>
        <section class="panel chart">
          <h2>商品成交</h2>
          <div class="product-stat" v-for="item in products" :key="item.name">
            <div><b>{{ item.name }}</b><span>{{ count(item.count) }} 笔 · {{ number(item.total) }} 产品券</span></div>
            <div class="product-track" aria-hidden="true"><span :style="{ width: (data.orders.total ? item.total / data.orders.total * 100 : 0) + '%' }"></span></div>
          </div>
        </section>
        <section class="panel chart">
          <h2>订单与提现</h2>
          <div class="tasks">
            <button @click="emit('navigate', 'orders', 'mail')">邮寄订单 <b>{{ count(data.orders.methods.mail) }}</b></button>
            <button @click="emit('navigate', 'orders', 'pickup')">自提订单 <b>{{ count(data.orders.methods.pickup) }}</b></button>
            <button @click="emit('navigate', 'withdrawals', 'pending')">待确认提现 <b>{{ count(data.withdrawals.pendingCount) }}</b></button>
          </div>
        </section>
      </div>
      <section class="panel chart accounts">
        <h2>资金与活动</h2>
        <dl>
          <div><dt>在账产品券</dt><dd>{{ number(data.wallet.product) }}</dd></div>
          <div><dt>在账兑换券</dt><dd>{{ number(data.wallet.exchange) }}</dd></div>
          <div><dt>可提现余额</dt><dd>{{ number(data.wallet.balance) }}</dd></div>
          <div><dt>累计发放佣金</dt><dd>{{ number(data.wallet.commission) }}</dd></div>
          <div><dt>已确认提现净额</dt><dd>{{ number(data.withdrawals.paidNet) }}</dd></div>
          <div><dt>抽奖次数 / 发放奖金</dt><dd>{{ count(data.draws) }} / {{ number(data.wallet.prizes) }} 元</dd></div>
        </dl>
      </section>
    </template>
  </div>
</template>

<style scoped>
.board-toolbar,.chart-heading,.product-stat>div:first-child,.role-chart dl>div{display:flex;justify-content:space-between;align-items:center;gap:10px}
.board-toolbar{margin-bottom:16px;color:var(--muted)}
.key-figures,.charts{display:grid;gap:14px;margin-bottom:14px}
.key-figures{grid-template-columns:repeat(4,minmax(0,1fr))}
.key-figures article{min-width:0;display:grid;gap:6px;background:#264c3c;color:#fff6e5;padding:15px;border:1px solid #345945;border-radius:14px}
.key-figures article:nth-child(even){background:#edf3e9;color:#254e3a;border-color:#dbe6d8}
.key-figures strong{font-size:clamp(20px,2.4vw,34px);font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
.key-figures small{color:inherit}
.charts{grid-template-columns:minmax(0,1.55fr) minmax(0,1fr)}
.chart{min-width:0}
.chart h2{font-size:17px}
.chart-heading{align-items:flex-start}
.chart-heading p,.chart-empty{margin-top:7px;color:var(--muted);font-size:12px}
.switches{display:flex;gap:4px;flex-wrap:wrap}
.switches button{font-size:12px;padding:4px 7px}
.switches [aria-pressed=true]{background:#e6f0e7;border-color:#a9c5ad}
.metric-switch{margin-top:10px}
.bars{height:125px;display:flex;gap:7px;margin-top:14px}
.bar-col{display:flex;flex-direction:column;justify-content:stretch;flex:1;min-width:0}
.bar-track{min-height:0;flex:1;display:flex;justify-content:center;align-items:flex-end;border-bottom:1px solid #dce6db;background:repeating-linear-gradient(to top,#f0f4ef 0 1px,transparent 1px 32px)}
.bar-fill{display:block;width:65%;max-width:28px;background:#53816a;border-radius:5px 5px 0 0}
.chart-axis{display:flex;justify-content:space-between;gap:2px;margin-top:4px;font-size:10px;color:var(--muted);white-space:nowrap}
.chart-axis.axis-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));text-align:center}
.dense{gap:2px}
.dense .bar-fill{width:83%}
.role-chart{display:flex;align-items:center;justify-content:space-around;flex-wrap:wrap;gap:14px;margin-top:18px}
.ring{width:130px;height:130px;border-radius:50%;display:grid;place-items:center}
.ring span{width:87px;height:87px;border-radius:50%;background:#fff;display:grid;place-content:center;text-align:center;color:var(--muted);font-size:12px}
.ring b{font-size:24px;color:#254e3a}
.role-chart dl{min-width:110px;margin:0}
.role-chart dt{display:flex;align-items:center;gap:7px}
.role-chart dd,.accounts dd{margin:0;font-weight:700}
.role-chart dl div{padding:5px 0}
.role-chart i{width:9px;height:9px;border-radius:50%}
.product-stat{margin-top:12px}
.product-stat span{color:var(--muted);font-size:12px}
.product-track{height:7px;border-radius:8px;background:#edf1eb;margin-top:6px;overflow:hidden}
.product-track span{height:100%;display:block;background:#69937d;border-radius:8px}
.tasks{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px}
.tasks button{display:flex;justify-content:space-between;text-align:left;gap:5px;background:#f4f7ef}
.accounts dl{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-bottom:1px}
.accounts dt{color:var(--muted);font-size:12px;margin-bottom:4px}
.accounts dd{font-size:18px;overflow-wrap:anywhere}
@media(max-width:900px){.key-figures{grid-template-columns:repeat(2,minmax(0,1fr))}.charts{grid-template-columns:minmax(0,1fr)}}
@media(max-width:450px){.accounts dl{grid-template-columns:repeat(2,1fr)}.bars{gap:2px}}
</style>
