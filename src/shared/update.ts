/** État de la mise à jour automatique, partagé entre le processus principal et la fenêtre. */
export type UpdateState =
  | { status: 'idle' }
  | {
      status: 'available'
      version: string
      assetUrl: string
      assetName: string
      sigUrl?: string
      notes: string
    }
  | { status: 'downloading'; version: string; progress: number }
  | { status: 'ready'; version: string; appPath: string }
  | { status: 'error'; version: string; message: string }
