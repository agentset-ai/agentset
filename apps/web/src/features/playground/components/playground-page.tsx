"use client";

import Chat from "@/components/chat";
import { PlaygroundChatProvider } from "@/components/chat/chat-providers";
import DashboardPageWrapper from "@/components/dashboard-page-wrapper";

import ChatActions from "./chat-actions";

export default function PlaygroundPage() {
  return (
    <PlaygroundChatProvider>
      <DashboardPageWrapper
        title="Chat"
        className="p-0 md:p-0"
        actions={<ChatActions />}
        requireNamespace
      >
        <Chat />
      </DashboardPageWrapper>
    </PlaygroundChatProvider>
  );
}
