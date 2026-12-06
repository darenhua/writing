CREATE TABLE "candidates" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "candidates_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"generation_id" integer NOT NULL,
	"slot_index" integer NOT NULL,
	"attempt" integer NOT NULL,
	"text" text NOT NULL,
	"angle" text,
	"compound_score" real,
	"rank" integer,
	"chosen" boolean DEFAULT false NOT NULL,
	"flagged" boolean DEFAULT false NOT NULL,
	CONSTRAINT "candidates_attempt_check" CHECK ("candidates"."attempt" BETWEEN 1 AND 3)
);
--> statement-breakpoint
CREATE TABLE "edits" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "edits_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"clarification_id" integer,
	"candidate_id" integer,
	"field" text NOT NULL,
	"before_text" text NOT NULL,
	"after_text" text NOT NULL,
	"sentence_index" integer NOT NULL,
	"context" text,
	"batch_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "eval_results" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "eval_results_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"eval_run_id" integer NOT NULL,
	"unit_eval_id" integer,
	"passed" boolean NOT NULL,
	"probability" real NOT NULL,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "eval_runs" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "eval_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"batch_id" integer,
	"proposal_id" integer,
	"playbook_version_id" integer,
	"round" integer DEFAULT 1 NOT NULL,
	"where" text DEFAULT 'local' NOT NULL,
	"pass_rate" real NOT NULL,
	"baseline_pass_rate" real,
	"by_principle" jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "generations" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "generations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"clarification_id" integer,
	"research_id" integer,
	"field" text NOT NULL,
	"context_hash" text NOT NULL,
	"playbook_version_id" integer NOT NULL,
	"writer_model" text NOT NULL,
	"plan" jsonb,
	"final_text" text,
	"smoothed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inferences" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "inferences_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"batch_id" integer NOT NULL,
	"edit_id" integer,
	"mirror_choice_id" integer,
	"why_before_worse" text NOT NULL,
	"why_after_better" text NOT NULL,
	"principle_keys" jsonb NOT NULL,
	"new_principle_proposal" jsonb,
	"confidence" real NOT NULL,
	"reflector_model" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "judgements" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "judgements_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"candidate_id" integer NOT NULL,
	"principle_key" text NOT NULL,
	"answer" text NOT NULL,
	"probability" real NOT NULL,
	"passed" boolean NOT NULL,
	"jev_model_version" text NOT NULL,
	"latency_ms" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mirror_choices" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "mirror_choices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"generation_id" integer NOT NULL,
	"shown_candidate_id" integer NOT NULL,
	"picked_candidate_id" integer NOT NULL,
	"source" text NOT NULL,
	"batch_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "playbook_proposals" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "playbook_proposals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"batch_id" integer NOT NULL,
	"from_version_id" integer NOT NULL,
	"candidate_version_id" integer,
	"candidate_content" jsonb,
	"diff_md" text DEFAULT '' NOT NULL,
	"rationale" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "playbook_proposals_batch_id_unique" UNIQUE("batch_id"),
	CONSTRAINT "playbook_proposals_status_check" CHECK ("playbook_proposals"."status" IN ('pending', 'shipped', 'rejected'))
);
--> statement-breakpoint
CREATE TABLE "playbook_versions" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "playbook_versions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"playbook_id" integer NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'candidate' NOT NULL,
	"parent_version_id" integer,
	"created_by" text NOT NULL,
	"content" jsonb NOT NULL,
	"merged_in_batch_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "playbook_versions_status_check" CHECK ("playbook_versions"."status" IN ('active', 'candidate', 'retired')),
	CONSTRAINT "playbook_versions_created_by_check" CHECK ("playbook_versions"."created_by" IN ('seed', 'reflector', 'user'))
);
--> statement-breakpoint
CREATE TABLE "playbooks" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "playbooks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer,
	"parent_playbook_id" integer,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reflection_batches" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "reflection_batches_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"base_version_id" integer NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"pulled_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"summary_md" text,
	CONSTRAINT "reflection_batches_status_check" CHECK ("reflection_batches"."status" IN ('queued', 'pulled', 'running', 'merged', 'abandoned'))
);
--> statement-breakpoint
CREATE TABLE "unit_evals" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "unit_evals_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"user_id" integer NOT NULL,
	"principle_key" text NOT NULL,
	"spec" jsonb NOT NULL,
	"source" text NOT NULL,
	"source_id" integer,
	"inference_id" integer,
	"status" text DEFAULT 'active' NOT NULL,
	"status_reason" text,
	"created_in_batch_id" integer,
	"revised_in_batch_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "unit_evals_source_check" CHECK ("unit_evals"."source" IN ('edit', 'mirror_choice', 'authored')),
	CONSTRAINT "unit_evals_status_check" CHECK ("unit_evals"."status" IN ('active', 'quarantined'))
);
--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_generation_id_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."generations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edits" ADD CONSTRAINT "edits_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edits" ADD CONSTRAINT "edits_clarification_id_clarifications_id_fk" FOREIGN KEY ("clarification_id") REFERENCES "public"."clarifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edits" ADD CONSTRAINT "edits_candidate_id_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "edits" ADD CONSTRAINT "edits_batch_id_reflection_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."reflection_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_results" ADD CONSTRAINT "eval_results_eval_run_id_eval_runs_id_fk" FOREIGN KEY ("eval_run_id") REFERENCES "public"."eval_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_results" ADD CONSTRAINT "eval_results_unit_eval_id_unit_evals_id_fk" FOREIGN KEY ("unit_eval_id") REFERENCES "public"."unit_evals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_batch_id_reflection_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."reflection_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_proposal_id_playbook_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."playbook_proposals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "eval_runs" ADD CONSTRAINT "eval_runs_playbook_version_id_playbook_versions_id_fk" FOREIGN KEY ("playbook_version_id") REFERENCES "public"."playbook_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_clarification_id_clarifications_id_fk" FOREIGN KEY ("clarification_id") REFERENCES "public"."clarifications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_research_id_research_id_fk" FOREIGN KEY ("research_id") REFERENCES "public"."research"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generations" ADD CONSTRAINT "generations_playbook_version_id_playbook_versions_id_fk" FOREIGN KEY ("playbook_version_id") REFERENCES "public"."playbook_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inferences" ADD CONSTRAINT "inferences_batch_id_reflection_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."reflection_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inferences" ADD CONSTRAINT "inferences_edit_id_edits_id_fk" FOREIGN KEY ("edit_id") REFERENCES "public"."edits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inferences" ADD CONSTRAINT "inferences_mirror_choice_id_mirror_choices_id_fk" FOREIGN KEY ("mirror_choice_id") REFERENCES "public"."mirror_choices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "judgements" ADD CONSTRAINT "judgements_candidate_id_candidates_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."candidates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mirror_choices" ADD CONSTRAINT "mirror_choices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mirror_choices" ADD CONSTRAINT "mirror_choices_generation_id_generations_id_fk" FOREIGN KEY ("generation_id") REFERENCES "public"."generations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mirror_choices" ADD CONSTRAINT "mirror_choices_shown_candidate_id_candidates_id_fk" FOREIGN KEY ("shown_candidate_id") REFERENCES "public"."candidates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mirror_choices" ADD CONSTRAINT "mirror_choices_picked_candidate_id_candidates_id_fk" FOREIGN KEY ("picked_candidate_id") REFERENCES "public"."candidates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mirror_choices" ADD CONSTRAINT "mirror_choices_batch_id_reflection_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."reflection_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_proposals" ADD CONSTRAINT "playbook_proposals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_proposals" ADD CONSTRAINT "playbook_proposals_batch_id_reflection_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."reflection_batches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_proposals" ADD CONSTRAINT "playbook_proposals_from_version_id_playbook_versions_id_fk" FOREIGN KEY ("from_version_id") REFERENCES "public"."playbook_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_proposals" ADD CONSTRAINT "playbook_proposals_candidate_version_id_playbook_versions_id_fk" FOREIGN KEY ("candidate_version_id") REFERENCES "public"."playbook_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_versions" ADD CONSTRAINT "playbook_versions_playbook_id_playbooks_id_fk" FOREIGN KEY ("playbook_id") REFERENCES "public"."playbooks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbook_versions" ADD CONSTRAINT "playbook_versions_parent_version_id_playbook_versions_id_fk" FOREIGN KEY ("parent_version_id") REFERENCES "public"."playbook_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbooks" ADD CONSTRAINT "playbooks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "playbooks" ADD CONSTRAINT "playbooks_parent_playbook_id_playbooks_id_fk" FOREIGN KEY ("parent_playbook_id") REFERENCES "public"."playbooks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reflection_batches" ADD CONSTRAINT "reflection_batches_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reflection_batches" ADD CONSTRAINT "reflection_batches_base_version_id_playbook_versions_id_fk" FOREIGN KEY ("base_version_id") REFERENCES "public"."playbook_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_evals" ADD CONSTRAINT "unit_evals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_evals" ADD CONSTRAINT "unit_evals_inference_id_inferences_id_fk" FOREIGN KEY ("inference_id") REFERENCES "public"."inferences"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_evals" ADD CONSTRAINT "unit_evals_created_in_batch_id_reflection_batches_id_fk" FOREIGN KEY ("created_in_batch_id") REFERENCES "public"."reflection_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "unit_evals" ADD CONSTRAINT "unit_evals_revised_in_batch_id_reflection_batches_id_fk" FOREIGN KEY ("revised_in_batch_id") REFERENCES "public"."reflection_batches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "candidates_generation" ON "candidates" USING btree ("generation_id","slot_index");--> statement-breakpoint
CREATE INDEX "edits_unclaimed" ON "edits" USING btree ("user_id") WHERE "edits"."batch_id" IS NULL;--> statement-breakpoint
CREATE INDEX "eval_runs_batch" ON "eval_runs" USING btree ("batch_id");--> statement-breakpoint
CREATE INDEX "generations_user" ON "generations" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "generations_clarification" ON "generations" USING btree ("clarification_id");--> statement-breakpoint
CREATE INDEX "judgements_candidate" ON "judgements" USING btree ("candidate_id");--> statement-breakpoint
CREATE INDEX "mirror_choices_unclaimed" ON "mirror_choices" USING btree ("user_id") WHERE "mirror_choices"."batch_id" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "playbook_versions_number" ON "playbook_versions" USING btree ("playbook_id","version");--> statement-breakpoint
CREATE UNIQUE INDEX "playbook_versions_one_active" ON "playbook_versions" USING btree ("playbook_id") WHERE "playbook_versions"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "playbooks_one_per_user" ON "playbooks" USING btree ("user_id") WHERE "playbooks"."user_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "playbooks_one_base" ON "playbooks" USING btree (("user_id" IS NULL)) WHERE "playbooks"."user_id" IS NULL;--> statement-breakpoint
CREATE INDEX "reflection_batches_queued" ON "reflection_batches" USING btree ("id") WHERE "reflection_batches"."status" = 'queued';--> statement-breakpoint
CREATE UNIQUE INDEX "reflection_batches_one_open" ON "reflection_batches" USING btree ("user_id") WHERE "reflection_batches"."status" IN ('queued', 'pulled', 'running');--> statement-breakpoint
CREATE INDEX "unit_evals_user" ON "unit_evals" USING btree ("user_id","status");