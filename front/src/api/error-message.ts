import type { TFunction } from "i18next";
import type { ApiError } from "./errors";

/**
 * Message utilisateur traduit pour une `ApiError` : seul le `code` est utilisé (jamais `detail`
 * brut du serveur), complété par le délai `Retry-After` en cas de 429.
 */
export function getApiErrorMessage(error: ApiError, t: TFunction): string {
  const message = t(`errors.codes.${error.code}`, {
    defaultValue: t("errors.genericDescription"),
  });
  if (error.retryAfterSeconds === undefined) return message;
  return `${message} ${t("errors.retryAfter", { count: error.retryAfterSeconds })}`;
}
