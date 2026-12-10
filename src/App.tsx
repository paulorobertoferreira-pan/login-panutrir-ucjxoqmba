/* Main App Component - Handles routing (using react-router-dom), query client and other providers - use this file to add all routes */
import { lazy, Suspense } from 'react'
import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { Toaster } from '@/components/ui/toaster'
import { Toaster as Sonner } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import Index from './pages/Index'
import Layout from './components/Layout'
import { AuthProvider } from '@/hooks/use-auth'

// Code splitting por rota: o login (rota /) e o carregamento inicial ficam leves —
// cada tela pesada (e o xlsx, só usado em /importar e /redistribuir) entra no chunk
// da própria rota. A rota / continua importada direto, de propósito.
const Dashboard = lazy(() => import('./pages/Dashboard'))
const PainelControles = lazy(() => import('./pages/PainelControles'))
const ConsultaDrillDown = lazy(() => import('./pages/ConsultaDrillDown'))
const Parametros = lazy(() => import('./pages/Parametros'))
const ImportarDados = lazy(() => import('./pages/ImportarDados'))
const RedistribuirMetas = lazy(() => import('./pages/RedistribuirMetas'))
const PermissionTest = lazy(() => import('./pages/PermissionTest'))
const MetasKA = lazy(() => import('./pages/MetasKA'))
const NotFound = lazy(() => import('./pages/NotFound'))

// ONLY IMPORT AND RENDER WORKING PAGES, NEVER ADD PLACEHOLDER COMPONENTS OR PAGES IN THIS FILE
// AVOID REMOVING ANY CONTEXT PROVIDERS FROM THIS FILE (e.g. TooltipProvider, Toaster, Sonner)

// Tela de espera do lazy load: min-h-dvh para não pular com a barra do navegador mobile
const CarregandoRota = () => (
  <div className="min-h-dvh flex items-center justify-center bg-[#FAF6EF]" role="status">
    <div className="flex flex-col items-center gap-3">
      <div className="w-8 h-8 border-2 border-[#D99A2B] border-t-transparent rounded-full animate-spin motion-reduce:animate-none" />
      <p className="font-sans text-sm text-[#7A6A5A]">Carregando…</p>
    </div>
  </div>
)

const App = () => (
  <BrowserRouter>
    <AuthProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <Suspense fallback={<CarregandoRota />}>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<Index />} />
              <Route path="/dashboard" element={<Dashboard />} />
              <Route path="/controles" element={<PainelControles />} />
              <Route path="/consulta" element={<ConsultaDrillDown />} />
              <Route path="/parametros" element={<Parametros />} />
              <Route path="/importar" element={<ImportarDados />} />
              <Route path="/redistribuir" element={<RedistribuirMetas />} />
              <Route path="/permission-test" element={<PermissionTest />} />
              <Route path="/metas-ka" element={<MetasKA />} />
              {/* ADD ALL CUSTOM ROUTES MUST BE ADDED HERE */}
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
      </TooltipProvider>
    </AuthProvider>
  </BrowserRouter>
)

export default App
