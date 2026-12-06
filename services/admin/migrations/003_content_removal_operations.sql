BEGIN;
CREATE TABLE removal_operations (
 id uuid PRIMARY KEY,
 report_id uuid NOT NULL,
 administrator_id uuid NOT NULL REFERENCES administrators(id),
 target_type text NOT NULL,
 target_id uuid NOT NULL,
 container_id uuid,
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 10 AND 1000),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','applied','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 CHECK((state='pending')=(completed_at IS NULL))
);
CREATE INDEX removal_operations_page ON removal_operations(created_at DESC,id DESC);
COMMIT;
