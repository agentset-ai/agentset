import { LoginPage } from "@/features/auth/components/login-page";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata("login");

export const dynamic = "force-static";

export default LoginPage;
