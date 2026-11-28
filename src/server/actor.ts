import { forbidden } from "./errors";

export type Role = "admin" | "manager" | "staff";

export interface Actor {
  id: string;
  role: Role;
  kind: "user" | "api" | "system";
  name?: string;
}

export const SYSTEM: Actor = { id: "00000000-0000-0000-0000-000000000000", role: "admin", kind: "system" };

export type Permission =
  | "admin" // users, rates, settings, lock date, custom fields, skills, service lines
  | "manage" // clients, projects, templates, structure of tasks, anyone's time
  | "see_money" // charge values in reports
  | "see_cost"; // cost rates and margin

const grants: Record<Role, Permission[]> = {
  admin: ["admin", "manage", "see_money", "see_cost"],
  manager: ["manage", "see_money"],
  staff: [],
};

export function can(actor: Actor, perm: Permission): boolean {
  return grants[actor.role].includes(perm);
}

export function assertCan(actor: Actor, perm: Permission): void {
  if (!can(actor, perm)) throw forbidden();
}

export const isSystem = (a: Actor) => a.kind === "system";
