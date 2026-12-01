CREATE TABLE "chat_attachments" (
	"id" text PRIMARY KEY NOT NULL,
	"message_id" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"storage_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chat_attachments" ADD CONSTRAINT "chat_attachments_message_id_chat_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_attachments_message_id_idx" ON "chat_attachments" USING btree ("message_id");--> statement-breakpoint
INSERT INTO "chat_attachments" ("id", "message_id", "file_name", "mime_type", "size_bytes", "storage_key", "created_at")
SELECT "id", "id", "file_name", "mime_type", "size_bytes", "storage_key", "created_at"
FROM "chat_messages"
WHERE "storage_key" IS NOT NULL
  AND "file_name" IS NOT NULL
  AND "mime_type" IS NOT NULL
  AND "size_bytes" IS NOT NULL;