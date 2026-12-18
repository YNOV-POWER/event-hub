"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslation } from "react-i18next";
import { ApiError, isApiError } from "@/api/errors";
import { useAuth } from "@/auth/auth-context";
import { getSafeRedirect } from "@/auth/safe-redirect";
import { AuthLayout } from "@/components/auth/AuthLayout";
import { LoginForm, type LoginFormValues } from "@/components/auth/LoginForm";
import { Alert } from "@/components/ui/Alert";

const PROTECTED_PAGE_LABELS = new Map([
  ["/me/registrations", "nav.myRegistrations"],
  ["/me/events", "nav.myEvents"],
  ["/dashboard", "nav.dashboard"],
  ["/admin/events/new", "nav.newEvent"],
]);

function LoginContent() {
  const { t } = useTranslation();
  const { signIn, sessionExpired, clearSessionExpired } = useAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [serverError, setServerError] = useState<ApiError | null>(null);

  const next = searchParams.get("next");
  const redirectPath = getSafeRedirect(next);
  const pageLabelKey = PROTECTED_PAGE_LABELS.get(redirectPath);

  // « Session expirée » ne vaut que pour cette visite de /login : on mémorise l'état
  // à l'arrivée puis on le réinitialise pour qu'il ne masque pas les visites suivantes.
  const [showSessionExpired] = useState(sessionExpired);
  useEffect(() => {
    clearSessionExpired();
  }, [clearSessionExpired]);

  let notice = null;
  if (searchParams.get("registered") === "1") {
    notice = <Alert tone="success">{t("login.accountCreatedBanner")}</Alert>;
  } else if (showSessionExpired) {
    notice = <Alert tone="warning">{t("login.sessionExpiredBanner")}</Alert>;
  } else if (next) {
    notice = (
      <Alert tone="info">
        {pageLabelKey
          ? t("login.redirectNotice", { page: t(pageLabelKey) })
          : t("login.redirectNoticeGeneric")}
      </Alert>
    );
  }

  async function handleSubmit(values: LoginFormValues) {
    setIsSubmitting(true);
    setServerError(null);
    try {
      await signIn(values);
      router.push(redirectPath);
    } catch (error) {
      setServerError(isApiError(error) ? error : ApiError.network(error));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout screen="login" title={t("login.title")} subtitle={t("login.subtitle")}>
      <LoginForm
        isSubmitting={isSubmitting}
        serverError={serverError}
        notice={notice}
        onSubmit={(values) => {
          void handleSubmit(values);
        }}
      />
    </AuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginContent />
    </Suspense>
  );
}
