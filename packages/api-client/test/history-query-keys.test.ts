import { QueryClient } from "@tanstack/react-query";
import { expect, it } from "vitest";

import { queryKeys } from "../src/react-core";

it("keeps different history limits separate while invalidating every list", async () => {
  const client = new QueryClient();
  for (const [prefix, list] of [
    [queryKeys.practiceSessions, queryKeys.practiceSessionsList],
    [queryKeys.attempts, queryKeys.attemptsList],
    [queryKeys.tutorSessions, queryKeys.tutorSessionsList],
  ] as const) {
    client.setQueryData(list(20), ["short"]);
    client.setQueryData(list(100), ["long"]);
    expect(client.getQueryData(list(20))).toEqual(["short"]);
    expect(client.getQueryData(list(100))).toEqual(["long"]);
    await client.invalidateQueries({ queryKey: prefix(), refetchType: "none" });
    expect(client.getQueryState(list(20))?.isInvalidated).toBe(true);
    expect(client.getQueryState(list(100))?.isInvalidated).toBe(true);
  }
});
