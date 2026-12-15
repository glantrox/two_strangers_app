import { mount } from 'svelte'
import { isTauri } from '@tauri-apps/api/core'
import './app.css'
import App from './App.svelte'

// The native window draws dark liquid glass behind a transparent page.
if (isTauri()) document.documentElement.dataset.glass = ''

mount(App, { target: document.getElementById('app')! })
