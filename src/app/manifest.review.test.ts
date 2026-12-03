// @vitest-environment node
import { describe, expect, it } from "vitest";
import manifest from "./manifest";

/*
 * Review follow-up (task 4 slice C): the manifest sets id "/" so the installed app keeps a stable
 * identity even if start_url changes later.
 */
describe("manifest (review follow-ups)", () => {
  it('has id "/"', () => {
    expect(manifest().id).toBe("/");
  });
});
