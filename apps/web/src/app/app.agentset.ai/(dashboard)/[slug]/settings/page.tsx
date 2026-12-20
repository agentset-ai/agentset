import SettingsPage from "@/features/organizations/components/org-settings-page";
import { constructMetadata } from "@/lib/metadata";

export const metadata = constructMetadata({ title: "Settings" });

export default function GeneralSettingsPage() {
  return <SettingsPage />;
}
