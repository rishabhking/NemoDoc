import { bindings, defineConfig, exports } from 'cf/config'

const preview = {
  name: 'nemodoc-preview',
  compatibilityDate: '2026-12-23',
  workersDev: false,
}

export default defineConfig(({ mode }) => {
  const shared = mode === 'shared'
  if (mode !== 'development' && !shared) return { worker: preview }

  return {
    worker: {
      ...preview,
      workersDev: shared,
      previewUrls: false,
      entrypoint: './worker/index.ts',
      assets: {
        notFoundHandling: 'single-page-application',
        runWorkerFirst: ['/api/*'],
      },
      exports: {
        CollaborationRoom: exports.durableObject({ storage: 'sqlite' }),
        Directory: exports.durableObject({ storage: 'sqlite' }),
      },
      env: {
        GOOGLE_CLIENT_ID: bindings.secret(),
        GOOGLE_CLIENT_SECRET: bindings.secret(),
        NEMODOC_OWNER_EMAIL: bindings.secret(),
        DIRECTORY: bindings.durableObject({ worker: preview.name, exportName: 'Directory' }),
        ROOMS: bindings.durableObject({
          worker: preview.name,
          exportName: 'CollaborationRoom',
        }),
      },
    },
  }
})
