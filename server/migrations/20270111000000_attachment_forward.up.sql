CREATE TABLE attachment_forward_bindings (message_id uuid PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE, request_sha256 text NOT NULL CHECK (length(request_sha256)=64));
