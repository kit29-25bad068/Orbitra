export type { AuthRepository, AuthUserRecord } from './authRepoTypes.js';
export { createAuthRouter } from './authRouter.js';
export type { AuthRouterDeps } from './authRouter.js';
export {
  generateGuestReferenceCode,
  generateGuestTrackingSecret,
  hashGuestTrackingSecret,
  verifyGuestTrackingSecret
} from './guestTokens.js';
export { createKyselyAuthRepo, createKyselySessionRepo } from './kyselyAuthRepo.js';
export { createKyselyAdminUsersRepo } from './kyselyAdminUsersRepo.js';
export type { AdminUsersRepository } from './kyselyAdminUsersRepo.js';
export {
  constantTimeEqualHex,
  deriveSessionCsrfToken,
  generateOpaqueToken256,
  hashPasswordArgon2id,
  sha256Hex,
  verifyPasswordArgon2id
} from './passwordCrypto.js';
export {
  authorize,
  resolveAuthorizedStreamScope,
  SESSION_ABSOLUTE_MS,
  SESSION_COOKIE_NAME,
  SESSION_IDLE_MS
} from './rbacGuard.js';
export type {
  AuthenticatedPrincipal,
  RouteAuthorizationPolicy,
  SessionRepository,
  StreamAuthorizationScope
} from './rbacGuard.js';
export { createCoordinatorVolunteerVerifyRouter, createVolunteersRouter } from './volunteersRouter.js';
