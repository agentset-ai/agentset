"use client";

import type { ReactNode } from "react";
import { Suspense, useEffect } from "react";
import { useSearchParams } from "@/lib/navigation";

import { useWelcomeModal } from "./welcome-modal";

export function ModalProvider({ children }: { children: ReactNode }) {
  return (
    <Suspense>
      <ModalProviderClient>{children}</ModalProviderClient>
    </Suspense>
  );
}

function ModalProviderClient({ children }: { children: ReactNode }) {
  const searchParams = useSearchParams();
  const { setShowWelcomeModal, WelcomeModal } = useWelcomeModal();

  useEffect(() => {
    setShowWelcomeModal(
      searchParams.has("onboarded") || searchParams.has("upgraded"),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  return (
    <>
      <WelcomeModal />
      {children}
    </>
  );
}
