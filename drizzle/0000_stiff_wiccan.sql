CREATE TABLE "licenses" (
	"id" serial PRIMARY KEY NOT NULL,
	"license_no" text NOT NULL,
	"session_id" text NOT NULL,
	"unique_id" text NOT NULL,
	"nickname" text NOT NULL,
	"avatar_url" text,
	"vehicle_id" text NOT NULL,
	"vehicle_name" text NOT NULL,
	"category" text NOT NULL,
	"license_class" text NOT NULL,
	"source" text DEFAULT 'live' NOT NULL,
	"issued_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "licenses_license_no_unique" UNIQUE("license_no")
);
--> statement-breakpoint
CREATE TABLE "viewers" (
	"id" serial PRIMARY KEY NOT NULL,
	"session_id" text NOT NULL,
	"user_key" text NOT NULL,
	"unique_id" text NOT NULL,
	"nickname" text NOT NULL,
	"avatar_url" text,
	"seq" integer NOT NULL,
	"status" text DEFAULT 'waiting' NOT NULL,
	"joined_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "viewers_session_user_idx" ON "viewers" USING btree ("session_id","user_key");