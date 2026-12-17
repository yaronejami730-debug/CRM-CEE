import { mergeConfig } from 'vite'
import base from './vite.config'
export default mergeConfig(base, { server: { allowedHosts: ['.trycloudflare.com'] } })
