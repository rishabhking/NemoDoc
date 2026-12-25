import { bindings, defineConfig, exports } from 'cf/config'

const preview = {
  name: 'nemodoc-preview',
  compatibilityDate: '2026-12-23',
  workersDev: true,
}

export default defineConfig(({ mode }) => {
  // The public sample serves static assets. The collaboration room runs locally.
  if (mode !== 'development') return { worker: preview }

  return {
    worker: {
      ...preview,
      entrypoint: './worker/index.ts',
      assets: {
        notFoundHandling: 'single-page-application',
        runWorkerFirst: ['/api/*'],
      },
      exports: {
        CollaborationRoom: exports.durableObject({ storage: 'sqlite' }),
      },
      env: {
        ROOMS: bindings.durableObject({
          worker: preview.name,
          exportName: 'CollaborationRoom',
        }),
      },
    },
  }
})
