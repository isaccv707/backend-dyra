-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "user_id" TEXT;

-- CreateIndex
CREATE INDEX "employees_user_id_idx" ON "employees"("user_id");

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
