import type { WallyApi } from '@shared/ipc'

declare global {
  interface Window {
    wally: WallyApi
  }
}
