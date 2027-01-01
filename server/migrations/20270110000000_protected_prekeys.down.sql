ALTER TABLE message_lifecycle DROP CONSTRAINT lifecycle_reserved_payload;
ALTER TABLE message_lifecycle DROP COLUMN protected_reservation_id;
DROP TABLE protected_prekeys;
DROP TABLE protected_reservations;
