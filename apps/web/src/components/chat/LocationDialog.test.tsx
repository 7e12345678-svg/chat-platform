import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LocationCard } from "./LocationCard";
import { LocationDialog } from "./LocationDialog";

type Success = (position: GeolocationPosition) => void;
type Failure = (error: GeolocationPositionError) => void;

const getCurrentPosition = vi.fn<(success: Success, failure: Failure, options?: PositionOptions) => void>();

function position(lat: number, lng: number, accuracy: number) {
  return { coords: { latitude: lat, longitude: lng, accuracy } } as GeolocationPosition;
}

beforeEach(() => {
  getCurrentPosition.mockReset();
  vi.stubGlobal("isSecureContext", true);
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: { getCurrentPosition },
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("LocationDialog", () => {
  it("shows the found position and sends it", async () => {
    getCurrentPosition.mockImplementation((success) => success(position(11.556213, 104.928201, 12.4)));
    const onSend = vi.fn(async () => null);
    const onClose = vi.fn();

    render(<LocationDialog onClose={onClose} onSend={onSend} />);

    expect(await screen.findByRole("img", { name: "Map at 11.55621, 104.92820" })).toBeTruthy();
    expect(screen.getByText("Accurate to about 12 m")).toBeTruthy();
    expect(getCurrentPosition.mock.calls[0][2]).toMatchObject({ enableHighAccuracy: true });

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });

    expect(onSend).toHaveBeenCalledWith({ lat: 11.55621, lng: 104.9282, accuracy: 12 });
    expect(onClose).toHaveBeenCalled();
  });

  it("keeps the dialog open and shows the error when sending fails", async () => {
    getCurrentPosition.mockImplementation((success) => success(position(1, 2, 5)));
    const onClose = vi.fn();

    render(<LocationDialog onClose={onClose} onSend={async () => "Could not send the location"} />);

    await screen.findByRole("img");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });

    expect(screen.getByRole("alert").textContent).toBe("Could not send the location");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("explains a blocked permission and can try again", async () => {
    getCurrentPosition.mockImplementationOnce((_success, failure) =>
      failure({ code: 1, message: "denied" } as GeolocationPositionError),
    );

    render(<LocationDialog onClose={vi.fn()} onSend={vi.fn(async () => null)} />);

    expect((await screen.findByRole("alert")).textContent).toContain("Location access is blocked");
    expect((screen.getByRole("button", { name: "Send" }) as HTMLButtonElement).disabled).toBe(true);

    getCurrentPosition.mockImplementationOnce((success) => success(position(1, 2, 5)));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByRole("img")).toBeTruthy();
    expect(getCurrentPosition).toHaveBeenCalledTimes(2);
  });

  it("says why on a page that is not https", async () => {
    vi.stubGlobal("isSecureContext", false);

    render(<LocationDialog onClose={vi.fn()} onSend={vi.fn(async () => null)} />);

    expect((await screen.findByRole("alert")).textContent).toContain("https");
    expect(getCurrentPosition).not.toHaveBeenCalled();
  });
});

describe("LocationCard", () => {
  it("links to the point in a maps app", () => {
    render(<LocationCard location={{ lat: 11.5562, lng: 104.9282, accuracy: 20 }} />);

    const link = screen.getAllByRole("link")[0] as HTMLAnchorElement;
    expect(link.href).toBe("https://www.google.com/maps/search/?api=1&query=11.5562,104.9282");
    expect(link.target).toBe("_blank");
    expect(screen.getByText(/11\.55620, 104\.92820/)).toBeTruthy();
  });
});
