import { createClient } from "@supabase/supabase-js";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const mockRequireUser = vi.hoisted(() => vi.fn());

vi.mock("@/lib/auth/requireUser", () => ({
  requireUser: mockRequireUser,
}));

/*
 * Membership is unit-tested in lib/chat/__tests__/membership.test.ts.
 * These database tests use a fake "test-user-id", so membership
 * is allowed by default and denied explicitly where tested.
 */
const mockCheckMembership = vi.hoisted(() =>
  vi.fn(async () => ({ ok: true as const })),
);

vi.mock("@/lib/chat/membership", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/chat/membership")>();

  return {
    ...actual,
    checkConversationMembership: mockCheckMembership,
  };
});

beforeEach(() => {
  vi.clearAllMocks();

  mockRequireUser.mockResolvedValue({
    id: "test-user-id",
    email: "test@example.com",
  });
});
import { GET, PATCH, POST } from "./route";

/*
 * Every DB test that needs an existing conversation uses this throwaway
 * one, so test runs never write into real users' chats. It is created
 * before the tests and deleted (with its messages) afterwards.
 */
const TEST_CONVERSATION_ID = `tdd-shared-${Date.now()}`;

function createAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
  );
}

beforeAll(async () => {
  const { error } = await createAdminClient()
    .from("conversations")
    .insert({
      id: TEST_CONVERSATION_ID,
      name: "TDD Shared Conversation",
      fallback: "T",
      online: false,
    });

  if (error) throw new Error(error.message);
});

// Conversations that single tests create in the real database.
const createdConversationIds: string[] = [];

afterAll(async () => {
  const supabase = createAdminClient();
  const ids = [TEST_CONVERSATION_ID, ...createdConversationIds];

  await supabase
    .from("messages")
    .delete()
    .in("conversation_id", ids);

  await supabase
    .from("conversation_members")
    .delete()
    .in("conversation_id", ids);

  await supabase
    .from("conversations")
    .delete()
    .in("id", ids);
});

describe("POST /api/conversations/[conversationId]/messages", () => {

  it("POST returns 401 when user is not authenticated", async () => {
  mockRequireUser.mockResolvedValueOnce(null);

  const response = await POST(
    new Request(
      `http://localhost:3000/api/conversations/${TEST_CONVERSATION_ID}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: "Unauthorized message",
        }),
      },
    ),
    {
      params: Promise.resolve({
        conversationId: TEST_CONVERSATION_ID,
      }),
    },
  );

  expect(response.status).toBe(401);

  const result = await response.json();

  expect(result.success).toBe(false);
  expect(result.message).toBe(
    "Authentication required",
  );
});

  beforeEach(() => {
  vi.clearAllMocks();

  mockRequireUser.mockResolvedValue({
    id: "test-user-id",
    email: "test@example.com",
  });
});

  it("creates a message for any conversation stored in Supabase", async () => {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
  );

  // Create a conversation that exists only in Supabase.
  // This conversation is NOT part of messagesByConversation mock data.
  const conversationId = `tdd-${Date.now()}`;
  const testContent = `Supabase conversation message ${Date.now()}`;

  const { error: conversationError } = await supabase
    .from("conversations")
    .insert({
      id: conversationId,
      name: "TDD Supabase Conversation",
      fallback: "T",
      online: false,
    });

  expect(conversationError).toBeNull();

  try {
    const request = new Request(
      `http://localhost:3000/api/conversations/${conversationId}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: testContent,
        }),
      },
    );

    const response = await POST(request, {
      params: Promise.resolve({
        conversationId,
      }),
    });

    expect(response.status).toBe(201);

    const { data, error } = await supabase
      .from("messages")
      .select("id, conversation_id, sender_id, content, status")
      .eq("conversation_id", conversationId)
      .eq("content", testContent)
      .maybeSingle();

    expect(error).toBeNull();
    expect(data).not.toBeNull();
    expect(data?.conversation_id).toBe(conversationId);
    expect(data?.sender_id).toBe("test-user-id");
    expect(data?.content).toBe(testContent);
    expect(data?.status).toBe("sent");
  } finally {
    // Clean up test data.
    await supabase
      .from("conversations")
      .delete()
      .eq("id", conversationId);
  }
  });

  it("saves a new message into Supabase", async () => {
    const testContent = `TDD message ${Date.now()}`;
    const conversationId = TEST_CONVERSATION_ID;

    const request = new Request(
      `http://localhost:3000/api/conversations/${conversationId}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: testContent,
        }),
      },
    );

    const response = await POST(request, {
      params: Promise.resolve({
        conversationId,
      }),
    });

    expect(response.status).toBe(201);

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!,
    );

    const { data, error } = await supabase
      .from("messages")
      .select(
        "id, conversation_id, sender_id, content, status",
      )
      .eq("conversation_id", conversationId)
      .eq("content", testContent)
      .maybeSingle();

    expect(error).toBeNull();
    expect(data).not.toBeNull();

    expect(data?.conversation_id).toBe(conversationId);
    expect(data?.sender_id).toBe("test-user-id");
    expect(data?.content).toBe(testContent);
    expect(data?.status).toBe("sent");
  });

  it("POST returns 404 for an unknown conversation", async () => {
    const conversationId = "unknown";

    const request = new Request(
      `http://localhost:3000/api/conversations/${conversationId}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          text: "Message to unknown conversation",
        }),
      },
    );

    const response = await POST(request, {
      params: Promise.resolve({
        conversationId,
      }),
    });

    expect(response.status).toBe(404);

    const result = await response.json();

    expect(result.success).toBe(false);
    expect(result.message).toBe(
      "Conversation not found",
    );
  });
});

describe("GET /api/conversations/[conversationId]/messages", () => {
  it("reads messages from Supabase", async () => {
    const conversationId = TEST_CONVERSATION_ID;
    const testContent = `GET TDD message ${Date.now()}`;

    const supabase = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SECRET_KEY!,
    );

    const {
      data: insertedMessage,
      error: insertError,
    } = await supabase
      .from("messages")
      .insert({
        conversation_id: conversationId,
        sender_id: "test-user-id",
        content: testContent,
        status: "sent",
      })
      .select(
  "id, conversation_id, sender_id, content, image_url, status, created_at",
)
      .single();

    expect(insertError).toBeNull();
    expect(insertedMessage).not.toBeNull();

    const request = new Request(
      `http://localhost:3000/api/conversations/${conversationId}/messages`,
      {
        method: "GET",
      },
    );

    const response = await GET(request, {
      params: Promise.resolve({
        conversationId,
      }),
    });

    expect(response.status).toBe(200);

    const result = await response.json();

    expect(result.success).toBe(true);
    expect(result.data).toBeInstanceOf(Array);

    const foundMessage = result.data.find(
      (message: { id: string }) =>
        message.id === insertedMessage!.id,
    );

    expect(foundMessage).toBeDefined();
    expect(foundMessage.text).toBe(testContent);
    expect(foundMessage.sender).toBe("me");
    expect(foundMessage.status).toBe("sent");
  });

  it("GET returns 404 for an unknown conversation", async () => {
    const conversationId = "unknown";

    const response = await GET(
      new Request(
        `http://localhost:3000/api/conversations/${conversationId}/messages`,
        {
          method: "GET",
        },
      ),
      {
        params: Promise.resolve({
          conversationId,
        }),
      },
    );

    expect(response.status).toBe(404);

    const result = await response.json();

    expect(result.success).toBe(false);
    expect(result.message).toBe(
      "Conversation not found",
    );
  });
});
    it("GET returns 401 when user is not authenticated", async () => {
  mockRequireUser.mockResolvedValueOnce(null);

  const response = await GET(
    new Request("http://localhost:3000"),
    {
      params: Promise.resolve({
        conversationId: TEST_CONVERSATION_ID,
      }),
    },
  );

  expect(response.status).toBe(401);

  const result = await response.json();

  expect(result.success).toBe(false);
  expect(result.message).toBe(
    "Authentication required",
  );
});

   /**
 * ============================================================
 * PATCH /api/conversations/[conversationId]/messages
 * ============================================================
 *
 * TDD:
 * Test that PATCH marks a message as read in Supabase.
 * ============================================================
 */
describe(
  "PATCH /api/conversations/[conversationId]/messages",
  () => {
    it("marks a message as read", async () => {
      const conversationId = TEST_CONVERSATION_ID;
      const testContent = `READ TDD message ${Date.now()}`;

      // --------------------------------------------------------
      // 1. Create a sent message
      // --------------------------------------------------------

      const supabase = createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.SUPABASE_SECRET_KEY!,
      );

      const {
        data: insertedMessage,
        error: insertError,
      } = await supabase
        .from("messages")
        .insert({
          conversation_id: conversationId,
          sender_id: "other-user-id",
          content: testContent,
          status: "sent",
        })
        .select(
          "id, conversation_id, sender_id, content, status",
        )
        .single();

      expect(insertError).toBeNull();
      expect(insertedMessage).not.toBeNull();
      expect(insertedMessage?.status).toBe("sent");

      // --------------------------------------------------------
      // 2. Call PATCH API
      // --------------------------------------------------------

      const request = new Request(
        `http://localhost:3000/api/conversations/${conversationId}/messages`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            messageIds: [insertedMessage!.id],
          }),
        },
      );

      const response = await PATCH(request, {
        params: Promise.resolve({
          conversationId,
        }),
      });

      // --------------------------------------------------------
      // 3. Verify API response
      // --------------------------------------------------------

      expect(response.status).toBe(200);

      const result = await response.json();

      expect(result.success).toBe(true);

      // --------------------------------------------------------
      // 4. Verify Supabase
      // --------------------------------------------------------

      const {
        data: updatedMessage,
        error: readError,
      } = await supabase
        .from("messages")
        .select("id, status")
        .eq("id", insertedMessage!.id)
        .single();

      expect(readError).toBeNull();
      expect(updatedMessage?.status).toBe("read");
    });
  },
);

  it("edits my own message content", async () => {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
  );

  const conversationId = `edit-${Date.now()}`;
  createdConversationIds.push(conversationId);
  const originalContent = `Original message ${Date.now()}`;
  const editedContent = "Edited message content";

  // --------------------------------------------------------
  // 1. Create a conversation
  // --------------------------------------------------------

  const { data: conversation, error: conversationError } = await supabase
    .from("conversations")
    .insert({
      id: conversationId,
      name: "Edit Message Test",
      fallback: "E",
      online: false,
    })
    .select("id")
    .single();

  expect(conversationError).toBeNull();
  expect(conversation).not.toBeNull();

  // --------------------------------------------------------
  // 2. Create my own message
  // --------------------------------------------------------

  const {
    data: insertedMessage,
    error: insertError,
  } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: "test-user-id",
      content: originalContent,
      status: "sent",
    })
    .select("id, content, sender_id")
    .single();

  expect(insertError).toBeNull();
  expect(insertedMessage).not.toBeNull();
  expect(insertedMessage?.content).toBe(originalContent);
  expect(insertedMessage?.sender_id).toBe("test-user-id");

  // --------------------------------------------------------
  // 3. Call PATCH API
  // --------------------------------------------------------

  const request = new Request(
    `http://localhost:3000/api/conversations/${conversationId}/messages`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messageIds: [insertedMessage!.id],
        content: editedContent,
      }),
    },
  );

  const response = await PATCH(request, {
    params: Promise.resolve({
      conversationId,
    }),
  });

  // --------------------------------------------------------
  // 4. Verify API response
  // --------------------------------------------------------

  expect(response.status).toBe(200);

  const result = await response.json();

  expect(result.success).toBe(true);

  // --------------------------------------------------------
  // 5. Verify Supabase
  // --------------------------------------------------------

  const {
    data: updatedMessage,
    error: updateError,
  } = await supabase
    .from("messages")
    .select("id, content")
    .eq("id", insertedMessage!.id)
    .single();

  expect(updateError).toBeNull();
  expect(updatedMessage?.content).toBe(editedContent);
});

  it("does not mark my own message as read", async () => {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
  );

  const conversationId = `read-own-${Date.now()}`;
  createdConversationIds.push(conversationId);

  const { data: conversation } = await supabase
    .from("conversations")
    .insert({
      id: conversationId,
      name: "Read Own Test",
      fallback: "R",
      online: false,
    })
    .select("id")
    .single();

  expect(conversation).not.toBeNull();

  const { data: insertedMessage, error: insertError } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: "test-user-id",
      content: "My own message",
      status: "sent",
    })
    .select("id, status")
    .single();

  expect(insertError).toBeNull();
  expect(insertedMessage).not.toBeNull();

  const request = new Request(
    `http://localhost:3000/api/conversations/${conversationId}/messages`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messageIds: [insertedMessage!.id],
      }),
    },
  );

  const response = await PATCH(request, {
    params: Promise.resolve({ conversationId }),
  });

  expect(response.status).toBe(200);

  const { data: messageAfterPatch } = await supabase
    .from("messages")
    .select("id, status")
    .eq("id", insertedMessage!.id)
    .single();

  expect(messageAfterPatch?.status).toBe("sent");
});

  it("marks a message as delivered", async () => {
  const conversationId = TEST_CONVERSATION_ID;
  const testContent = `DELIVERED TDD message ${Date.now()}`;

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
  );

  const {
    data: insertedMessage,
    error: insertError,
  } = await supabase
    .from("messages")
    .insert({
      conversation_id: conversationId,
      sender_id: "other-user-id",
      content: testContent,
      status: "sent",
    })
    .select(
      "id, conversation_id, sender_id, content, status",
    )
    .single();

  expect(insertError).toBeNull();
  expect(insertedMessage).not.toBeNull();
  expect(insertedMessage?.status).toBe("sent");

  const request = new Request(
    `http://localhost:3000/api/conversations/${conversationId}/messages`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messageIds: [insertedMessage!.id],
        status: "delivered",
      }),
    },
  );

  const response = await PATCH(request, {
    params: Promise.resolve({
      conversationId,
    }),
  });

  expect(response.status).toBe(200);

  const result = await response.json();

  expect(result.success).toBe(true);

  const {
    data: updatedMessage,
    error: readError,
  } = await supabase
    .from("messages")
    .select("id, status")
    .eq("id", insertedMessage!.id)
    .single();

  expect(readError).toBeNull();
  expect(updatedMessage?.status).toBe("delivered");
});

   it("creates an image-only message", async () => {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SECRET_KEY!,
  );

  const conversationId = `image-message-${Date.now()}`;
  createdConversationIds.push(conversationId);
  const imagePath =
    `test-user-id/${conversationId}/image.png`;

  const supabaseUrl =
    process.env.NEXT_PUBLIC_SUPABASE_URL!;

  const supabaseSecretKey =
    process.env.SUPABASE_SECRET_KEY!;

  // ----------------------------------------------------------
  // 1. Create test conversation
  // ----------------------------------------------------------

  const { error: conversationError } =
    await supabase
      .from("conversations")
      .insert({
        id: conversationId,
        name: "Image Message Test",
        fallback: "I",
        online: false,
      });

  expect(conversationError).toBeNull();

  try {
    // --------------------------------------------------------
    // 2. Upload a real PNG object to Supabase Storage
    // --------------------------------------------------------

    const pngBytes = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
      "base64",
    );

    const uploadResponse = await fetch(
      `${supabaseUrl}/storage/v1/object/message-images/${imagePath}`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${supabaseSecretKey}`,
          apikey: supabaseSecretKey,
          "Content-Type": "image/png",
          "x-upsert": "true",
        },
        body: pngBytes,
      },
    );

    expect(uploadResponse.ok).toBe(true);

    // --------------------------------------------------------
    // 3. Create image-only message
    // --------------------------------------------------------

    const request = new Request(
      `http://localhost:3000/api/conversations/${conversationId}/messages`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          imagePath,
        }),
      },
    );

    const response = await POST(request, {
      params: Promise.resolve({
        conversationId,
      }),
    });

    expect(response.status).toBe(201);

    // --------------------------------------------------------
    // 4. Verify API response
    // --------------------------------------------------------

    const result = await response.json();

    expect(result.success).toBe(true);

    expect(result.data.imageUrl).toEqual(
      expect.stringContaining(
        "/storage/v1/object/sign/message-images/",
      ),
    );

    // Image-only message has no text.
    // API converts NULL content → ""
    expect(result.data.text).toBe("");

    // --------------------------------------------------------
    // 5. Verify database
    // --------------------------------------------------------

    const { data, error } = await supabase
      .from("messages")
      .select(
        "id, conversation_id, sender_id, content, image_url, status",
      )
      .eq("conversation_id", conversationId)
      .eq("image_url", imagePath)
      .maybeSingle();

    expect(error).toBeNull();
    expect(data).not.toBeNull();

    expect(data?.conversation_id).toBe(
      conversationId,
    );

    expect(data?.sender_id).toBe(
      "test-user-id",
    );

    expect(data?.content).toBeNull();

    expect(data?.image_url).toBe(
      imagePath,
    );

    expect(data?.status).toBe("sent");
  } finally {
    // --------------------------------------------------------
    // 6. Cleanup Storage object
    // --------------------------------------------------------

    await supabase.storage
      .from("message-images")
      .remove([imagePath]);

    // --------------------------------------------------------
    // 7. Cleanup test conversation
    // --------------------------------------------------------

    await supabase
      .from("conversations")
      .delete()
      .eq("id", conversationId);
  }
});

describe("conversation membership", () => {
  it("GET returns 403 when the user is not a member", async () => {
    mockCheckMembership.mockResolvedValueOnce({
      ok: false,
      status: 403,
      message: "You are not a member of this conversation",
    } as never);

    const response = await GET(
      new Request(
        `http://localhost:3000/api/conversations/${TEST_CONVERSATION_ID}/messages`,
      ),
      {
        params: Promise.resolve({
          conversationId: TEST_CONVERSATION_ID,
        }),
      },
    );

    expect(response.status).toBe(403);
  });

  it("POST returns 403 when the user is not a member", async () => {
    mockCheckMembership.mockResolvedValueOnce({
      ok: false,
      status: 403,
      message: "You are not a member of this conversation",
    } as never);

    const response = await POST(
      new Request(
        `http://localhost:3000/api/conversations/${TEST_CONVERSATION_ID}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: "Not allowed" }),
        },
      ),
      {
        params: Promise.resolve({
          conversationId: TEST_CONVERSATION_ID,
        }),
      },
    );

    expect(response.status).toBe(403);
  });

  it("POST rejects an image path outside the sender's folder", async () => {
    const response = await POST(
      new Request(
        `http://localhost:3000/api/conversations/${TEST_CONVERSATION_ID}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imagePath: "another-user/sopheak/photo.png",
          }),
        },
      ),
      {
        params: Promise.resolve({
          conversationId: TEST_CONVERSATION_ID,
        }),
      },
    );

    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("Invalid image path");
  });
});

describe("location messages", () => {
  const send = (body: unknown) =>
    POST(
      new Request(
        `http://localhost:3000/api/conversations/${TEST_CONVERSATION_ID}/messages`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
      ),
      { params: Promise.resolve({ conversationId: TEST_CONVERSATION_ID }) },
    );

  it("saves a location with its preview text", async () => {
    const response = await send({
      location: { lat: 11.556213456, lng: 104.928201, accuracy: 18.4 },
    });

    expect(response.status).toBe(201);
    const { data: message } = await response.json();

    expect(message.location).toEqual({ lat: 11.55621, lng: 104.9282, accuracy: 18 });
    expect(message.text).toBe("");
    expect(message.summary).toBe("📍 Location");

    const { data } = await createAdminClient()
      .from("messages")
      .select("content, location")
      .eq("id", message.id)
      .single();

    expect(data).toEqual({
      content: "📍 Location",
      location: { lat: 11.55621, lng: 104.9282, accuracy: 18 },
    });
  });

  it("rejects coordinates out of range", async () => {
    const response = await send({ location: { lat: 91, lng: 0 } });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("Invalid location");
  });

  it("rejects a location sent together with text", async () => {
    const response = await send({ text: "here", location: { lat: 1, lng: 2 } });

    expect(response.status).toBe(400);
    expect((await response.json()).message).toBe("Invalid location");
  });
});
