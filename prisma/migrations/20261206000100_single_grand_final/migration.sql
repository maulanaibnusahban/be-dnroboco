-- End active playoff graphs at Grand Final. Keep former reset fixtures and their
-- rounds and scoring logs so played results remain available in match history.
START TRANSACTION;

UPDATE `Match` AS source_match
INNER JOIN `Match` AS reset_match
    ON reset_match.`uid` = source_match.`nextMatchWinId` AND reset_match.`tournamentId` = source_match.`tournamentId`
INNER JOIN `Bracket` AS reset_stage
    ON reset_stage.`uid` = reset_match.`bracketId`
SET source_match.`nextMatchWinId` = NULL, source_match.`nextMatchWinSlotIsB` = FALSE
WHERE reset_stage.`type` = 'GRAND_FINAL' AND reset_stage.`round` > 1;

UPDATE `Match` AS source_match
INNER JOIN `Match` AS reset_match
    ON reset_match.`uid` = source_match.`nextMatchLoseId` AND reset_match.`tournamentId` = source_match.`tournamentId`
INNER JOIN `Bracket` AS reset_stage
    ON reset_stage.`uid` = reset_match.`bracketId`
SET source_match.`nextMatchLoseId` = NULL, source_match.`nextMatchLoseSlotIsB` = FALSE
WHERE reset_stage.`type` = 'GRAND_FINAL' AND reset_stage.`round` > 1;

UPDATE `Match` AS reset_match
INNER JOIN `Bracket` AS reset_stage ON reset_stage.`uid` = reset_match.`bracketId`
LEFT JOIN `MatchRound` AS match_round ON match_round.`matchId` = reset_match.`uid`
LEFT JOIN `LogScore` AS score_log ON score_log.`matchId` = reset_match.`uid`
SET reset_match.`status` = 'CANCELLED'
WHERE reset_stage.`type` = 'GRAND_FINAL' AND reset_stage.`round` > 1
    AND reset_match.`status` IN ('PENDING', 'SCHEDULED')
    AND reset_match.`winnerId` IS NULL
    AND reset_match.`scoreA` = 0 AND reset_match.`scoreB` = 0
    AND match_round.`uid` IS NULL AND score_log.`uid` IS NULL;

COMMIT;
