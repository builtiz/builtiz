-- Every explicit Allow on an existing assistant writes created_at, even when
-- preserving its value so an earlier key still works. API versions before the
-- saved-content permission also write it. Ordinary renewal and Settings edits
-- do not. Match the UPDATE target column, including writes of the same value.
CREATE FUNCTION "reset_assistant_saved_content_on_allow"() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.can_read_saved_content := false;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "assistant_saved_content_off_on_allow"
BEFORE UPDATE OF "created_at" ON "assistants"
FOR EACH ROW EXECUTE FUNCTION "reset_assistant_saved_content_on_allow"();
