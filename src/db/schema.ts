import { integer, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/** Every real viewer accepted from a TikTok JOIN event (deduplicated per session). */
export const viewers = pgTable(
  "viewers",
  {
    id: serial("id").primaryKey(),
    sessionId: text("session_id").notNull(),
    userKey: text("user_key").notNull(),
    uniqueId: text("unique_id").notNull(),
    nickname: text("nickname").notNull(),
    avatarUrl: text("avatar_url"),
    seq: integer("seq").notNull(),
    status: text("status").notNull().default("waiting"),
    joinedAt: timestamp("joined_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("viewers_session_user_idx").on(t.sessionId, t.userKey)],
);

/** Every driving license that was issued by the office. */
export const licenses = pgTable("licenses", {
  id: serial("id").primaryKey(),
  licenseNo: text("license_no").notNull().unique(),
  sessionId: text("session_id").notNull(),
  uniqueId: text("unique_id").notNull(),
  nickname: text("nickname").notNull(),
  avatarUrl: text("avatar_url"),
  vehicleId: text("vehicle_id").notNull(),
  vehicleName: text("vehicle_name").notNull(),
  category: text("category").notNull(),
  licenseClass: text("license_class").notNull(),
  source: text("source").notNull().default("live"),
  issuedAt: timestamp("issued_at").notNull().defaultNow(),
});
