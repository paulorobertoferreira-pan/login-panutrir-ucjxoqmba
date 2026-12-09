import * as XLSX from 'xlsx'
import { supabase } from '@/lib/supabase/client'

// Exporta a meta do ciclo publicado no layout da planilha Meta_Nov-2026_v02.
// A fonte é exportar_meta_publicada(p_mes), que respeita a RLS da meta_linha.
