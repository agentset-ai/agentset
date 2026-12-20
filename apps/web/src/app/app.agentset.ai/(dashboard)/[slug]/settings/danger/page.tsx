import { DeleteOrgButton } from "@/features/organizations/components/delete-org-button";
import { constructMetadata } from "@/lib/metadata";

export const metadata = constructMetadata({ title: "Danger" });

export default function DangerSettingsPage() {
  return (
    <>
      <div className="flex flex-col gap-1">
        <h2 className="text-lg font-medium">Delete Organization</h2>
        <p className="text-sm text-muted-foreground">
          This action is irreversible.
        </p>
      </div>

      <div className="mt-8">
        <DeleteOrgButton />
      </div>
    </>
  );
}
