import SettingsPage from "@/features/organizations/components/org-settings-page";
import { pageMetadata } from "@/lib/metadata";

export const metadata = pageMetadata("settings");

export default function GeneralSettingsPage() {
  return <SettingsPage />;
}
