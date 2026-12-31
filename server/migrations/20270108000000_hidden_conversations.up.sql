-- A hidden chat keeps membership and its history-clear cutoff. New activity or
-- an explicit open restores its inbox entry; old rows remain visible.
ALTER TABLE conversation_members ADD COLUMN hidden_at TIMESTAMPTZ;
