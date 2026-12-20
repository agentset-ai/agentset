"use client";

import { useHosting } from "@/contexts/hosting-context";
import { useNamespace } from "@/hooks/use-namespace";
import { DefaultChatTransport } from "ai";
import { toast } from "sonner";

import {
  DEFAULT_CHAT_SETTINGS,
  getNamespaceChatSettings,
} from "./chat-settings.store";
import { ChatStoreProvider } from "./chat-store";

const onError = () => {
  toast.error("An error occurred, please try again!");
};

/** The playground's chat with the URL's namespace, with its chat settings. */
export function PlaygroundChatProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { id: namespaceId } = useNamespace();

  return (
    <ChatStoreProvider
      key={namespaceId}
      init={() => ({
        transport: new DefaultChatTransport({
          api: `/api/chat?namespaceId=${namespaceId}`,
          prepareSendMessagesRequest({ messages, body }) {
            const settings =
              getNamespaceChatSettings(namespaceId) ?? DEFAULT_CHAT_SETTINGS;

            return {
              body: {
                messages,
                ...body,
                topK: settings.topK,
                rerankLimit: settings.rerankLimit,
                rerankModel: settings.rerankModel,
                llmModel: settings.llmModel,
                temperature: settings.temperature,
                mode: settings.mode,
                systemPrompt: settings.systemPrompt ?? undefined,
              },
            };
          },
        }),
        onError,
      })}
    >
      {children}
    </ChatStoreProvider>
  );
}

/** A hosting's chat (its header resets it, its chat page renders it). */
export function HostingChatProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { namespaceId } = useHosting();

  return (
    <ChatStoreProvider
      key={namespaceId}
      init={() => ({
        transport: new DefaultChatTransport({
          api: `/api/hosting-chat?namespaceId=${namespaceId}`,
        }),
        onError,
      })}
    >
      {children}
    </ChatStoreProvider>
  );
}
