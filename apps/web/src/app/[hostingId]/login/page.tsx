import type { Metadata } from "next";
import { HostingLoginPage } from "@/features/hosting-site/components/login-page";

export const metadata: Metadata = {
  title: "Login",
};

export const dynamic = "force-static";

export default HostingLoginPage;
