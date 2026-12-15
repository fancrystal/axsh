<script setup>
import { computed, onMounted, ref } from 'vue'
import { api } from '../../shared/format.js'

const props = defineProps({ token: { type: String, required: true } })
const emit = defineEmits(['unauthorized'])
const labels = ['1 元', '2 元', '3 元', '4 元', '5 元', '6 元', '谢谢惠顾']
const values = ref([])
const busy = ref(false)
const message = ref('')
const error = ref(false)
const total = computed(() => values.value.reduce((sum, value) => sum + Math.round(Number(value) * 100), 0) / 100)

async function update(save) {
  if (busy.value) return
  message.value = ''
  busy.value = true
  try {
    const data = save ? { weights: values.value.map(value => Math.round(Number(value) * 100)) } : undefined
    const weights = await api('/admin/draw/settings', props.token, data)
    values.value = weights.map(value => value / 100)
    error.value = false
    if (save) message.value = '已保存。新购买的零售包使用新配置。'
  } catch (err) {
    if (err.status === 401) emit('unauthorized')
    error.value = true
    message.value = err.message
  } finally { busy.value = false }
}

onMounted(() => update(false))
</script>

<template>
  <section class="panel draw-settings">
    <h2>奖项权重</h2>
    <p>按奖项顺序从高到低填写，合计 100%。每批 30 次累计发放 60–100 元，单次实际概率受批次规则约束。</p>
    <form v-if="values.length" @submit.prevent="update(true)">
      <label v-for="(label, index) in labels" :key="label">{{ label }}
        <div class="weight"><input v-model="values[index]" type="number" min="0.01" max="99.99" step="0.01" required aria-describedby="weight-total"><span aria-hidden="true">%</span></div>
      </label>
      <p id="weight-total">合计 {{ total }}%</p>
      <button class="primary" :disabled="busy">保存权重</button>
    </form>
    <button v-else-if="error" @click="update(false)">重新加载</button>
    <p v-if="message" class="notice" :class="{ error }" role="status">{{ message }}</p>
  </section>
</template>

<style scoped>
.draw-settings > p { margin: 10px 0 15px; }
.draw-settings form { width: min(100%, 350px); }
.weight { display: flex; align-items: center; gap: 8px; }
.weight input { width: 100%; }
.draw-settings .notice { margin-top: 12px; }
</style>
