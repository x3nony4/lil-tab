import { createApp } from 'vue'
import { browser } from 'wxt/browser'

import App from './App.vue'
import './style.css'

document.documentElement.lang = browser.i18n.getUILanguage()
document.title = browser.i18n.getMessage('pageTitle')

createApp(App).mount('#app')
