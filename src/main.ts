import { createApp } from 'vue'
import App from './App.vue'
import './styles/tokens.css'
import './styles/base.css'

// Dev-only screenshot aids: ?noblur (solid surfaces), ?wallpaper (bright backdrop).
if (import.meta.env.DEV) {
  const q = new URLSearchParams(location.search)
  if (q.has('noblur')) document.documentElement.classList.add('noblur')
  if (q.has('wallpaper')) document.documentElement.classList.add('wallpaper')
}

createApp(App).mount('#app')
