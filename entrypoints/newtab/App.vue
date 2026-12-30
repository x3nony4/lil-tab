<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, ref } from 'vue'

type Theme = 'light' | 'dark'

const iconPaths = {
  search: ['M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z', 'm21 21-4.3-4.3'],
  settings: [
    'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.73l.15-.1a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z',
    'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  ],
  plus: ['M5 12h14', 'M12 5v14'],
  sun: [
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
    'M12 2v2',
    'M12 20v2',
    'M4.93 4.93l1.42 1.42',
    'M17.65 17.65l1.42 1.42',
    'M2 12h2',
    'M20 12h2',
    'M6.34 17.66l-1.41 1.41',
    'M19.07 4.93l-1.41 1.41',
  ],
  moon: ['M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z'],
  close: ['M18 6 6 18', 'm6 6 12 12'],
}

type IconName = keyof typeof iconPaths

function PrototypeIcon(props: { name: IconName }) {
  return h(
    'svg',
    {
      'viewBox': '0 0 24 24',
      'fill': 'none',
      'stroke': 'currentColor',
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    iconPaths[props.name].map(path => h('path', { d: path })),
  )
}

const dockItems = [
  {
    name: 'GitHub',
    letter: 'G',
    color: '#24292f',
    ink: '#ffffff',
  },
  {
    name: 'MDN',
    letter: 'M',
    color: '#1b5e8c',
    ink: '#ffffff',
  },
  {
    name: 'Figma',
    letter: 'F',
    color: '#f05a3a',
    ink: '#ffffff',
  },
  {
    name: '豆瓣',
    letter: '豆',
    color: '#2f7d4a',
    ink: '#ffffff',
  },
  {
    name: '少数派',
    letter: '少',
    color: '#b63e32',
    ink: '#ffffff',
  },
  {
    name: 'Bilibili',
    letter: 'B',
    color: '#e7839a',
    ink: '#3e1724',
  },
]

const engines = ['Bing', 'Google', '百度', 'DuckDuckGo']
const theme = ref<Theme>('light')
const now = ref(new Date())
const query = ref('')
const engine = ref('Bing')
const searchStatus = ref('')
const settingsOpen = ref(false)
const dockEnabled = ref(true)

let clockTimer: number | undefined

const dateText = computed(() => new Intl.DateTimeFormat('zh-CN', {
  month: 'long',
  day: 'numeric',
  weekday: 'long',
}).format(now.value))

const timeText = computed(() => new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
}).format(now.value))

const themeClass = computed(() => `theme-${theme.value}`)

function toggleTheme() {
  theme.value = theme.value === 'light'
    ? 'dark'
    : 'light'
}

function submitSearch() {
  const text = query.value.trim()
  searchStatus.value = text
    ? `原型：将使用 ${engine.value} 搜索“${text}”`
    : ''
}

function openSettings() {
  settingsOpen.value = true
}

function closeSettings() {
  settingsOpen.value = false
}

function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && settingsOpen.value) {
    closeSettings()
  }
}

onMounted(() => {
  theme.value = window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'dark'
    : 'light'
  clockTimer = window.setInterval(() => {
    now.value = new Date()
  }, 1000)
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => {
  if (clockTimer) {
    window.clearInterval(clockTimer)
  }
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="prototype-app" :class="themeClass">
    <main class="focus-stage">
      <section class="focus-content">
        <p class="date-line">
          {{ dateText }}
        </p>
        <time class="clock" :datetime="now.toISOString()">{{ timeText }}</time>
        <h1 class="brand">
          微页 - LilTab
        </h1>

        <form class="search-shell" @submit.prevent="submitSearch">
          <PrototypeIcon name="search" />
          <input
            v-model="query"
            type="search"
            aria-label="搜索"
            placeholder="搜索网页"
            autocomplete="off"
            spellcheck="false"
          >
          <select v-model="engine" aria-label="搜索引擎">
            <option v-for="item in engines" :key="item" :value="item">
              {{ item }}
            </option>
          </select>
        </form>
        <p class="search-status">
          {{ searchStatus }}
        </p>
      </section>
    </main>

    <div class="page-controls">
      <button class="icon-button" type="button" :aria-label="theme === 'light' ? '切换到深色模式' : '切换到浅色模式'" @click="toggleTheme">
        <PrototypeIcon :name="theme === 'light' ? 'moon' : 'sun'" />
      </button>
      <button class="icon-button" type="button" aria-label="打开设置" @click="openSettings">
        <PrototypeIcon name="settings" />
      </button>
    </div>

    <section v-if="dockEnabled" class="dock-bar" aria-label="Dock 栏">
      <div class="dock-items">
        <a v-for="item in dockItems" :key="item.name" class="dock-item" href="#">
          <span class="dock-mark" :style="{ backgroundColor: item.color, color: item.ink }">{{ item.letter }}</span>
          <span class="dock-name">{{ item.name }}</span>
        </a>
      </div>
      <span class="dock-divider" aria-hidden="true" />
      <button class="dock-item dock-add" type="button" aria-label="添加到 Dock">
        <span class="dock-mark"><PrototypeIcon name="plus" /></span>
        <span class="dock-name">添加</span>
      </button>
    </section>

    <Transition name="panel">
      <div v-if="settingsOpen" class="settings-backdrop" @click.self="closeSettings">
        <aside class="settings-panel" aria-label="设置">
          <header class="settings-header">
            <h2>设置</h2>
            <button class="icon-button" type="button" aria-label="关闭设置" @click="closeSettings">
              <PrototypeIcon name="close" />
            </button>
          </header>

          <section class="settings-section">
            <div class="setting-row">
              <div>
                <strong>启用 Dock 栏</strong>
                <span>仅影响当前浏览器</span>
              </div>
              <button
                class="toggle"
                type="button"
                role="switch"
                :aria-checked="dockEnabled"
                :class="{ checked: dockEnabled }"
                @click="dockEnabled = !dockEnabled"
              >
                <span />
              </button>
            </div>
          </section>

          <section class="settings-section">
            <div class="setting-row">
              <div>
                <strong>搜索引擎</strong>
                <span>默认使用 {{ engine }}</span>
              </div>
            </div>
            <select v-model="engine" class="settings-select" aria-label="默认搜索引擎">
              <option v-for="item in engines" :key="item" :value="item">
                {{ item }}
              </option>
            </select>
          </section>

          <section class="settings-section">
            <div class="setting-row">
              <div>
                <strong>跨设备同步</strong>
                <span>未连接 WebDAV</span>
              </div>
              <button class="text-button" type="button">
                配置
              </button>
            </div>
          </section>
        </aside>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.prototype-app {
  --canvas: #f5f7f2;
  --ink: #152019;
  --muted: #5c6b61;
  --accent: #d65a3a;
  --panel: rgba(255, 255, 255, 0.94);
  --surface: rgba(255, 255, 255, 0.82);
  --soft: rgba(21, 32, 25, 0.06);
  --line: rgba(21, 32, 25, 0.13);
  --shadow: 0 18px 55px rgba(21, 32, 25, 0.12);
  min-height: 100vh;
  background: var(--canvas);
  color: var(--ink);
  transition: background-color 180ms ease, color 180ms ease;
}

.prototype-app.theme-dark {
  --canvas: #101713;
  --ink: #edf4ed;
  --muted: #9aaba0;
  --accent: #ff7b5b;
  --panel: rgba(22, 33, 27, 0.96);
  --surface: rgba(28, 41, 34, 0.9);
  --soft: rgba(237, 244, 237, 0.07);
  --line: rgba(237, 244, 237, 0.13);
  --shadow: 0 18px 55px rgba(0, 0, 0, 0.34);
}

button,
input,
select {
  font: inherit;
}

button,
a,
select {
  -webkit-tap-highlight-color: transparent;
}

button:focus-visible,
a:focus-visible,
select:focus-visible,
input:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 3px;
}

.focus-stage {
  display: grid;
  min-height: 100vh;
  padding: 72px 24px 190px;
  place-items: center;
}

.focus-content {
  width: min(100%, 760px);
  text-align: center;
}

.date-line {
  margin: 0 0 12px;
  color: var(--muted);
  font-size: 0.88rem;
  font-weight: 600;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.clock {
  display: block;
  font-size: 5.8rem;
  font-weight: 650;
  letter-spacing: -0.06em;
  line-height: 0.95;
}

.brand {
  margin: 18px 0 34px;
  color: var(--muted);
  font-size: 0.95rem;
  font-weight: 500;
}

.page-controls {
  position: fixed;
  z-index: 2;
  top: 24px;
  right: 24px;
  display: flex;
  gap: 8px;
}

.icon-button {
  display: grid;
  width: 40px;
  height: 40px;
  padding: 0;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  color: var(--ink);
  cursor: pointer;
}

.icon-button:hover {
  background: var(--soft);
}

.icon-button svg,
.search-shell svg,
.dock-mark svg {
  width: 19px;
  height: 19px;
}

.search-shell {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 58px;
  padding: 0 12px 0 18px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--surface);
  box-shadow: var(--shadow);
  text-align: left;
}

.search-shell:focus-within {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in oklab, var(--accent) 18%, transparent), var(--shadow);
}

.search-shell > svg {
  flex: none;
  color: var(--muted);
}

.search-shell input {
  min-width: 0;
  flex: 1;
  border: 0;
  outline: 0;
  background: transparent;
  color: var(--ink);
  font-size: 1rem;
}

.search-shell input::placeholder {
  color: var(--muted);
  opacity: 0.8;
}

.search-shell input::-webkit-search-cancel-button {
  display: none;
}

.search-shell select,
.settings-select {
  max-width: 116px;
  height: 38px;
  padding: 0 26px 0 10px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--canvas);
  color: var(--ink);
  cursor: pointer;
}

.search-status {
  min-height: 22px;
  margin: 10px 4px 0;
  overflow: hidden;
  color: var(--muted);
  font-size: 0.8rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dock-bar {
  position: fixed;
  z-index: 3;
  bottom: 28px;
  left: 50%;
  display: flex;
  max-width: min(calc(100% - 48px), 920px);
  align-items: stretch;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 18px;
  background: color-mix(in oklab, var(--panel) 86%, transparent);
  box-shadow: 0 18px 48px rgba(21, 32, 25, 0.14);
  backdrop-filter: blur(18px);
  transform: translateX(-50%);
}

.dock-items {
  display: flex;
  min-width: 0;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
}

.dock-items::-webkit-scrollbar {
  display: none;
}

.dock-divider {
  width: 1px;
  flex: none;
  align-self: stretch;
  margin: 5px 1px;
  background: var(--line);
}

.dock-item {
  display: flex;
  width: 84px;
  flex: 0 0 84px;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 10px 8px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ink);
  text-decoration: none;
  cursor: pointer;
}

.dock-item:hover {
  background: var(--soft);
}

.dock-mark {
  display: grid;
  width: 48px;
  height: 48px;
  place-items: center;
  border: 1px solid var(--line);
  border-radius: 8px;
  font-size: 1.05rem;
  font-weight: 700;
}

.dock-add .dock-mark {
  border-style: dashed;
  background: var(--surface);
  color: var(--muted);
}

.dock-name {
  max-width: 100%;
  overflow: hidden;
  color: var(--muted);
  font-size: 0.76rem;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.settings-backdrop {
  position: fixed;
  z-index: 10;
  inset: 0;
  display: flex;
  justify-content: flex-end;
  background: rgba(8, 13, 10, 0.35);
}

.settings-panel {
  width: min(100%, 400px);
  height: 100%;
  padding: 22px;
  overflow-y: auto;
  border-left: 1px solid var(--line);
  background: var(--panel);
  box-shadow: var(--shadow);
}

.settings-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 26px;
}

.settings-header h2 {
  margin: 0;
  font-size: 1.2rem;
}

.settings-section {
  padding: 18px 0;
  border-top: 1px solid var(--line);
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.setting-row strong,
.setting-row span {
  display: block;
}

.setting-row strong {
  font-size: 0.92rem;
}

.setting-row span {
  margin-top: 4px;
  color: var(--muted);
  font-size: 0.76rem;
}

.toggle {
  width: 42px;
  height: 24px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: var(--soft);
  cursor: pointer;
}

.toggle span {
  display: block;
  width: 16px;
  height: 16px;
  margin: 0;
  border-radius: 50%;
  background: var(--muted);
  transition: transform 150ms ease, background-color 150ms ease;
}

.toggle.checked {
  border-color: var(--accent);
  background: color-mix(in oklab, var(--accent) 22%, transparent);
}

.toggle.checked span {
  background: var(--accent);
  transform: translateX(18px);
}

.settings-select {
  width: 100%;
  max-width: none;
  margin-top: 14px;
}

.text-button {
  border: 0;
  background: transparent;
  color: var(--accent);
  font-size: 0.84rem;
  font-weight: 650;
  cursor: pointer;
}

.panel-enter-active,
.panel-leave-active {
  transition: opacity 160ms ease;
}

.panel-enter-active .settings-panel,
.panel-leave-active .settings-panel {
  transition: transform 180ms ease;
}

.panel-enter-from,
.panel-leave-to {
  opacity: 0;
}

.panel-enter-from .settings-panel,
.panel-leave-to .settings-panel {
  transform: translateX(24px);
}

@media (max-width: 780px) {
  .clock {
    font-size: 4.2rem;
  }

  .focus-stage {
    padding-bottom: 170px;
  }

  .dock-bar {
    bottom: 16px;
  }

  .dock-item {
    width: 76px;
    flex-basis: 76px;
  }
}

@media (max-width: 520px) {
  .page-controls {
    top: 16px;
    right: 16px;
  }

  .clock {
    font-size: 3.6rem;
  }

  .search-shell {
    gap: 8px;
    padding-left: 12px;
  }

  .search-shell select {
    max-width: 88px;
    padding-right: 18px;
  }

  .dock-bar {
    max-width: calc(100% - 24px);
    padding-inline: 8px;
  }
}
</style>
