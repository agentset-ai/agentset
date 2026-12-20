/**
 * The chat store behind the chat UI (components/chat/chat-store.tsx): it
 * mirrors @ai-sdk/react's Chat through the SDK's `~register*Callback`
 * hooks, which are internal API, so an SDK bump that changes them fails
 * here.
 */
import type { MyUIMessage } from "@/types/ai";
import type { ChatTransport, UIMessageChunk } from "ai";
import { createChatStore, syncChatStore } from "@/components/chat/chat-store";
import { Chat } from "@ai-sdk/react";
import { describe, expect, it } from "vitest";

const reply = (text: string): UIMessageChunk[] => [
  { type: "start", messageId: "msg_assistant" },
  { type: "text-start", id: "text_1" },
  { type: "text-delta", id: "text_1", delta: text },
  { type: "text-end", id: "text_1" },
  { type: "finish" },
];

const transport = (
  send: () => Promise<ReadableStream<UIMessageChunk>>,
): ChatTransport<MyUIMessage> => ({
  sendMessages: send,
  reconnectToStream: () => Promise.resolve(null),
});

const streamOf = (chunks: UIMessageChunk[]) =>
  Promise.resolve(
    new ReadableStream<UIMessageChunk>({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    }),
  );

const setup = (send: () => Promise<ReadableStream<UIMessageChunk>>) => {
  const chat = new Chat<MyUIMessage>({ transport: transport(send) });
  const store = createChatStore(chat);
  const statuses: string[] = [];
  store.subscribe((state) => statuses.push(state.status));
  const unsync = syncChatStore(chat, store);
  return { chat, store, statuses, unsync };
};

const textsOf = (messages: MyUIMessage[]) =>
  messages.map((message) => ({
    role: message.role,
    text: message.parts
      .map((part) => (part.type === "text" ? part.text : ""))
      .join(""),
  }));

describe("chat store", () => {
  it("mirrors a streamed reply and the chat's status", async () => {
    const { store, statuses, unsync } = setup(() =>
      streamOf(reply("Refunds take 5 days.")),
    );

    await store.getState().sendMessage({ text: "Refund policy?" });

    expect(store.getState().status).toBe("ready");
    expect(statuses).toEqual(
      expect.arrayContaining(["submitted", "streaming", "ready"]),
    );
    expect(textsOf(store.getState().messages)).toEqual([
      { role: "user", text: "Refund policy?" },
      { role: "assistant", text: "Refunds take 5 days." },
    ]);
    unsync();
  });

  it("mirrors a failed request as an error", async () => {
    const { store, unsync } = setup(() =>
      Promise.reject(new Error("network down")),
    );

    await store.getState().sendMessage({ text: "Hello?" });

    expect(store.getState().status).toBe("error");
    expect(store.getState().error?.message).toBe("network down");
    unsync();
  });

  it("writes setMessages to the chat and mirrors it back", async () => {
    const { chat, store, unsync } = setup(() => streamOf(reply("Hi.")));
    await store.getState().sendMessage({ text: "Hello" });

    store.getState().setMessages((messages) => messages.slice(0, 1));

    expect(textsOf(chat.messages)).toEqual([{ role: "user", text: "Hello" }]);
    await expect
      .poll(() => textsOf(store.getState().messages))
      .toEqual([{ role: "user", text: "Hello" }]);
    unsync();
  });

  it("stops mirroring after its cleanup", async () => {
    const { chat, store, unsync } = setup(() => streamOf(reply("Hi.")));
    unsync();

    await chat.sendMessage({ text: "Hello" });

    expect(chat.messages).toHaveLength(2);
    expect(store.getState().messages).toEqual([]);
    expect(store.getState().status).toBe("ready");
  });
});
