import { redirect } from "next/navigation";
import { HttpError, session } from "../../lib/auth";
import { PolarisRuntime } from "../ui";
import Operations from "./operations";

export default async function ConsolePage() {
  const { admin } = await session().catch((error: unknown) => {
    if (error instanceof HttpError && error.status === 401) redirect("/");
    throw error;
  });

  return (
    <PolarisRuntime>
      <Operations
        actor={{ id: admin.id, email: admin.email, role: admin.role }}
      />
    </PolarisRuntime>
  );
}
