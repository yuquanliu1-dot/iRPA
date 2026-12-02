import type { IrpaApi } from '../shared/types'

declare global {
  interface Window {
    irpa: IrpaApi
  }
}

export {}
