import Link from "next/link";
import { connection } from "next/server";
import { getClients } from "@/lib/settings";

const linkClass = "whitespace-nowrap rounded-md px-2.5 py-1.5 text-ink-2 hover:bg-hover hover:text-ink";

export async function ClientNav() {
  await connection();
  const clients = await getClients();
  return (
    <>
      {clients.map((c) => (
        <Link key={c.slug} href={`/clients/${c.slug}`} className={linkClass}>
          {c.name}
        </Link>
      ))}
    </>
  );
}
