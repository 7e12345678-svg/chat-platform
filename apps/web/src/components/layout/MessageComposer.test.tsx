import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  detectMentionQuery,
  filterMentionCandidates,
  MessageComposer,
} from "./MessageComposer";

// Every test here: the photo preview needs a blob: URL. jsdom has none,
// and Vitest's stand-in can't read a jsdom File's bytes from jsdom 31 on.
beforeEach(() => {
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("MessageComposer", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("opens an image file input from the attachment button", () => {
    const clickSpy = vi
      .spyOn(HTMLInputElement.prototype, "click")
      .mockImplementation(() => {});

    render(
      <MessageComposer
        onSendMessage={vi.fn()}
      />,
    );

    const attachmentButton = screen.getByRole(
      "button",
      { name: "Attach file" },
    );

    const fileInput =
      screen.getByLabelText("Attach image");

    expect(fileInput.getAttribute("type")).toBe(
      "file",
    );

    expect(
      fileInput.getAttribute("accept"),
    ).toContain("image/jpeg,image/png,image/webp,image/gif");

    // Documents can be attached too.
    expect(fileInput.getAttribute("accept")).toContain("application/pdf");

    expect(
      fileInput.classList.contains("sr-only"),
    ).toBe(true);

    fireEvent.click(attachmentButton);

    expect(clickSpy).toHaveBeenCalledTimes(1);

    clickSpy.mockRestore();
  });

  it("clears the typing timer when unmounted", () => {
    vi.useFakeTimers();

    const onTypingChange = vi.fn();

    const { unmount } = render(
      <MessageComposer
        onSendMessage={vi.fn()}
        onTypingChange={onTypingChange}
      />,
    );

    const textarea = screen.getByRole(
      "textbox",
      { name: "Message" },
    );

    fireEvent.change(textarea, {
      target: { value: "Hello" },
    });

    expect(
      onTypingChange,
    ).toHaveBeenCalledWith(true);

    onTypingChange.mockClear();

    unmount();

    vi.advanceTimersByTime(1500);

    expect(
      onTypingChange,
    ).not.toHaveBeenCalledWith(false);
  });

  it("stops typing after 1500ms of inactivity", () => {
    vi.useFakeTimers();

    const onTypingChange = vi.fn();

    render(
      <MessageComposer
        onSendMessage={vi.fn()}
        onTypingChange={onTypingChange}
      />,
    );

    const textarea = screen.getByRole(
      "textbox",
      { name: "Message" },
    );

    fireEvent.change(textarea, {
      target: { value: "Hello" },
    });

    expect(
      onTypingChange,
    ).toHaveBeenCalledWith(true);

    onTypingChange.mockClear();

    vi.advanceTimersByTime(1499);

    expect(
      onTypingChange,
    ).not.toHaveBeenCalledWith(false);

    vi.advanceTimersByTime(1);

    expect(
      onTypingChange,
    ).toHaveBeenCalledWith(false);
  });

  it("notifies the parent when an image is selected", () => {
    const onSelectFile = vi.fn();

    render(
      <MessageComposer
        onSendMessage={vi.fn()}
        onSelectFile={onSelectFile}
      />,
    );

    const fileInput = screen.getByLabelText(
      "Attach image",
    );

    const file = new File(
      ["image-data"],
      "photo.png",
      { type: "image/png" },
    );

    Object.defineProperty(fileInput, "files", {
      value: [file],
      configurable: true,
    });

    fireEvent.change(fileInput);

    expect(onSelectFile).toHaveBeenCalledWith(file);
  });

  it("sends an image-only message", async () => {
  const onSendMessage = vi.fn();
  const onSelectFile = vi.fn();

  render(
    <MessageComposer
      onSendMessage={onSendMessage}
      onSelectFile={onSelectFile}
    />,
  );

  const fileInput =
    screen.getByLabelText("Attach image");

  const file = new File(
    ["image-data"],
    "photo.png",
    {
      type: "image/png",
    },
  );

  Object.defineProperty(
    fileInput,
    "files",
    {
      value: [file],
      configurable: true,
    },
  );

  /* --------------------------------------------------------
   * Select image
   * -------------------------------------------------------- */
  fireEvent.change(fileInput);

  expect(
    onSelectFile,
  ).toHaveBeenCalledWith(file);

  /* --------------------------------------------------------
   * Send image WITHOUT text
   * -------------------------------------------------------- */

  const sendButton =
    screen.getByRole("button", {
      name: /send/i,
    });

  expect(
    (sendButton as HTMLButtonElement).disabled,
  ).toBe(false);

  fireEvent.click(sendButton);

  await waitFor(() => {
    expect(
      onSendMessage,
    ).toHaveBeenCalledWith(
      "",
      file,
    );
  });
});

});

describe("MessageComposer file attachments", () => {
  afterEach(() => {
    cleanup();
  });

  it("sends a PDF with a name/size preview instead of an image preview", async () => {
    const onSendMessage = vi.fn();

    render(
      <MessageComposer
        onSendMessage={onSendMessage}
        onTypingChange={vi.fn()}
      />,
    );

    const pdf = new File(["%PDF-1.4"], "report.pdf", { type: "application/pdf" });

    fireEvent.change(screen.getByLabelText("Attach image"), {
      target: { files: [pdf] },
    });

    expect(screen.getByText("report.pdf")).toBeTruthy();
    expect(screen.queryByAltText("Image preview")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /send/i }));

    expect(onSendMessage).toHaveBeenCalledWith("", pdf);
  });

  it("takes a big camera photo (made smaller when it's sent), but not a big GIF", () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);
    vi.stubGlobal("createImageBitmap", vi.fn());
    const big = (name: string, type: string) => {
      const file = new File(["x"], name, { type });
      Object.defineProperty(file, "size", { value: 8 * 1024 * 1024 });
      return file;
    };
    const onSendMessage = vi.fn();
    render(<MessageComposer onSendMessage={onSendMessage} onTypingChange={vi.fn()} />);

    fireEvent.change(screen.getByLabelText("Attach image"), { target: { files: [big("moving.gif", "image/gif")] } });
    expect(alertSpy).toHaveBeenCalledWith("Images must be 5 MB or smaller");

    alertSpy.mockClear();
    const photo = big("camera.jpg", "image/jpeg");
    fireEvent.change(screen.getByLabelText("Attach image"), { target: { files: [photo] } });
    fireEvent.click(screen.getByRole("button", { name: /send/i }));
    expect(alertSpy).not.toHaveBeenCalled();
    expect(onSendMessage).toHaveBeenCalledWith("", photo);

    alertSpy.mockRestore();
    vi.unstubAllGlobals();
  });

  it("rejects unsupported files", () => {
    const alertSpy = vi.spyOn(window, "alert").mockImplementation(() => undefined);

    render(
      <MessageComposer onSendMessage={vi.fn()} onTypingChange={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText("Attach image"), {
      target: { files: [new File(["<html>"], "page.html", { type: "text/html" })] },
    });

    expect(alertSpy).toHaveBeenCalledWith("This file type is not supported");
    expect(screen.queryByText("page.html")).toBeNull();

    alertSpy.mockRestore();
  });
});

describe("MessageComposer mentions + voice", () => {
  afterEach(cleanup);

  const members = [
    { id: "u1", username: "dara", displayName: "Dara" },
    { id: "u2", username: "sok", displayName: "Sok Chan" },
  ];

  it("detects the @query before the cursor", () => {
    expect(detectMentionQuery("hi @da", 6)).toEqual({ start: 3, query: "da" });
    expect(detectMentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(detectMentionQuery("mail@da", 7)).toBeNull();
  });

  it("filters by username or display name", () => {
    expect(filterMentionCandidates(members, "cha").map((m) => m.id)).toEqual(["u2"]);
    expect(filterMentionCandidates(members, "").length).toBe(2);
  });

  it("suggests members and inserts @username with Enter", () => {
    const onSendMessage = vi.fn();

    render(
      <MessageComposer onSendMessage={onSendMessage} mentionCandidates={members} />,
    );

    const textarea = screen.getByLabelText("Message") as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: "hi @so", selectionStart: 6 } });

    expect(screen.getByRole("option", { name: /Sok Chan/ })).toBeTruthy();

    fireEvent.keyDown(textarea, { key: "Enter" });

    expect(textarea.value).toBe("hi @sok ");
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it("shows the mic button only when there is nothing to send", () => {
    render(<MessageComposer onSendMessage={vi.fn()} onSendVoice={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Record voice message" })).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "hey" } });

    expect(screen.queryByRole("button", { name: "Record voice message" })).toBeNull();
    expect(screen.getByRole("button", { name: "Send message" })).toBeTruthy();
  });

  it("reports when voice recording is not supported", async () => {
    const onError = vi.fn();

    render(<MessageComposer onSendMessage={vi.fn()} onSendVoice={vi.fn()} onError={onError} />);

    fireEvent.click(screen.getByRole("button", { name: "Record voice message" }));

    await waitFor(() => expect(onError).toHaveBeenCalledWith(expect.stringMatching(/not supported/i)));
  });
});

describe("MessageComposer in a chat that only takes text", () => {
  afterEach(cleanup);

  it("has no way to attach a photo or file", () => {
    render(<MessageComposer onSendMessage={vi.fn()} onSendSticker={vi.fn()} canAttach={false} />);

    expect(screen.queryByRole("button", { name: "Attach file" })).toBeNull();
    expect(screen.queryByLabelText("Attach image")).toBeNull();
    expect(screen.getByRole("button", { name: "Stickers and GIFs" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Message" })).toBeTruthy();
  });
});

describe("MessageComposer picker buttons", () => {
  afterEach(cleanup);

  it("offers stickers and GIFs but no separate emoji picker", () => {
    render(<MessageComposer onSendMessage={vi.fn()} onSendSticker={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Stickers and GIFs" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add emoji" })).toBeNull();
  });
});

describe("MessageComposer: schedule a message for later", () => {
  afterEach(cleanup);

  const type = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Message" }), { target: { value } });

  it("offers it for written text only, and only where the chat allows it", () => {
    const { unmount } = render(<MessageComposer onSendMessage={vi.fn()} onScheduleMessage={vi.fn()} />);

    expect(screen.queryByRole("button", { name: "Schedule message" })).toBeNull();
    type("See you tomorrow");
    expect(screen.getByRole("button", { name: "Schedule message" })).toBeTruthy();
    type("   ");
    expect(screen.queryByRole("button", { name: "Schedule message" })).toBeNull();
    unmount();

    render(<MessageComposer onSendMessage={vi.fn()} />);
    type("See you tomorrow");
    expect(screen.queryByRole("button", { name: "Schedule message" })).toBeNull();
  });

  it("schedules the text at the chosen time and empties the box", async () => {
    const onSendMessage = vi.fn();
    const onScheduleMessage = vi.fn<(text: string, at: Date) => Promise<string | null>>(async () => null);
    render(<MessageComposer onSendMessage={onSendMessage} onScheduleMessage={onScheduleMessage} />);

    type("  Happy birthday!  ");
    fireEvent.click(screen.getByRole("button", { name: "Schedule message" }));
    await screen.findByRole("dialog", { name: "Schedule message" });
    fireEvent.click(screen.getByRole("button", { name: "Tomorrow at 9 AM" }));
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    const [text, at] = onScheduleMessage.mock.calls[0];
    expect(text).toBe("Happy birthday!");
    expect([at.getHours(), at.getMinutes()]).toEqual([9, 0]);
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("");
    expect(onSendMessage).not.toHaveBeenCalled();
  });

  it("on a phone, makes room to see the text: poll and location step aside while typing", () => {
    render(
      <MessageComposer
        onSendMessage={vi.fn()}
        onScheduleMessage={vi.fn()}
        onCreatePoll={vi.fn()}
        onSendLocation={vi.fn()}
      />,
    );
    const poll = screen.getByRole("button", { name: "Create poll" });
    const location = screen.getByRole("button", { name: "Send location" });

    expect(poll.className).not.toContain("max-sm:hidden");
    type("See you at 9");
    expect(poll.className).toContain("max-sm:hidden");
    expect(location.className).toContain("max-sm:hidden");
    type("");
    expect(location.className).not.toContain("max-sm:hidden");
  });

  it("keeps the text when it can't be scheduled", async () => {
    render(
      <MessageComposer onSendMessage={vi.fn()} onScheduleMessage={vi.fn(async () => "You can't message this person.")} />,
    );

    type("Hello?");
    fireEvent.click(screen.getByRole("button", { name: "Schedule message" }));
    await screen.findByRole("dialog", { name: "Schedule message" });
    fireEvent.click(screen.getByRole("button", { name: "Schedule" }));

    expect((await screen.findByRole("alert")).textContent).toBe("You can't message this person.");
    expect((screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement).value).toBe("Hello?");
  });
});

describe("MessageComposer: drafts", () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(cleanup);

  const box = () => screen.getByRole("textbox", { name: "Message" }) as HTMLTextAreaElement;
  const type = (value: string) => fireEvent.change(box(), { target: { value } });

  it("keeps unsent text for its own chat", () => {
    const { rerender } = render(<MessageComposer key="a" draftKey="a" onSendMessage={vi.fn()} />);
    type("half a sent");

    rerender(<MessageComposer key="b" draftKey="b" onSendMessage={vi.fn()} />);
    expect(box().value).toBe("");

    rerender(<MessageComposer key="a2" draftKey="a" onSendMessage={vi.fn()} />);
    expect(box().value).toBe("half a sent");
  });

  it("forgets the draft once sent", () => {
    const onSendMessage = vi.fn();
    const { unmount } = render(<MessageComposer draftKey="a" onSendMessage={onSendMessage} />);
    type("hello");
    fireEvent.keyDown(box(), { key: "Enter" });
    expect(onSendMessage).toHaveBeenCalledWith("hello", undefined);
    unmount();

    render(<MessageComposer draftKey="a" onSendMessage={vi.fn()} />);
    expect(box().value).toBe("");
  });

  it("keeps a picked @mention in the draft", () => {
    const { unmount } = render(
      <MessageComposer
        draftKey="a"
        onSendMessage={vi.fn()}
        mentionCandidates={[{ id: "1", username: "dara", displayName: "Dara" }]}
      />,
    );
    type("@da");
    fireEvent.keyDown(box(), { key: "Enter" });
    unmount();

    render(<MessageComposer draftKey="a" onSendMessage={vi.fn()} />);
    expect(box().value).toBe("@dara ");
  });
});
