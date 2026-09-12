-- What a list of keys needs to be readable. The token itself is not here and
-- never was — only its hash — so a row is told apart by a name the person gave
-- it and by the ends of the token, kept at creation.
--
-- `kind` separates a key a machine runs `isy init` with from the cookie the
-- dashboard signed in on. They stay one table because they are one grant, and a
-- second session model would be a second thing to revoke. Tokens issued before
-- this migration read as `cli`: which flow minted them is not recoverable, and
-- the browser marks its own session by id rather than by this column.
ALTER TABLE "ApiToken" ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'cli',
ADD COLUMN     "name" TEXT,
ADD COLUMN     "preview" TEXT;

-- The keys screen reads every token one account owns; nothing else did.
CREATE INDEX "ApiToken_userId_idx" ON "ApiToken"("userId");
