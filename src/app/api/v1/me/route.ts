import { api } from "@/server/api";
import { getUser } from "@/server/services/admin";

export const GET = api(async ({ actor }) => {
  const u = await getUser(actor.id);
  return { id: actor.id, name: u?.name, email: u?.email, role: actor.role };
});
