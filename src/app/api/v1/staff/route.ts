import { api } from "@/server/api";
import { listSkills, listStaff } from "@/server/services/admin";

export const GET = api(async ({ actor }) => ({ staff: await listStaff(actor), skills: await listSkills() }));
