/* General utility functions (exposes cn) */
import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/**
 * Merges multiple class names into a single string
 * @param inputs - Array of class names
 * @returns Merged class names
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Extrai uma mensagem legível de qualquer forma de erro (Error, PostgrestError do
// Supabase, objeto simples). Evita que a UI mostre "[object Object]".
export function mensagemErro(e: unknown): string {
  if (typeof e === 'string' && e.trim()) return e
  if (e && typeof e === 'object') {
    const obj = e as Record<string, unknown>
    const partes = [obj.message, obj.details, obj.hint].filter(
      (p): p is string => typeof p === 'string' && p.trim().length > 0,
    )
    if (partes.length) return partes.join(' — ')
    if (typeof obj.code === 'string' && obj.code.trim()) return `Erro ${obj.code}`
  }
  return 'Erro inesperado ao consultar o servidor.'
}

// Add any other utility functions here
