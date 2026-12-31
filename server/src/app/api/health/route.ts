import { db } from "@/lib/db.ts";

export const dynamic = "force-dynamic";

export function GET(): Response {
  db().prepare("SELECT 1").get();
  return new Response("ok");
}
