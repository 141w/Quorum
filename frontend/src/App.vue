<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useI18n } from '@/i18n'
import { RouterView } from 'vue-router'

const isDark = ref(false)
const { t, toggleLocale, locale } = useI18n()

function toggleTheme() {
  isDark.value = !isDark.value
  document.documentElement.setAttribute('data-theme', isDark.value ? 'dark' : 'light')
  localStorage.setItem('quorum-theme', isDark.value ? 'dark' : 'light')
}

onMounted(() => {
  const saved = localStorage.getItem('quorum-theme')
  if (saved === 'dark') {
    isDark.value = true
    document.documentElement.setAttribute('data-theme', 'dark')
  }
})
</script>

<template>
  <div class="app">
    <header class="primary-nav">
      <div class="nav-inner">
        <router-link to="/" class="wordmark">
          <pre class="ascii-logo">Q U O R U M</pre>
        </router-link>
        <nav class="nav-links">
          <router-link to="/">{{ t('nav.home') }}</router-link>
          <span class="sep">·</span>
          <router-link to="/history">{{ t('nav.history') }}</router-link>
          <span class="sep">·</span>
          <router-link to="/stats">{{ t('nav.stats') }}</router-link>
          <span class="sep">·</span>
          <router-link to="/agents">{{ t('nav.agents') }}</router-link>
          <span class="sep">·</span>
          <router-link to="/settings">{{ t('nav.settings') }}</router-link>
          <span class="sep">·</span>
          <router-link to="/docs">{{ t('nav.docs') }}</router-link>
          <span class="sep">·</span>
          <button class="theme-toggle" @click="toggleTheme" :title="t(isDark ? 'nav.theme.light' : 'nav.theme.dark')">{{ isDark ? '☽' : '☀' }}</button>
          <button class="theme-toggle" @click="toggleLocale" :title="locale === 'zh' ? 'Switch to English' : '切换中文'">{{ locale === 'zh' ? 'EN' : '中' }}</button>
        </nav>
      </div>
    </header>
    <main class="app-main">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.app {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  background: var(--canvas);
}

.primary-nav {
  background: var(--canvas);
  border-bottom: 1px solid var(--hairline);
  height: 72px;
  display: flex;
  align-items: center;
}

.nav-inner {
  max-width: 1200px;
  width: 100%;
  margin: 0 auto;
  padding: 0 var(--spacing-xl);
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.wordmark {
  text-decoration: none;
  color: var(--ink);
  padding: var(--spacing-sm) 0;
}

.ascii-logo {
  font-family: var(--font-mono);
  font-size: 10px;
  line-height: 1.15;
  letter-spacing: 0;
  color: var(--ink);
  margin: 0;
}

.nav-links {
  display: flex;
  align-items: center;
  gap: var(--spacing-md);
}

.nav-links a {
  font-family: var(--font-mono);
  font-size: 16px;
  font-weight: 500;
  line-height: 1.5;
  color: var(--ink);
  text-decoration: none;
  padding: var(--spacing-xs) 0;
}

.nav-links a.router-link-active {
  color: var(--mute);
}

.sep {
  color: var(--hairline-strong);
  font-size: 16px;
}

.theme-toggle {
  background: none;
  border: 1px solid var(--hairline);
  border-radius: var(--rounded-sm);
  color: var(--ink);
  cursor: pointer;
  font-size: 14px;
  padding: 2px 8px;
  line-height: 1.5;
}

.theme-toggle:hover {
  border-color: var(--ink);
}

.app-main {
  flex: 1;
}
</style>



