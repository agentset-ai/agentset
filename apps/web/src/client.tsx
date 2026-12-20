import { startTransition, StrictMode } from "react";
import { StartClient } from "@tanstack/react-start/client";
import { hydrateRoot } from "react-dom/client";

import { initPosthog } from "./lib/analytics";

// port of instrumentation-client.ts: PostHog before the app hydrates
initPosthog();

startTransition(() => {
  hydrateRoot(
    document,
    <StrictMode>
      <StartClient />
    </StrictMode>,
  );
});
