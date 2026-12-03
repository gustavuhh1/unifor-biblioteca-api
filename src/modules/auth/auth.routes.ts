import { Router } from 'express'
import {
  passkeyRateLimit,
  passwordRateLimit,
  signupRateLimit,
} from '../../middlewares/rate-limit.js'
import { anySession, studentSession } from '../../middlewares/session.js'
import * as controller from './auth.controller.js'

// Router do módulo de acesso.
export const authRouter = Router()

// Cadastro (RF-AUT-01 a RF-AUT-04).
authRouter.post('/auth/signup/start', signupRateLimit, controller.signupStart)
authRouter.post(
  '/auth/signup/confirm',
  signupRateLimit,
  controller.signupConfirm,
)
authRouter.post('/auth/signup/resend', signupRateLimit, controller.signupResend)

// Recuperação de senha (RF-AUT-08).
authRouter.post(
  '/auth/password/recover',
  passwordRateLimit,
  controller.passwordRecover,
)
authRouter.post(
  '/auth/password/reset',
  passwordRateLimit,
  controller.passwordReset,
)

// Passkey (RF-AUT-04, RF-AUT-05, RF-AUT-10).
authRouter.post(
  '/auth/passkey/register',
  passkeyRateLimit,
  controller.passkeyRegister,
)
authRouter.post(
  '/auth/passkey/login/options',
  passkeyRateLimit,
  controller.passkeyLoginOptions,
)
authRouter.post(
  '/auth/passkey/login/verify',
  passkeyRateLimit,
  controller.passkeyLoginVerify,
)
authRouter.get('/auth/passkeys', ...studentSession, controller.passkeysList)
authRouter.post(
  '/auth/passkeys',
  ...studentSession,
  passkeyRateLimit,
  controller.passkeysCreateOptions,
)
authRouter.delete(
  '/auth/passkeys/:id',
  ...studentSession,
  passkeyRateLimit,
  controller.passkeysRemove,
)

// Sessão (RF-AUT-11).
authRouter.get('/me', ...anySession, controller.me)
authRouter.patch('/me', ...studentSession, controller.updateMe)
authRouter.post('/auth/logout', ...anySession, controller.logout)
