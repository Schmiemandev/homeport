import Link from "next/link";
import { requireAdmin } from "@/lib/http.ts";
import { logOutAction } from "../login/actions.ts";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (
    <>
      <header className="bar">
        <Link href="/" className="brand">
          <img src="/icon.svg" alt="" width={28} height={28} />
          homeport
        </Link>
        <form action={logOutAction}>
          <button>Log out</button>
        </form>
      </header>
      <main>{children}</main>
    </>
  );
}
