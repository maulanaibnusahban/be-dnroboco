-- CreateTable
CREATE TABLE `User` (
    `uid` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `password` VARCHAR(191) NOT NULL,
    `role` ENUM('ADMIN', 'REFREE', 'PENDAF') NOT NULL DEFAULT 'ADMIN',
    `resetToken` CHAR(64) NULL,
    `resetTokenExpiresAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `User_email_key`(`email`),
    UNIQUE INDEX `User_resetToken_key`(`resetToken`),
    INDEX `User_uid_email_name_idx`(`uid`, `email`, `name`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Team` (
    `uid` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `email` VARCHAR(191) NOT NULL,
    `school` VARCHAR(191) NOT NULL,
    `logo` VARCHAR(191) NULL,
    `password` VARCHAR(191) NOT NULL,
    `category` ENUM('SUMO', 'SOCCER') NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,
    `communityId` VARCHAR(191) NULL,

    UNIQUE INDEX `Team_name_key`(`name`),
    UNIQUE INDEX `Team_email_key`(`email`),
    INDEX `Team_category_name_idx`(`category`, `name`),
    INDEX `Team_communityId_idx`(`communityId`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Participant` (
    `uid` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `teamId` VARCHAR(191) NOT NULL,
    `image` VARCHAR(191) NULL,
    `phone` VARCHAR(191) NULL,
    `twibbon` TEXT NULL,
    `identityCardImage` VARCHAR(191) NULL,
    `roleInTeam` ENUM('MEMBER', 'LEADER') NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Participant_name_teamId_roleInTeam_idx`(`name`, `teamId`, `roleInTeam`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Tournament` (
    `uid` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `slug` VARCHAR(191) NOT NULL,
    `description` TEXT NULL,
    `image` VARCHAR(191) NULL,
    `location` VARCHAR(191) NULL,
    `startDate` DATETIME(3) NOT NULL,
    `endDate` DATETIME(3) NULL,
    `stageType` ENUM('GROUP_STAGE', 'SINGLE_STAGE', 'DOUBLE_STAGE') NOT NULL,
    `playoffType` ENUM('SINGLE_ELIM', 'DOUBLE_ELIM') NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Tournament_slug_key`(`slug`),
    INDEX `Tournament_name_uid_slug_stageType_playoffType_idx`(`name`, `uid`, `slug`, `stageType`, `playoffType`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Setting` (
    `uid` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `defaultBestOf` INTEGER NOT NULL DEFAULT 3,
    `groupBestOf` INTEGER NOT NULL DEFAULT 1,
    `upperBestOf` INTEGER NOT NULL DEFAULT 3,
    `lowerBestOf` INTEGER NOT NULL DEFAULT 3,
    `grandFinalBestOf` INTEGER NOT NULL DEFAULT 5,
    `roundDurationSoccer` DOUBLE NULL DEFAULT 3,
    `roundDurationSumo` DOUBLE NULL DEFAULT 5,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Setting_tournamentId_key`(`tournamentId`),
    INDEX `Setting_uid_tournamentId_defaultBestOf_grandFinalBestOf_grou_idx`(`uid`, `tournamentId`, `defaultBestOf`, `grandFinalBestOf`, `groupBestOf`, `lowerBestOf`, `upperBestOf`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Registration` (
    `uid` VARCHAR(191) NOT NULL,
    `teamId` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `qrToken` VARCHAR(191) NULL,
    `qrUrl` VARCHAR(191) NULL,
    `twibbon` VARCHAR(191) NULL,
    `invoice` VARCHAR(191) NULL,
    `status` ENUM('PENDING', 'APPROVED', 'REJECTED') NOT NULL DEFAULT 'PENDING',
    `registeredAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `verifiedAt` DATETIME(3) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Registration_qrToken_key`(`qrToken`),
    INDEX `Registration_tournamentId_status_idx`(`tournamentId`, `status`),
    UNIQUE INDEX `Registration_teamId_tournamentId_key`(`teamId`, `tournamentId`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Attendance` (
    `uid` VARCHAR(191) NOT NULL,
    `registrationId` VARCHAR(191) NOT NULL,
    `isPresent` BOOLEAN NOT NULL DEFAULT false,
    `scannedAt` DATETIME(3) NULL,
    `scannedBy` VARCHAR(191) NOT NULL,

    UNIQUE INDEX `Attendance_registrationId_key`(`registrationId`),
    INDEX `Attendance_uid_registrationId_isPresent_scannedAt_scannedBy_idx`(`uid`, `registrationId`, `isPresent`, `scannedAt`, `scannedBy`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Group` (
    `uid` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Group_tournamentId_name_key`(`tournamentId`, `name`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `GroupTeam` (
    `uid` VARCHAR(191) NOT NULL,
    `groupId` VARCHAR(191) NOT NULL,
    `teamId` VARCHAR(191) NOT NULL,
    `seed` INTEGER NULL,
    `point` INTEGER NULL DEFAULT 0,
    `matchPlay` INTEGER NULL DEFAULT 0,
    `golScore` INTEGER NULL DEFAULT 0,
    `golConceded` INTEGER NULL DEFAULT 0,
    `golDifferent` INTEGER NULL DEFAULT 0,
    `knockoutScore` INTEGER NULL DEFAULT 0,
    `knockoutConceded` INTEGER NULL DEFAULT 0,
    `knockoutDifferent` INTEGER NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `GroupTeam_uid_groupId_teamId_idx`(`uid`, `groupId`, `teamId`),
    UNIQUE INDEX `GroupTeam_groupId_teamId_key`(`groupId`, `teamId`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Match` (
    `uid` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `groupId` VARCHAR(191) NULL,
    `bracketId` VARCHAR(191) NULL,
    `teamAId` VARCHAR(191) NULL,
    `teamBId` VARCHAR(191) NULL,
    `bestOf` INTEGER NOT NULL DEFAULT 3,
    `scoreA` INTEGER NOT NULL DEFAULT 0,
    `scoreB` INTEGER NOT NULL DEFAULT 0,
    `winnerId` VARCHAR(191) NULL,
    `status` ENUM('PENDING', 'SCHEDULED', 'ONGOING', 'FINISHED', 'CANCELLED') NOT NULL DEFAULT 'PENDING',
    `roundLabel` VARCHAR(191) NULL,
    `category` ENUM('SUMO', 'SOCCER') NULL,
    `scheduledAt` DATETIME(3) NULL,
    `nextMatchWinId` VARCHAR(191) NULL,
    `nextMatchLoseId` VARCHAR(191) NULL,
    `nextMatchWinSlotIsB` BOOLEAN NOT NULL DEFAULT false,
    `nextMatchLoseSlotIsB` BOOLEAN NOT NULL DEFAULT false,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Match_tournamentId_category_status_idx`(`tournamentId`, `category`, `status`),
    INDEX `Match_tournamentId_scheduledAt_idx`(`tournamentId`, `scheduledAt`),
    UNIQUE INDEX `Match_groupId_teamAId_teamBId_key`(`groupId`, `teamAId`, `teamBId`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MatchRound` (
    `uid` VARCHAR(191) NOT NULL,
    `matchId` VARCHAR(191) NOT NULL,
    `roundNumber` INTEGER NOT NULL,
    `winnerId` VARCHAR(191) NULL,
    `scoreDetail` VARCHAR(191) NULL,
    `status` ENUM('ACTIVE', 'FINISHED') NOT NULL DEFAULT 'ACTIVE',
    `duration` DOUBLE NOT NULL DEFAULT 3,
    `endTime` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `MatchRound_matchId_status_idx`(`matchId`, `status`),
    UNIQUE INDEX `MatchRound_matchId_roundNumber_key`(`matchId`, `roundNumber`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `LogScore` (
    `uid` VARCHAR(191) NOT NULL,
    `matchId` VARCHAR(191) NOT NULL,
    `teamId` VARCHAR(191) NOT NULL,
    `roundId` VARCHAR(191) NOT NULL,
    `groupTeamId` VARCHAR(191) NULL,
    `golScore` INTEGER NULL DEFAULT 0,
    `knockout` INTEGER NULL DEFAULT 0,
    `pinalty` INTEGER NULL DEFAULT 0,
    `foul` INTEGER NULL DEFAULT 0,
    `yellowCard` INTEGER NULL DEFAULT 0,
    `redCard` INTEGER NULL DEFAULT 0,
    `time` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Bracket` (
    `uid` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `type` ENUM('UPPER', 'LOWER', 'GRAND_FINAL') NOT NULL,
    `category` ENUM('SUMO', 'SOCCER') NULL,
    `round` INTEGER NOT NULL,
    `name` VARCHAR(191) NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `Bracket_tournamentId_category_type_round_key`(`tournamentId`, `category`, `type`, `round`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Community` (
    `uid` VARCHAR(191) NOT NULL,
    `name` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Community_name_key`(`name`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Certificate` (
    `uid` VARCHAR(191) NOT NULL,
    `tournamentId` VARCHAR(191) NOT NULL,
    `teamId` VARCHAR(191) NOT NULL,
    `filePath` VARCHAR(191) NOT NULL,
    `filename` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    UNIQUE INDEX `Certificate_tournamentId_teamId_key`(`tournamentId`, `teamId`),
    PRIMARY KEY (`uid`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Team` ADD CONSTRAINT `Team_communityId_fkey` FOREIGN KEY (`communityId`) REFERENCES `Community`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Participant` ADD CONSTRAINT `Participant_teamId_fkey` FOREIGN KEY (`teamId`) REFERENCES `Team`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Setting` ADD CONSTRAINT `Setting_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Registration` ADD CONSTRAINT `Registration_teamId_fkey` FOREIGN KEY (`teamId`) REFERENCES `Team`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Registration` ADD CONSTRAINT `Registration_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Attendance` ADD CONSTRAINT `Attendance_registrationId_fkey` FOREIGN KEY (`registrationId`) REFERENCES `Registration`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Group` ADD CONSTRAINT `Group_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GroupTeam` ADD CONSTRAINT `GroupTeam_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `Group`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `GroupTeam` ADD CONSTRAINT `GroupTeam_teamId_fkey` FOREIGN KEY (`teamId`) REFERENCES `Team`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Match` ADD CONSTRAINT `Match_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Match` ADD CONSTRAINT `Match_groupId_fkey` FOREIGN KEY (`groupId`) REFERENCES `Group`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Match` ADD CONSTRAINT `Match_bracketId_fkey` FOREIGN KEY (`bracketId`) REFERENCES `Bracket`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Match` ADD CONSTRAINT `Match_teamAId_fkey` FOREIGN KEY (`teamAId`) REFERENCES `Team`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Match` ADD CONSTRAINT `Match_teamBId_fkey` FOREIGN KEY (`teamBId`) REFERENCES `Team`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Match` ADD CONSTRAINT `Match_winnerId_fkey` FOREIGN KEY (`winnerId`) REFERENCES `Team`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MatchRound` ADD CONSTRAINT `MatchRound_matchId_fkey` FOREIGN KEY (`matchId`) REFERENCES `Match`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MatchRound` ADD CONSTRAINT `MatchRound_winnerId_fkey` FOREIGN KEY (`winnerId`) REFERENCES `Team`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LogScore` ADD CONSTRAINT `LogScore_matchId_fkey` FOREIGN KEY (`matchId`) REFERENCES `Match`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LogScore` ADD CONSTRAINT `LogScore_roundId_fkey` FOREIGN KEY (`roundId`) REFERENCES `MatchRound`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LogScore` ADD CONSTRAINT `LogScore_teamId_fkey` FOREIGN KEY (`teamId`) REFERENCES `Team`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `LogScore` ADD CONSTRAINT `LogScore_groupTeamId_fkey` FOREIGN KEY (`groupTeamId`) REFERENCES `GroupTeam`(`uid`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Bracket` ADD CONSTRAINT `Bracket_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Certificate` ADD CONSTRAINT `Certificate_tournamentId_fkey` FOREIGN KEY (`tournamentId`) REFERENCES `Tournament`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `Certificate` ADD CONSTRAINT `Certificate_teamId_fkey` FOREIGN KEY (`teamId`) REFERENCES `Team`(`uid`) ON DELETE RESTRICT ON UPDATE CASCADE;

