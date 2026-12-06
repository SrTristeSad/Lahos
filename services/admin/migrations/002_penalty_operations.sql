BEGIN;
CREATE TABLE penalty_operations (
 id uuid PRIMARY KEY,
 administrator_id uuid NOT NULL REFERENCES administrators(id),
 target_profile_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('suspend','reinstate')),
 reason text NOT NULL CHECK(char_length(reason) BETWEEN 10 AND 1000),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','applied','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(),
 completed_at timestamptz,
 result_suspended boolean,
 CHECK((state='pending' AND completed_at IS NULL AND result_suspended IS NULL) OR (state='applied' AND completed_at IS NOT NULL AND result_suspended IS NOT NULL) OR (state='rejected' AND completed_at IS NOT NULL AND result_suspended IS NULL))
);
CREATE INDEX penalty_operations_page ON penalty_operations(created_at DESC,id DESC);
COMMIT;
