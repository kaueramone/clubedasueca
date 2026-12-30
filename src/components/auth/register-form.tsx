'use client'

import { useActionState } from 'react'
import { useState } from 'react'
import { useTurnstile } from './use-turnstile'
import { signup } from '@/app/auth/actions'
import { SubmitButton } from '@/components/submit-button'
import { Eye, EyeOff } from 'lucide-react'
import Link from 'next/link'
import { REGISTRATION_TERMS_VERSION } from '@/lib/registration-consent'


const initialState = {
    error: null as string | null,
}

export function RegisterForm({ refCode }: { refCode?: string }) {
    const { containerRef: turnstileRef, reset, token, error: securityError } = useTurnstile()
    const [state, formAction] = useActionState(async (previous: typeof initialState, formData: FormData) => {
        try { return await signup(previous, formData) } finally { reset() }
    }, initialState)
    const [showPassword, setShowPassword] = useState(false)
    const [showConfirmPassword, setShowConfirmPassword] = useState(false)
    return (
        <form action={formAction} className="space-y-4">
            {refCode && <input type="hidden" name="refCode" value={refCode} />}
            <div>
                <label htmlFor="fullName" className="block text-sm font-medium text-gray-700">Nome Completo</label>
                <input
                    id="fullName"
                    name="fullName"
                    type="text"
                    required
                    className="mt-1 block w-full rounded-lg border border-gray-300 bg-ios-gray6 px-4 py-3 text-gray-900 focus:border-accent focus:outline-none focus:ring-accent sm:text-sm transition-all"
                    placeholder="João Silva"
                />
            </div>

            <div className="grid grid-cols-2 gap-4">
                <div>
                    <label htmlFor="birthDate" className="block text-sm font-medium text-gray-700">Nascimento</label>
                    <input
                        id="birthDate"
                        name="birthDate"
                        type="date"
                        required
                        className="mt-1 block w-full rounded-lg border border-gray-300 bg-ios-gray6 px-4 py-3 text-gray-900 focus:border-accent focus:outline-none focus:ring-accent sm:text-sm transition-all"
                    />
                </div>
                <div>
                    <label htmlFor="nationality" className="block text-sm font-medium text-gray-700">Nacionalidade</label>
                    <select
                        id="nationality"
                        name="nationality"
                        required
                        className="mt-1 block w-full rounded-lg border border-gray-300 bg-ios-gray6 px-4 py-3 text-gray-900 focus:border-accent focus:outline-none focus:ring-accent sm:text-sm transition-all"
                    >
                        <option value="">Selecione...</option>
                        <option value="Moçambique">Moçambique</option>
                        <option value="Portugal">Portugal</option>
                        <option value="Brasil">Brasil</option>
                        <option value="Angola">Angola</option>
                        <option value="Cabo Verde">Cabo Verde</option>
                        <option value="S. Tomé e Príncipe">S. Tomé e Príncipe</option>
                        <option value="Guiné-Bissau">Guiné-Bissau</option>
                        <option value="Outra">Outra</option>
                    </select>
                </div>
            </div>

            <div>
                <label htmlFor="email" className="block text-sm font-medium text-gray-700">Email</label>
                <input
                    id="email"
                    name="email"
                    type="email"
                    required
                    className="mt-1 block w-full rounded-lg border border-gray-300 bg-ios-gray6 px-4 py-3 text-gray-900 focus:border-accent focus:outline-none focus:ring-accent sm:text-sm transition-all"
                    placeholder="seu@email.com"
                />
            </div>

            <div className="relative">
                <label htmlFor="password" className="block text-sm font-medium text-gray-700">Palavra-passe</label>
                <input
                    id="password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    aria-describedby="new-password-help"
                    required
                    className="mt-1 block w-full rounded-lg border border-gray-300 bg-ios-gray6 px-4 py-3 text-gray-900 focus:border-accent focus:outline-none focus:ring-accent sm:text-sm transition-all"
                    placeholder="••••••••"
                />
                <button type="button" aria-label={showPassword ? "Ocultar palavra-passe" : "Mostrar palavra-passe"} aria-pressed={showPassword} onClick={() => setShowPassword(!showPassword)} className="absolute right-3 top-[34px] text-gray-400 hover:text-gray-600 transition-colors">
                    {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
                <p id="new-password-help" className="mt-2 text-xs text-gray-600">
                    Usa entre 8 e 128 caracteres. Recusamos palavras-passe conhecidas em fugas de dados.
                </p>
            </div>

            <div className="relative">
                <label htmlFor="confirmPassword" className="block text-sm font-medium text-gray-700">Confirmar palavra-passe</label>
                <input
                    id="confirmPassword"
                    name="confirmPassword"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    minLength={8}
                    maxLength={128}
                    required
                    className="mt-1 block w-full rounded-lg border border-gray-300 bg-ios-gray6 px-4 py-3 text-gray-900 focus:border-accent focus:outline-none focus:ring-accent sm:text-sm transition-all"
                    placeholder="••••••••"
                />
                <button type="button" aria-label={showConfirmPassword ? "Ocultar confirmação da palavra-passe" : "Mostrar confirmação da palavra-passe"} aria-pressed={showConfirmPassword} onClick={() => setShowConfirmPassword(!showConfirmPassword)} className="absolute right-3 top-[34px] text-gray-400 hover:text-gray-600 transition-colors">
                    {showConfirmPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
            </div>

            {state?.error && (
                <div className="rounded-md bg-red-50 p-4">
                    <div className="flex">
                        <div className="ml-3">
                            <h3 className="text-sm font-medium text-red-800">Erro</h3>
                            <div className="mt-2 text-sm text-red-700">
                                <p>{state.error}</p>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <label className="flex items-start gap-3 text-sm text-gray-700">
                <input type="checkbox" name="acceptedTerms" value={REGISTRATION_TERMS_VERSION} required className="mt-1" />
                <span>Declaro ter pelo menos 18 anos e aceito os <Link href="/p/termos" className="underline">Termos e Condições</Link> (11/10/2026). Li a <Link href="/p/privacidade" className="underline">Política de Privacidade</Link> e compreendo que os créditos são fictícios e não podem ser levantados.</span>
            </label>
            <input type="hidden" name="cf-turnstile-response" value={token} />
            <div ref={turnstileRef} className="flex justify-center" />
            <p role="status" className="text-sm text-gray-600">{securityError || (token ? 'Verificação de segurança concluída.' : 'A verificar segurança…')}</p>
            {securityError && <button type="button" onClick={reset} className="text-sm text-accent underline">Tentar verificação novamente</button>}

            <SubmitButton disabled={!token} className="flex w-full justify-center rounded-xl bg-primary px-4 py-3 text-sm font-semibold text-white shadow-sm hover:bg-primary/90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-all active:scale-[0.98] mt-2">
                Criar Conta
            </SubmitButton>
        </form>
    )
}
