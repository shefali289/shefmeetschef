import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import ImportAllButton, { type ImportBatchResult } from "./ImportAllButton";

const batch = (over: Partial<ImportBatchResult> = {}): ImportBatchResult => ({
  imported: 1,
  noRecipe: 0,
  failed: 0,
  remaining: 0,
  ...over,
});

describe("ImportAllButton", () => {
  it("repeats the import until nothing is waiting", async () => {
    const action = vi
      .fn<() => Promise<ImportBatchResult>>()
      .mockResolvedValueOnce(batch({ imported: 2, remaining: 5 }))
      .mockResolvedValueOnce(batch({ imported: 1, noRecipe: 1, remaining: 2 }))
      .mockResolvedValueOnce(batch({ imported: 2, remaining: 0 }));
    render(<ImportAllButton action={action} />);
    fireEvent.click(screen.getByRole("button", { name: "Import all" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/All done/));
    expect(action).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("status")).toHaveTextContent("5 imported, 1 with no recipe, 0 failed");
  });

  it("shows progress while running and can be stopped", async () => {
    let release: (r: ImportBatchResult) => void = () => {};
    const action = vi.fn(
      () =>
        new Promise<ImportBatchResult>((resolve) => {
          release = resolve;
        }),
    );
    render(<ImportAllButton action={action} />);
    fireEvent.click(screen.getByRole("button", { name: "Import all" }));
    expect(screen.getByRole("status")).toHaveTextContent(/Importing/);
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    await act(async () => release(batch({ imported: 1, remaining: 10 })));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/Stopped/));
    expect(action).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("status")).toHaveTextContent("10 still waiting");
  });

  it("stops and shows the reason when a batch reports an error", async () => {
    const action = vi.fn(async () => batch({ imported: 0, remaining: 4, error: "Gemini request failed with status 429" }));
    render(<ImportAllButton action={action} />);
    fireEvent.click(screen.getByRole("button", { name: "Import all" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/429/));
    expect(action).toHaveBeenCalledTimes(1);
  });

  it("stops after three rounds in a row that make no progress", async () => {
    const action = vi.fn(async () => batch({ imported: 0, failed: 1, remaining: 4 }));
    render(<ImportAllButton action={action} />);
    fireEvent.click(screen.getByRole("button", { name: "Import all" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/keep failing/));
    expect(action).toHaveBeenCalledTimes(3);
  });

  it("stops when the action itself throws (for example the page was signed out)", async () => {
    const action = vi.fn(async () => {
      throw new Error("network");
    });
    render(<ImportAllButton action={action} />);
    fireEvent.click(screen.getByRole("button", { name: "Import all" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/stopped/i));
    expect(screen.getByRole("button", { name: "Import all" })).toBeEnabled();
  });

  it("sends the posts that failed so far, so the next batch moves past them", async () => {
    const action = vi
      .fn<(tryLast: string[]) => Promise<ImportBatchResult>>()
      .mockResolvedValueOnce(batch({ imported: 0, failed: 1, remaining: 5, failedKeys: ["instagram:9"] }))
      .mockResolvedValueOnce(batch({ imported: 1, remaining: 0 }));
    render(<ImportAllButton action={action} />);
    fireEvent.click(screen.getByRole("button", { name: "Import all" }));
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/All done/));
    expect(action.mock.calls[0][0]).toEqual([]);
    expect(action.mock.calls[1][0]).toEqual(["instagram:9"]);
  });
});
