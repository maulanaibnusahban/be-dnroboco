-- AlterTable
ALTER TABLE `Team`
    ADD COLUMN `resetToken` CHAR(64) NULL,
    ADD COLUMN `resetTokenExpiresAt` DATETIME(3) NULL,
    ADD UNIQUE INDEX `Team_resetToken_key`(`resetToken`);
