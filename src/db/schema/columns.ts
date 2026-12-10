import { timestamp, customType } from "drizzle-orm/pg-core";
import { decryptSecret, encryptSecret } from "../../lib/secrets";

// Column helpers shared by every schema file.

export const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });
export const createdAt = () => ts("created_at").notNull().defaultNow();

// Vendor tokens and signing secrets: AES-GCM on the way in, decrypted on
// the way out, so a copy of the database alone does not hand them over.
export const secretText = customType<{ data: string; driverData: string }>({
  dataType: () => "text",
  toDriver: (v) => encryptSecret(v),
  fromDriver: (v) => decryptSecret(v),
});
