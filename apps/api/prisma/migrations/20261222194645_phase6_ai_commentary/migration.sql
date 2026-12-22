-- CreateEnum
CREATE TYPE "CommentaryStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED');

-- AlterTable
ALTER TABLE "BallDelivery" ADD COLUMN     "aiCommentary" TEXT,
ADD COLUMN     "commentaryError" TEXT,
ADD COLUMN     "commentaryStatus" "CommentaryStatus" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "commentaryUpdatedAt" TIMESTAMP(3);
