export { createSupabaseClient, authStorageKey, type SupabaseConfig } from "./supabase.ts";
export {
  errorMessage, loginErrorMessage, attemptsLeftText, isKnownError, dataError,
  FALLBACK_MESSAGE, LOGIN_NETWORK_MESSAGE, LOGIN_UNAVAILABLE_MESSAGE, PUMP_TAKEN_OFFLINE_MESSAGE, type ErrorDetail,
} from "./errors.ts";
export { formatNumber, formatMoney, formatLiters, formatTime, formatDay, fillsText, fillsTextGenitive } from "./format.ts";
export { latestResult, nextKeysetCursor } from "./async-guard.ts";
export { saleStatusLabel, saleStatusTone } from "./sale-status.ts";
export { authErrorMessage, AUTH_NETWORK_MESSAGE, AUTH_FALLBACK_MESSAGE, MFA_WRONG_CODE_MESSAGE } from "./auth-errors.ts";
export {
  needsStepUp, canUseTwoStepVerification, normalizeCodeInput, shouldSubmitCode, safeRedirectPath,
  unverifiedFactorIds, isFriendlyNameTaken, canRemoveFactor, classifyMfaAttemptError, shouldTryNextFactor,
  type AssuranceLevel, type OfficeRoleForMfa, type MfaFactorSummary, type MfaAttemptOutcome,
} from "./mfa.ts";
export {
  checkAssuranceLevel, listMfaFactors, startEnrollment, verifyEnrollmentCode, verifyStepUp, removeFactor,
  type MfaAuthClient, type MfaAssuranceResult, type MfaFactorsResult, type MfaEnrollResult, type MfaVerifyResult,
} from "./mfa-flow.ts";
export {
  stationStatusView, openBadge, crowdBadge,
  CROWD_FRESH_MS, OPEN_FRESH_MS,
  type CrowdLevel, type OpenSource, type StatusTone, type StationStatusRow, type StationStatusView,
} from "./station-status.ts";
export {
  STATION_SECTIONS, SECTION_LABEL, SALES_DEPENDENTS, FEATURE_DISABLED_MESSAGE,
  normalizeSections, dependentsOn, canEnable, applyToggle,
  type StationSection, type SectionKey,
} from "./sections.ts";
export { currencyLabel } from "./currency.ts";
export {
  isExpectedError, scrubEvent, fuelosBeforeSend,
  FUELOS_DATA_COLLECTION, SENTRY_DSN,
  type HttpBodyScope,
} from "./monitoring.ts";
export { withTimeout, retryRead } from "./retry.ts";
export { statusOf, type CheckResult, type HealthStatus } from "./health.ts";
