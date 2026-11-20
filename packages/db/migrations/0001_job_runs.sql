CREATE TABLE "job_runs" (
	"name" text PRIMARY KEY NOT NULL,
	"period_seconds" integer NOT NULL,
	"first_run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_run_at" timestamp with time zone DEFAULT now() NOT NULL
);
