import { getDb, type Tx } from "@/db";
import { translateDbError } from "./errors";

/** Runs fn in a single database transaction. Any thrown error rolls everything back. */
export async function inTx<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  try {
    return await getDb().transaction(fn);
  } catch (err) {
    throw translateDbError(err);
  }
}

/** Read-only helper that still translates DB errors. */
export async function read<T>(fn: (db: Tx) => Promise<T>): Promise<T> {
  try {
    return await fn(getDb());
  } catch (err) {
    throw translateDbError(err);
  }
}
