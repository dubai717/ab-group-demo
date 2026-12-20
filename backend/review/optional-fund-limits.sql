-- AB-018. Review separately before deployment. Requires financial schema 012.
-- Keep existing values and CHECK constraints. NULL denotes no target or alert.
ALTER TABLE ab.finance_funds
  ALTER COLUMN ceiling DROP NOT NULL,
  ALTER COLUMN ceiling DROP DEFAULT,
  ALTER COLUMN threshold DROP NOT NULL,
  ALTER COLUMN threshold DROP DEFAULT;
