CREATE TABLE "clarifications" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "clarifications_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"title" text NOT NULL,
	"status" text DEFAULT 'researching' NOT NULL,
	"ideal_user" text,
	"user_objective" text,
	"problem" text,
	"solution" text,
	"subproblems" text,
	"report" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clarifications_status_check" CHECK ("clarifications"."status" IN ('researching', 'needs_answers', 'complete', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "evidence" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "evidence_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"research_id" integer NOT NULL,
	"session_id" text NOT NULL,
	"message_uuid" text NOT NULL,
	"message_role" text NOT NULL,
	"message_timestamp" text,
	"content" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "evidence_research_message" UNIQUE("research_id","message_uuid"),
	CONSTRAINT "evidence_role_check" CHECK ("evidence"."message_role" IN ('user', 'assistant'))
);
--> statement-breakpoint
CREATE TABLE "evidence_links" (
	"event_id" integer NOT NULL,
	"evidence_id" integer NOT NULL,
	CONSTRAINT "evidence_links_event_id_evidence_id_pk" PRIMARY KEY("event_id","evidence_id")
);
--> statement-breakpoint
CREATE TABLE "research" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "research_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"clarification_id" integer NOT NULL,
	"field" text,
	"status" text DEFAULT 'running' NOT NULL,
	"evidence_token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_evidence_token_unique" UNIQUE("evidence_token"),
	CONSTRAINT "research_field_check" CHECK ("research"."field" IN ('ideal_user', 'user_objective', 'problem', 'solution', 'subproblems')),
	CONSTRAINT "research_status_check" CHECK ("research"."status" IN ('running', 'waiting', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "research_events" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "research_events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"research_id" integer NOT NULL,
	"seq" integer NOT NULL,
	"actor" text NOT NULL,
	"kind" text NOT NULL,
	"field" text,
	"content" text DEFAULT '' NOT NULL,
	"data" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "research_events_research_seq" UNIQUE("research_id","seq"),
	CONSTRAINT "research_events_actor_check" CHECK ("research_events"."actor" IN ('agent', 'user_agent', 'system')),
	CONSTRAINT "research_events_kind_check" CHECK ("research_events"."kind" IN ('reasoning', 'text', 'tool_call', 'tool_result', 'question', 'answer')),
	CONSTRAINT "research_events_field_check" CHECK ("research_events"."field" IN ('ideal_user', 'user_objective', 'problem', 'solution', 'subproblems'))
);
--> statement-breakpoint
CREATE TABLE "research_turns" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "research_turns_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"research_id" integer NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"claimed_by" text,
	"heartbeat_at" timestamp with time zone,
	"result" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "research_turns_status_check" CHECK ("research_turns"."status" IN ('queued', 'running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"username" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clarifications" ADD CONSTRAINT "clarifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_research_id_research_id_fk" FOREIGN KEY ("research_id") REFERENCES "public"."research"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_links" ADD CONSTRAINT "evidence_links_event_id_research_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."research_events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "evidence_links" ADD CONSTRAINT "evidence_links_evidence_id_evidence_id_fk" FOREIGN KEY ("evidence_id") REFERENCES "public"."evidence"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research" ADD CONSTRAINT "research_clarification_id_clarifications_id_fk" FOREIGN KEY ("clarification_id") REFERENCES "public"."clarifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_events" ADD CONSTRAINT "research_events_research_id_research_id_fk" FOREIGN KEY ("research_id") REFERENCES "public"."research"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "research_turns" ADD CONSTRAINT "research_turns_research_id_research_id_fk" FOREIGN KEY ("research_id") REFERENCES "public"."research"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "clarifications_user" ON "clarifications" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "research_clarification" ON "research" USING btree ("clarification_id");--> statement-breakpoint
CREATE UNIQUE INDEX "research_turns_one_active" ON "research_turns" USING btree ("research_id") WHERE "research_turns"."status" IN ('queued', 'running');--> statement-breakpoint
CREATE INDEX "research_turns_research" ON "research_turns" USING btree ("research_id");--> statement-breakpoint
CREATE INDEX "research_turns_queued" ON "research_turns" USING btree ("id") WHERE "research_turns"."status" = 'queued';--> statement-breakpoint
CREATE UNIQUE INDEX "users_username_lower" ON "users" USING btree (lower("username"));