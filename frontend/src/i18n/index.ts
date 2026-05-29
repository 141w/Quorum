import { ref, computed } from 'vue'
import en from './locales/en'
import zh from './locales/zh'

export type Locale = 'en' | 'zh'

const locales: Record<Locale, Record<string, string>> = { en, zh }
const currentLocale = ref<Locale>((localStorage.getItem('quorum-locale') as Locale) || 'zh')

export function useI18n() {
  function t(key: string): string {
    return locales[currentLocale.value][key] || locales['en'][key] || key
  }

  function setLocale(locale: Locale) {
    currentLocale.value = locale
    localStorage.setItem('quorum-locale', locale)
  }

  function toggleLocale() {
    setLocale(currentLocale.value === 'zh' ? 'en' : 'zh')
  }

  const locale = computed(() => currentLocale.value)
  const isZh = computed(() => currentLocale.value === 'zh')

  return { t, setLocale, toggleLocale, locale, isZh }
}
