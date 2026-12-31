import { createServer } from "node:http";
import { expect, test } from "vitest";
import { maxRequestTime } from "../scripts/slow-uploads.ts";

test("the server gives a slow upload more time than Node does by itself", async () => {
  const server = createServer();
  expect(server.requestTimeout).toBeLessThan(maxRequestTime);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  expect(server.requestTimeout).toBe(maxRequestTime);
  server.close();
});
