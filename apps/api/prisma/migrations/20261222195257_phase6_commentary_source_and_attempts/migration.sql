-- CreateEnum
CREATE TYPE "CommentarySource" AS ENUM ('AI', 'FALLBACK');

-- AlterTable
ALTER TABLE "BallDelivery" ADD COLUMN     "commentaryAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "commentarySource" "CommentarySource";
