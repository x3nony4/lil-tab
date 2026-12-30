import { createApp } from 'vue'
import { browser } from 'wxt/browser'

import App from './App.vue'
import { createBrowserEnvironment } from './environment'
import './style.css'

document.documentElement.lang = browser.i18n.getUILanguage()
document.title = browser.i18n.getMessage('pageTitle')

createApp(App, {
  environment: createBrowserEnvironment(),
}).mount('#app')
