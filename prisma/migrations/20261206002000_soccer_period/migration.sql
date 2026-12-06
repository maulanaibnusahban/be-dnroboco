CREATE TABLE `MatchPeriod` (
    `uid` VARCHAR(191) NOT NULL,
    `roundId` VARCHAR(191) NOT NULL,
    `number` INTEGER NOT NULL,
    `durationMs` INTEGER NOT NULL,
    `elapsedMs` INTEGER NOT NULL DEFAULT 0,
    `status` ENUM('RUNNING', 'PAUSED', 'TIMEOUT', 'FINISHED') NOT NULL DEFAULT 'RUNNING',
    `startedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `runningSince` DATETIME(3) NULL,
    `timeoutUntil` DATETIME(3) NULL,
    `endedAt` DATETIME(3) NULL,
    UNIQUE INDEX `MatchPeriod_roundId_number_key`(`roundId`, `number`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `MatchPeriodEvent` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `periodId` VARCHAR(191) NOT NULL,
    `type` ENUM('MATCH_STARTED', 'FIRST_HALF_STARTED', 'FIRST_HALF_ENDED', 'HALF_TIME_STARTED', 'SECOND_HALF_STARTED', 'SECOND_HALF_ENDED', 'GAME_FINISHED', 'MATCH_FINISHED', 'PAUSE', 'RESUME', 'TIMEOUT_STARTED', 'TIMEOUT_ENDED') NOT NULL,
    `refereeId` VARCHAR(191) NULL,
    `periodElapsedMs` INTEGER NOT NULL,
    `totalElapsedMs` INTEGER NOT NULL,
    `scoreA` INTEGER NOT NULL,
    `scoreB` INTEGER NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    INDEX `MatchPeriodEvent_periodId_createdAt_idx`(`periodId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `LogScore`
    ADD COLUMN `periodId` VARCHAR(191) NULL,
    ADD COLUMN `refereeId` VARCHAR(191) NULL,
    ADD COLUMN `periodElapsedMs` INTEGER NULL,
    ADD COLUMN `totalElapsedMs` INTEGER NULL,
    ADD INDEX `LogScore_periodId_idx`(`periodId`);

ALTER TABLE `MatchPeriod` ADD CONSTRAINT `MatchPeriod_roundId_fkey` FOREIGN KEY (`roundId`) REFERENCES `MatchRound`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `MatchPeriodEvent` ADD CONSTRAINT `MatchPeriodEvent_periodId_fkey` FOREIGN KEY (`periodId`) REFERENCES `MatchPeriod`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE `LogScore` ADD CONSTRAINT `LogScore_periodId_fkey` FOREIGN KEY (`periodId`) REFERENCES `MatchPeriod`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;
