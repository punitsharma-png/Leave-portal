-- Seed compOffEnabled setting (enabled by default)
INSERT INTO "Setting" ("key", "value", "updatedAt")
VALUES ('compOffEnabled', 'true'::jsonb, NOW())
ON CONFLICT ("key") DO NOTHING;
