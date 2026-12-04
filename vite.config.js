import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base must match the GitHub repository name
export default defineConfig({
  plugins: [react()],
  base: '/ninja-game/', // change this if you fork under another name
})
