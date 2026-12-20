"use client";

import type { MyUIMessage } from "@/types/ai";
import type { ChatInit, ChatStatus } from "ai";
import type { StoreApi } from "zustand";
import { createContext, use, useEffect, useState } from "react";
import { Chat } from "@ai-sdk/react";
import { createStore, useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";

// streamed message updates reach the UI at most every 100 ms
const MESSAGES_THROTTLE_MS = 100;

export type ChatStoreState = {
  messages: MyUIMessage[];
  status: ChatStatus;
  error: Error | undefined;
  setMessages: (
    messages: MyUIMessage[] | ((messages: MyUIMessage[]) => MyUIMessage[]),
  ) => void;
} & Pick<Chat<MyUIMessage>, "sendMessage" | "regenerate" | "stop">;

type ChatStore = StoreApi<ChatStoreState>;

/** @internal exported for tests */
export const createChatStore = (chat: Chat<MyUIMessage>): ChatStore =>
  createStore<ChatStoreState>()(() => ({
    messages: chat.messages,
    status: chat.status,
    error: chat.error,
    sendMessage: chat.sendMessage,
    regenerate: chat.regenerate,
    stop: chat.stop,
    setMessages: (messages) => {
      chat.messages =
        typeof messages === "function" ? messages(chat.messages) : messages;
    },
  }));

/**
 * Mirrors the chat's state into the store until the returned cleanup.
 * @internal exported for tests
 */
export const syncChatStore = (chat: Chat<MyUIMessage>, store: ChatStore) => {
  const sync = () =>
    store.setState({
      messages: chat.messages,
      status: chat.status,
      error: chat.error,
    });
  const unsubscribes = [
    chat["~registerMessagesCallback"](sync, MESSAGES_THROTTLE_MS),
    chat["~registerStatusCallback"](sync),
    chat["~registerErrorCallback"](sync),
  ];
  // changes made before the subscription
  sync();
  return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
};

const ChatStoreContext = createContext<ChatStore | null>(null);

/**
 * One chat for the subtree (the messages, the stream's status and the chat
 * actions), read with the selector hooks below. Key the provider by what the
 * chat talks to (a namespace, a hosting) so another one starts a new chat;
 * unmounting stops an answer that is still streaming.
 */
export function ChatStoreProvider({
  init,
  children,
}: {
  init: () => ChatInit<MyUIMessage>;
  children: React.ReactNode;
}) {
  const [{ chat, store }] = useState(() => {
    const chat = new Chat<MyUIMessage>(init());
    return { chat, store: createChatStore(chat) };
  });

  useEffect(() => {
    const unsync = syncChatStore(chat, store);
    return () => {
      unsync();
      void chat.stop();
    };
  }, [chat, store]);

  return (
    <ChatStoreContext.Provider value={store}>
      {children}
    </ChatStoreContext.Provider>
  );
}

/** A slice of the chat; re-renders only when the slice changes (shallow). */
export function useChatProperty<T>(selector: (state: ChatStoreState) => T) {
  const store = use(ChatStoreContext);
  if (!store) throw new Error("Chat store not found");
  return useStore(store, useShallow(selector));
}

export const useChatMessages = () => useChatProperty((s) => s.messages);

export const useChatStatus = () => useChatProperty((s) => s.status);

export const useChatMessageCount = () =>
  useChatProperty((s) => s.messages.length);

export const useChatSendMessage = () => useChatProperty((s) => s.sendMessage);
