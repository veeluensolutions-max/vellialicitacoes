import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'vendor-react',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: 'vendor-icons',
              test: /[\\/]node_modules[\\/]lucide-react[\\/]/,
              priority: 25,
            },
            {
              name: 'vellia-v2-catalog',
              test: /[\\/]src[\\/]services[\\/]v2[\\/](v2CatalogModels|sourceCatalogService|buyerCatalogService|taxonomyService|qualificationEngineV2)\.js$/,
              priority: 20,
            },
            {
              name: 'vellia-v2-modules',
              test: /[\\/]src[\\/]services[\\/]v2[\\/](futureRadarService|privateProcurementService|commercialPipelineService|alertCenterV2Service|adapters[\\/])/,
              priority: 15,
            },
          ],
        },
      },
    },
  },
  server: {
    proxy: {
      '/api-pncp': {
        target: 'https://pncp.gov.br/api/consulta',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/api-pncp/, ''),
        secure: true,
      }
    }
  }
})

