import './styles/base.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { isMac } from './platform'

if (!isMac) document.documentElement.classList.add('native-titlebar')
createRoot(document.getElementById('root')!).render(<App />)
