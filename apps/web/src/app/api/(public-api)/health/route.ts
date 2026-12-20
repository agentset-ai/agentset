import { healthCheck } from "@/lib/health";

export const GET = () => healthCheck();
