<script setup>
import { nextTick, onMounted, onUnmounted, ref } from 'vue'
import { api, number, requestId } from '../../shared/format.js'

const props = defineProps({ token: { type: String, required: true } })
const emit = defineEmits(['awarded', 'unauthorized'])
const state = ref(null)
const busy = ref(false)
const history = ref(false)
const error = ref('')
const result = ref(null)
const spinning = ref(false)
const prizes = [100, 200, 300, 400, 500, 600, 0]
const sectorAngle = 360 / prizes.length
const restingAngle = -sectorAngle / 2
const angle = ref(restingAngle)
const spinTurns = 8
const spinDuration = 3700
const sectorColors = ['#ffe3a9', '#ffc3a3', '#ffe9b8', '#f7b39b', '#fff0bd', '#ffd0a8', '#e9edcc']
const sectors = prizes.map((amount, index) => {
  const radians = index * Math.PI * 2 / prizes.length
  return { amount, left: 50 + 32.5 * Math.sin(radians), top: 50 - 32.5 * Math.cos(radians) }
})
const wheelStyle = {
  '--wheel-start': `${-sectorAngle / 2}deg`,
  '--wheel-step': `${sectorAngle}deg`,
  '--wheel-colors': sectorColors.map((color, index) => `${color} ${sectorAngle * index}deg ${sectorAngle * (index + 1)}deg`).join(', ')
}
let pendingRequest = null
let refreshTimer
let refreshSequence = 0
let mounted = true

function prizeAngle(amount) {
  return prizes.indexOf(Number(amount)) * sectorAngle
}

function showError(err) {
  if (err.status === 401) emit('unauthorized')
  else error.value = err.message
}

async function refresh() {
  const sequence = ++refreshSequence
  clearTimeout(refreshTimer)
  try {
    const current = await api('/draw', props.token)
    if (sequence !== refreshSequence) return
    state.value = current
    if (result.value?.drawDay !== current.today) {
      const latest = current.records[0]
      result.value = latest?.draw_day === current.today ? { amount: latest.amount, drawDay: current.today } : null
      angle.value = result.value ? prizeAngle(result.value.amount) : restingAngle
    }
    refreshTimer = setTimeout(refreshOnFocus, current.refreshAfterMs)
    error.value = ''
  } catch (err) {
    if (sequence !== refreshSequence) return
    showError(err)
    if (err.status !== 401) refreshTimer = setTimeout(refreshOnFocus, 30000)
  }
}

async function draw() {
  if (busy.value || !state.value?.remaining || state.value.drawnToday) return
  busy.value = true
  error.value = ''
  try {
    pendingRequest ||= requestId()
    const drawn = await api('/draw', props.token, { requestId: pendingRequest })
    pendingRequest = null
    if (!mounted) return
    const target = prizeAngle(drawn.amount)
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      angle.value = target
    } else {
      spinning.value = true
      await nextTick()
      angle.value += 360 * spinTurns + (target - angle.value % 360 + 360) % 360
      await new Promise(resolve => setTimeout(resolve, spinDuration))
      if (!mounted) return
      spinning.value = false
    }
    result.value = drawn
    emit('awarded')
    await refresh()
  } catch (err) {
    if (err.status === 409) {
      pendingRequest = null
      await refresh()
    }
    showError(err)
  } finally { busy.value = false }
}

function refreshOnFocus() {
  if (document.hidden) return
  if (busy.value) {
    clearTimeout(refreshTimer)
    refreshTimer = setTimeout(refreshOnFocus, 300)
    return
  }
  refresh()
}

onMounted(() => {
  refresh()
  document.addEventListener('visibilitychange', refreshOnFocus)
})
onUnmounted(() => {
  mounted = false
  document.removeEventListener('visibilitychange', refreshOnFocus)
  clearTimeout(refreshTimer)
  refreshSequence += 1
})
</script>

<template>
  <section class="panel daily-draw">
    <header class="draw-header">
      <h2>每日抽奖</h2>
      <span v-if="state" class="draw-chances">剩余 <b>{{ state.remaining }}</b> 次</span>
    </header>
    <div class="draw-wheel" :style="wheelStyle" :aria-busy="busy">
      <div class="wheel-face" aria-hidden="true"></div>
      <ul class="wheel-sectors" aria-label="奖品">
        <li v-for="sector in sectors" :key="sector.amount" :style="{ left: sector.left + '%', top: sector.top + '%' }"
          :class="{ 'sector-selected': !busy && result && Number(result.amount) === sector.amount, 'sector-neutral': !sector.amount }">
          <template v-if="sector.amount"><b>{{ number(sector.amount) }}</b><small>元</small></template>
          <template v-else><b>谢谢</b><small>惠顾</small></template>
        </li>
      </ul>
      <div class="wheel-pointer" aria-hidden="true" :class="{ 'is-spinning': spinning }"
        :style="{ transform: 'rotate(' + angle + 'deg)', '--spin-duration': spinDuration + 'ms' }">
        <span class="wheel-needle"></span>
      </div>
      <button class="wheel-button" :disabled="busy || !state || state.drawnToday || !state.remaining" @click="draw">
        {{ spinning ? '转动中' : busy ? '抽取中' : !state ? '加载中' : state.drawnToday ? '今日已抽' : state.remaining ? '立即抽奖' : '暂无机会' }}
      </button>
    </div>
    <template v-if="state">
      <p v-if="result" class="draw-result" role="status">{{ result.amount ? '获得 ' + number(result.amount) + ' 元' : '谢谢惠顾' }}
        <span v-if="result.used === 30"> · 本批合计 {{ number(result.awarded) }} 元</span>
      </p>
      <div class="draw-stats">
        <div><span>累计中奖金额</span><strong>{{ number(state.awarded) }} 元</strong></div>
        <div v-if="state.active"><span>当前批次</span><strong>{{ state.active.used }}<small> / 30</small></strong></div>
      </div>
      <button v-if="state.records.length" class="text-button draw-history" :aria-expanded="history" @click="history = !history">
        {{ history ? '收起记录' : '抽奖记录' }}
      </button>
      <ul v-if="history" class="draw-records">
        <li v-for="item in state.records" :key="item.draw_day"><span>{{ item.draw_day }}</span>
          <b>{{ item.amount ? '+' + number(item.amount) + ' 元' : '谢谢惠顾' }}</b></li>
      </ul>
    </template>
    <button v-else-if="error" class="text-button" @click="refresh">重新加载</button>
    <p v-if="error" class="draw-error" role="alert">{{ error }}</p>
    <p class="draw-rule">每份零售包得 30 次机会，每天可抽一次。</p>
  </section>
</template>

<style scoped>
.daily-draw {
  padding: 16px;
  background: radial-gradient(ellipse at 50% 35%, #fff9df 4%, #ffede0 65%, #f9e0c8 100%);
  border-color: #efd2b5;
}
.draw-header { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.draw-header h2 { margin: 0; color: #333d2d; font-size: 20px; }
.draw-chances { padding: 5px 10px; background: #fff2d2; border: 1px solid #efd49e; border-radius: 20px; color: #744829; font-size: 12px; }
.draw-chances b { color: #983e28; }
.draw-wheel {
  position: relative;
  isolation: isolate;
  width: min(100%, 286px);
  aspect-ratio: 1;
  margin: 16px auto;
  border: 3px solid #f4bc70;
  border-radius: 50%;
  background: #fff6d6;
  box-shadow: 0 4px 0 #b96940, 0 10px 20px #8b492d26, inset 0 0 0 2px #fff8dd;
}
.wheel-face {
  position: absolute;
  inset: 3.4%;
  border: 1px solid #cf8d52;
  border-radius: 50%;
  background:
    repeating-conic-gradient(from var(--wheel-start), #9a593040 0deg .65deg, transparent .65deg var(--wheel-step)),
    conic-gradient(from var(--wheel-start), var(--wheel-colors));
  box-shadow: inset 0 0 16px #af663029;
}
.wheel-sectors { position: absolute; inset: 0; z-index: 3; list-style: none; padding: 0; margin: 0; pointer-events: none; }
.wheel-sectors li {
  position: absolute;
  width: 20%;
  transform: translate(-50%, -50%);
  display: grid;
  justify-items: center;
  align-content: center;
  min-height: 14%;
  border: 1px solid transparent;
  border-radius: 12px;
  color: #62341e;
  text-align: center;
}
.wheel-sectors b { font: 800 clamp(20px, 6vw, 26px) / 1 Georgia, serif; }
.wheel-sectors small { margin-top: 2px; font-size: clamp(10px, 3vw, 12px); font-weight: 650; }
.wheel-sectors .sector-neutral { color: #455231; }
.wheel-sectors .sector-neutral b { font-size: clamp(12px, 4vw, 15px); font-family: inherit; font-weight: 750; }
.wheel-sectors .sector-selected {
  border-color: #ac6732;
  background: #fffdf0;
  box-shadow: 0 2px 7px #9b573328;
}
.wheel-pointer { position: absolute; inset: 0; z-index: 2; pointer-events: none; }
.wheel-pointer.is-spinning { transition: transform var(--spin-duration) cubic-bezier(.15, .7, .14, 1); }
.wheel-pointer::after {
  position: absolute; content: ""; left: 50%; top: 9%; width: 4px; height: 41%;
  transform: translateX(-50%); background: linear-gradient(#a73a29, #b45c305e);
}
.wheel-needle {
  position: absolute;
  z-index: 1;
  top: 1%;
  left: 45%;
  width: 10%;
  height: 13%;
  clip-path: polygon(50% 0, 100% 79%, 69% 70%, 69% 100%, 31% 100%, 31% 70%, 0 79%);
  background: linear-gradient(90deg, #8e291d, #ed7245 48%, #a63620 52%, #c24a2f);
}
.wheel-button {
  position: absolute;
  z-index: 4;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  width: 30%;
  aspect-ratio: 1;
  border-radius: 50%;
  padding: 6px;
  border: 3px solid #ffebad;
  background: linear-gradient(155deg, #ff8d68, #cb4e32);
  color: #fffef4;
  text-shadow: 0 1px 1px #8e2d1b;
  box-shadow: 0 3px 0 #8e3c27, inset 0 0 0 1px #943d28, 0 5px 12px #9e482340;
  font-size: clamp(12px, 4vw, 16px);
  font-weight: 800;
}
.wheel-button:disabled { opacity: 1; background: linear-gradient(155deg, #b96547, #944028); cursor: default; }
.wheel-button:focus-visible { outline: 2px solid #275940; outline-offset: 4px; }
.draw-stats { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 12px; }
.draw-stats div { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; flex-wrap: wrap; padding: 8px; border-radius: 10px; background: #fffaf0; border: 1px solid #f2d6b7; }
.draw-stats strong { color: #28523d; font-size: 17px; overflow-wrap: anywhere; }
.draw-stats small { font-size: 12px; }
.draw-stats span { color: #605644; font-size: 12px; }
.draw-result { margin-bottom: 8px; text-align: center; font-weight: 750; color: #8c3d25; }
.draw-history { margin-top: 10px; }
.draw-records { list-style: none; margin: 10px 0 0; padding: 0; font-size: 13px; }
.draw-records li { display: flex; justify-content: space-between; gap: 8px; padding: 8px 0; border-top: 1px solid #ebcfb2; }
.draw-rule { margin-top: 10px; color: #5c4938; font-size: 12px; }
.draw-error { color: #87382f; }
@media (prefers-reduced-motion: reduce) {
  .wheel-pointer.is-spinning { transition: none; }
}
</style>
