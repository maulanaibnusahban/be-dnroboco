-- Add optional recording for existing matches and provision tournament fields.
ALTER TABLE `User`
  ADD COLUMN `username` VARCHAR(191) NULL,
  ADD COLUMN `refereeCategory` ENUM('SUMO', 'SOCCER') NULL,
  ADD COLUMN `refereeAvailable` BOOLEAN NOT NULL DEFAULT true,
  ADD UNIQUE INDEX `User_username_key`(`username`);

CREATE TABLE `TournamentField` (
  `uid` VARCHAR(191) NOT NULL,
  `tournamentId` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `category` ENUM('SUMO', 'SOCCER') NOT NULL,
  `status` ENUM('AVAILABLE', 'MAINTENANCE', 'INACTIVE') NOT NULL DEFAULT 'AVAILABLE',
  `refereeId` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,
  PRIMARY KEY (`uid`),
  UNIQUE INDEX `TournamentField_tournamentId_code_key`(`tournamentId`, `code`),
  UNIQUE INDEX `TournamentField_tournamentId_refereeId_key`(`tournamentId`, `refereeId`),
  INDEX `TournamentField_tournamentId_category_status_idx`(`tournamentId`, `category`, `status`),
  CONSTRAINT `TournamentField_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`uid`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `TournamentField_refereeId_fkey` FOREIGN KEY (`refereeId`) REFERENCES `User`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `Match`
  ADD COLUMN `scheduledEndAt` DATETIME(3) NULL,
  ADD COLUMN `fieldId` VARCHAR(191) NULL,
  ADD COLUMN `refereeId` VARCHAR(191) NULL,
  ADD INDEX `Match_fieldId_status_scheduledAt_idx`(`fieldId`, `status`, `scheduledAt`),
  ADD INDEX `Match_refereeId_status_scheduledAt_idx`(`refereeId`, `status`, `scheduledAt`),
  ADD INDEX `Match_teamAId_status_scheduledAt_idx`(`teamAId`, `status`, `scheduledAt`),
  ADD INDEX `Match_teamBId_status_scheduledAt_idx`(`teamBId`, `status`, `scheduledAt`),
  ADD INDEX `Match_nextMatchWinId_idx`(`nextMatchWinId`),
  ADD INDEX `Match_nextMatchLoseId_idx`(`nextMatchLoseId`),
  ADD CONSTRAINT `Match_fieldId_fkey` FOREIGN KEY (`fieldId`) REFERENCES `TournamentField`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT `Match_refereeId_fkey` FOREIGN KEY (`refereeId`) REFERENCES `User`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE `MatchAssignmentChange` (
  `uid` VARCHAR(191) NOT NULL,
  `matchId` VARCHAR(191) NOT NULL,
  `actorId` VARCHAR(191) NULL,
  `previousFieldId` VARCHAR(191) NULL,
  `previousRefereeId` VARCHAR(191) NULL,
  `previousScheduledAt` DATETIME(3) NULL,
  `fieldId` VARCHAR(191) NOT NULL,
  `refereeId` VARCHAR(191) NOT NULL,
  `scheduledAt` DATETIME(3) NOT NULL,
  `scheduledEndAt` DATETIME(3) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`uid`),
  INDEX `MatchAssignmentChange_matchId_createdAt_idx`(`matchId`, `createdAt`),
  CONSTRAINT `MatchAssignmentChange_matchId_fkey` FOREIGN KEY (`matchId`) REFERENCES `Match`(`uid`) ON DELETE CASCADE ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
