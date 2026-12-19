-- every auth request reads "session": fail fast instead of queueing them all
-- behind this lock while a long transaction holds the table
SET lock_timeout = '5s';

-- AlterTable
ALTER TABLE "session" ADD COLUMN     "host" TEXT;
