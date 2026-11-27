import { redirect } from "next/navigation";
import { HttpError, session } from "../lib/auth";
import SignIn from "./sign-in";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string | string[] }>;
}) {
  const { setup } = await searchParams;
  const enrolling = Boolean(Array.isArray(setup) ? setup[0] : setup);
  if (!enrolling) {
    try {
      await session();
    } catch (error) {
      if (error instanceof HttpError && error.status === 401) {
        return <SignIn />;
      }
      throw error;
    }
    redirect("/console");
  }
  return <SignIn enrolling />;
}
