// Loaded before the server in the Docker image. Node ends every request that
// takes more than 5 minutes, which is too short for a big APK over a slow
// connection, and Next.js has no setting for it.
import { Server } from "node:http";

export const maxRequestTime = 2 * 3_600_000;

const listen = Server.prototype.listen;
Server.prototype.listen = function (this: Server, ...options: unknown[]) {
  this.requestTimeout = maxRequestTime;
  return Reflect.apply(listen, this, options);
} as typeof listen;
