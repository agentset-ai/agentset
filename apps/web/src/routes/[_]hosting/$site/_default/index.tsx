import Chat from "@/components/chat";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_hosting/$site/_default/")({
  component: () => <Chat type="hosted" />,
});
