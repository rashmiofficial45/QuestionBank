CREATE TABLE "editorial_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"username" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "editorial_accounts_username_unique" UNIQUE("username"),
	CONSTRAINT "editorial_account_role" CHECK ("editorial_accounts"."role" in ('owner', 'admin'))
);
--> statement-breakpoint
CREATE TABLE "editorial_login_limit" (
	"id" integer PRIMARY KEY NOT NULL,
	"attempted" integer NOT NULL,
	"started_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "editorial_sessions" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "editorial_sessions" ADD CONSTRAINT "editorial_sessions_account_id_editorial_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."editorial_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "one_editorial_owner" ON "editorial_accounts" USING btree ("role") WHERE "editorial_accounts"."role" = 'owner';--> statement-breakpoint
CREATE INDEX "editorial_session_account_idx" ON "editorial_sessions" USING btree ("account_id");