<script setup>
import { onUnmounted, ref } from 'vue'

const pictures = defineModel({ required: true })
defineProps({ busy: Boolean, original: Boolean })
const emit = defineEmits(['process'])
const picker = ref(null)
const replaceIndex = ref(-1)
const preview = ref(null)
const previewSrc = ref('')
const localUrls = new Set()

function release(picture) {
  if (localUrls.delete(picture.preview)) URL.revokeObjectURL(picture.preview)
}
onUnmounted(() => localUrls.forEach(url => URL.revokeObjectURL(url)))

function choose(index = -1) {
  replaceIndex.value = index
  picker.value.multiple = index < 0
  picker.value.click()
}

async function compress(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    throw new Error('请选择 JPG、PNG 或 WebP 图片')
  const image = new Image()
  image.src = URL.createObjectURL(file)
  try {
    await image.decode()
  } catch {
    throw new Error('无法读取图片，请检查文件是否完整')
  } finally {
    URL.revokeObjectURL(image.src)
  }
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  for (const size of [1920, 1440, 1080, 800]) {
    const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.88, 0.75]) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality))
      if (blob?.size && blob.size <= 900 * 1024) return blob
    }
  }
  throw new Error('图片压缩失败，请换用较小的图片')
}

function selected(event) {
  const files = Array.from(event.target.files)
  event.target.value = ''
  if (!files.length) return
  const index = replaceIndex.value
  emit('process', async () => {
    if (index < 0 && pictures.value.length + files.length > 10) throw new Error('最多添加 10 张详情图')
    const pending = []
    for (const file of files) {
      const jpeg = await compress(file)
      if (crypto.subtle) {
        const digest = await crypto.subtle.digest('SHA-256', await jpeg.arrayBuffer())
        const hash = Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
        if (pending.some(p => p.hash === hash) || pictures.value.some((p, i) =>
          i !== index && (p.hash === hash || p.url === '/api/product-images/' + hash)))
          throw new Error('详情图重复，请选择不同的图片')
        pending.push({ file: jpeg, hash })
      } else pending.push({ file: jpeg })
    }
    for (const picture of pending) {
      picture.preview = URL.createObjectURL(picture.file)
      localUrls.add(picture.preview)
    }
    if (index >= 0) release(pictures.value.splice(index, 1, pending[0])[0])
    else pictures.value.push(...pending)
  })
}

function move(index, direction) {
  const [picture] = pictures.value.splice(index, 1)
  pictures.value.splice(index + direction, 0, picture)
}

function inspect(picture) {
  previewSrc.value = picture.preview || picture.url
  preview.value.showModal()
}
</script>

<template>
  <section class="pictures">
    <div class="row">
      <strong>详情图片（{{ pictures.length }}/10）</strong>
      <input ref="picker" type="file" accept="image/jpeg,image/png,image/webp" hidden @change="selected">
      <button type="button" :disabled="busy || pictures.length >= 10" @click="choose()">添加图片</button>
    </div>
    <small>支持 JPG、PNG、WebP，保存时上传。{{ original ? '首页保留原封面。' : '首张图片作为首页封面。' }}</small>
    <div class="picture" v-for="(picture, i) in pictures" :key="picture.preview || picture.url">
      <button type="button" class="thumb" @click="inspect(picture)"><img :src="picture.preview || picture.url" :alt="'预览第 ' + (i+1) + ' 张'"></button>
      <div class="actions">
        <button type="button" :disabled="busy" @click="choose(i)">替换</button>
        <button type="button" :disabled="busy || !i" @click="move(i, -1)">上移</button>
        <button type="button" :disabled="busy || i === pictures.length - 1" @click="move(i, 1)">下移</button>
        <button type="button" :disabled="busy" @click="release(pictures.splice(i, 1)[0])">移除</button>
      </div>
    </div>
    <dialog ref="preview" aria-label="图片预览" @click="preview.close()">
      <button type="button">关闭预览</button>
      <img v-if="previewSrc" :src="previewSrc" alt="详情图预览">
    </dialog>
  </section>
</template>

<style scoped>
.picture { display:flex; align-items:center; gap:10px; margin-top:10px; }
.thumb { padding:0; overflow:hidden; flex:none; }
.thumb img { width:64px; height:64px; object-fit:cover; display:block; }
.actions { display:flex; flex-wrap:wrap; gap:4px; white-space:normal; }
.actions button { margin:0; padding:6px 9px; }
dialog { padding:8px; border:none; border-radius:12px; max-width:94vw; }
dialog::backdrop { background:#12251ed9; }
dialog img { display:block; max-height:78vh; max-width:100%; margin-top:8px; }
</style>
