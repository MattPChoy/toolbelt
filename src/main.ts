import { createApp } from 'vue'
import App from './App.vue'
import './styles/tokens.css'
import './styles/base.css'

// Windows: OS-rounded window with acrylic; CSS drops its own margin and shadow.
{
  const fake =
    import.meta.env.DEV && new URLSearchParams(location.search).get('platform') === 'windows'
  if (fake || navigator.userAgent.includes('Windows'))
    document.documentElement.classList.add('platform-windows')
}

// Dev-only screenshot aids: ?noblur (solid surfaces), ?wallpaper (bright backdrop).
if (import.meta.env.DEV) {
  const q = new URLSearchParams(location.search)
  if (q.has('noblur')) document.documentElement.classList.add('noblur')
  if (q.has('wallpaper')) document.documentElement.classList.add('wallpaper')
}

createApp(App).mount('#app')
