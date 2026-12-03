SET NAMES 'utf8';

DROP TABLE IF EXISTS `contracts`;
DROP TABLE IF EXISTS `entries`;
DROP TABLE IF EXISTS `presets`;
DROP TABLE IF EXISTS `teams_users`;
DROP TABLE IF EXISTS `teams_customers`;
DROP TABLE IF EXISTS `projects`;
DROP TABLE IF EXISTS `tickets`;
DROP TABLE IF EXISTS `users_ticket_systems`;
DROP TABLE IF EXISTS `ticket_systems`;
DROP TABLE IF EXISTS `customers`;
DROP TABLE IF EXISTS `teams`;
DROP TABLE IF EXISTS `users`;
DROP TABLE IF EXISTS `activities`;
-- accounts was removed (Version20260624_RemoveAccountEntity); drop any leftover.
DROP TABLE IF EXISTS `accounts`;
DROP TABLE IF EXISTS `holidays`;

DROP VIEW IF EXISTS `v_DatenexportDieserMonat`;
DROP VIEW IF EXISTS `v_DatenexportLetzterMonat`;
DROP VIEW IF EXISTS `v_Datenexport`;

DROP VIEW IF EXISTS `v_ProjekteProTagJeMonatUndTeam`;
DROP VIEW IF EXISTS `v_ProjekteProTagJeMonat`;
DROP VIEW IF EXISTS `v_ProjekteProTag`;
DROP VIEW IF EXISTS `v_DistinkteTagesProjekte`;
DROP VIEW IF EXISTS `v_Projektsummen`;



--
-- Tabellenstruktur für Tabelle `users`
--
CREATE TABLE `users` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `username` varchar(50) NOT NULL,
  `abbr` char(3) DEFAULT NULL,
  `type` varchar(255) NOT NULL,
  `jira_token` varchar(64) DEFAULT NULL,
  `show_empty_line` tinyint(1) NOT NULL DEFAULT '0',
  `suggest_time` tinyint(1) NOT NULL DEFAULT '1',
  `show_future` tinyint(1) NOT NULL DEFAULT '1',
  `active` tinyint(1) NOT NULL DEFAULT '1',
  `min_entry_duration` int(11) NOT NULL DEFAULT 5,
  `personio_sync_enabled` tinyint(1) NOT NULL DEFAULT '0',
  `personio_employee_id` bigint(20) DEFAULT NULL,
  `locale` char(2) NOT NULL DEFAULT 'de',
  `password` varchar(255) DEFAULT NULL,
  `totp_secret` varchar(255) DEFAULT NULL,
  `backup_codes` json DEFAULT NULL,
  `webauthn_user_handle` varchar(36) DEFAULT NULL,
  `two_factor_version` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `username` (`username`),
  UNIQUE KEY `UNIQ_users_webauthn_user_handle` (`webauthn_user_handle`)
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;


--
-- Tabellenstruktur für Tabelle `webauthn_credentials` (ADR-018 D3 passkeys)
--
CREATE TABLE `webauthn_credentials` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `public_key_credential_id` longtext NOT NULL,
  `type` varchar(255) NOT NULL,
  `transports` json NOT NULL,
  `attestation_type` varchar(255) NOT NULL,
  `trust_path` json NOT NULL,
  `aaguid` tinytext NOT NULL,
  `credential_public_key` longtext NOT NULL,
  `user_handle` varchar(255) NOT NULL,
  `counter` int(11) NOT NULL,
  `other_ui` json DEFAULT NULL,
  `backup_eligible` tinyint(1) DEFAULT NULL,
  `backup_status` tinyint(1) DEFAULT NULL,
  `uv_initialized` tinyint(1) DEFAULT NULL,
  `rp_id` varchar(255) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `webauthn_user_handle` (`user_handle`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;


--
-- Tabellenstruktur für Tabelle `teams`
--
CREATE TABLE `teams` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(31) NOT NULL,
  `lead_user_id` INT(11) NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

ALTER TABLE `teams`
  ADD CONSTRAINT `teams_ifbk1` FOREIGN KEY (`lead_user_id`) REFERENCES `users` (`id`);


--
-- Tabellenstruktur für Tabelle `teams_users`
--
CREATE TABLE `teams_users`
(
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `team_id` INT(11) NOT NULL,
  `user_id` INT(11) NOT NULL,
  PRIMARY KEY (`id`),
  KEY (`user_id`)
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;

ALTER TABLE `teams_users`
  ADD CONSTRAINT `teams_users_ifbk1` FOREIGN KEY (`team_id`) REFERENCES `teams` (`id`),
  ADD CONSTRAINT `teams_users_ifbk2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE;


--
-- Tabellenstruktur für Tabelle `activities`
--
CREATE TABLE `activities` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(50) NOT NULL,
  `needs_ticket` tinyint(1) NOT NULL default '0',
  `factor` float UNSIGNED NOT NULL default '1.000',
  PRIMARY KEY (`id`)
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;


--
-- Tabellenstruktur für Tabelle `customers`
--
CREATE TABLE `customers` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(255) NOT NULL,
  `active` int(1) unsigned NOT NULL default '0',
  `global` int(1) unsigned NOT NULL default '0',
  `tempo_customer_key` varchar(63) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_customers_tempo_customer_key` (`tempo_customer_key`)
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;


--
-- Tabellenstruktur für Tabelle `ticket_systems`
--
CREATE TABLE `ticket_systems` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(31) NOT NULL,
  `type` varchar(15) NOT NULL,
  `book_time` tinyint(1) NOT NULL DEFAULT '0',
  `url` varchar(255) NOT NULL,
  `login` varchar(63) NOT NULL,
  `password` varchar(63) NOT NULL,
  `public_key` text NOT NULL,
  `private_key` text NOT NULL,
  `ticketurl` VARCHAR(255) DEFAULT NULL,
  `oauth_consumer_key` VARCHAR(100) NULL,
  `oauth_consumer_secret` VARCHAR(4000) NULL,
  `deployment_type` VARCHAR(15) NOT NULL DEFAULT 'SERVER',
  `oauth2_client_id` VARCHAR(255) NULL,
  `oauth2_client_secret` VARCHAR(255) NULL,
  `cloud_id` VARCHAR(64) NULL,
  `sync_default_activity_id` INT NULL DEFAULT NULL,
  `auto_import_unresolved_projects` tinyint(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  UNIQUE KEY `name` (`name`),
  KEY `fk_ts_sync_activity` (`sync_default_activity_id`),
  CONSTRAINT `fk_ts_sync_activity` FOREIGN KEY (`sync_default_activity_id`) REFERENCES `activities` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;


--
-- Tabellenstruktur für Tabelle `tickets`
--
CREATE TABLE `tickets` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `ticket_system_id` int(11) NOT NULL,
  `ticket_number` varchar(31) NOT NULL,
  `name` varchar(127) NOT NULL,
  `estimation` int(11) NULL,
  `parent` varchar(31) NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `name` (`ticket_system_id`, `ticket_number`)
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;

ALTER TABLE `tickets`
  ADD CONSTRAINT `tickets_ibfk_1` FOREIGN KEY (`ticket_system_id`) REFERENCES `ticket_systems` (`id`);


--
-- Tabellenstruktur für Tabelle `projects`
--
CREATE TABLE `projects` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `customer_id` int(11) DEFAULT NULL,
  `name` varchar(127) NOT NULL,
  `jira_id` varchar(63) DEFAULT NULL,
  `jira_ticket` VARCHAR(63) NULL,
  `ticket_system` int(11) NULL DEFAULT NULL,
  `active` tinyint(1) NOT NULL,
  `global` tinyint(1) unsigned NOT NULL DEFAULT '0',
  `estimation` int(11) NULL,
  `offer` varchar(31) NULL,
  `billing` tinyint NOT NULL DEFAULT '0',
  `cost_center` varchar(31) NULL,
  `internal_ref` varchar(31) NULL,
  `external_ref` varchar(31) NULL,
  `project_lead_id` int(11) DEFAULT NULL,
  `technical_lead_id` int(11) DEFAULT NULL,
  `invoice` varchar(31) DEFAULT NULL,
  `additional_information_from_external` tinyint(1) NOT NULL,
  `internal_jira_project_key` VARCHAR(50) NULL,
  `internal_jira_ticket_system` INTEGER(11) NULL,
  `subtickets` TEXT DEFAULT '',
  `subtickets_synced_at` DATETIME DEFAULT NULL COMMENT '(DC2Type:datetime_immutable)',
  PRIMARY KEY (`id`),
  KEY `customer_id` (`customer_id`)
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;

ALTER TABLE `projects`
  ADD CONSTRAINT `projects_ibfk_1` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`),
  ADD CONSTRAINT `projects_ibfk_2` FOREIGN KEY (`ticket_system`) REFERENCES `ticket_systems` (`id`),
  ADD CONSTRAINT `projects_ifbk_3` FOREIGN KEY (`project_lead_id`) REFERENCES `users` (`id`),
  ADD CONSTRAINT `projects_ifbk_4` FOREIGN KEY (`technical_lead_id`) REFERENCES `users` (`id`);


--
-- Tabellenstruktur für Tabelle `teams_customers`
--
CREATE TABLE `teams_customers`
(
  `id` INT(11) NOT NULL AUTO_INCREMENT,
  `team_id` INT(11) NOT NULL,
  `customer_id` INT(11) NOT NULL,
  PRIMARY KEY (`id`),
  KEY (`customer_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

ALTER TABLE `teams_customers`
  ADD CONSTRAINT `teams_customers_ifbk1` FOREIGN KEY (`team_id`) REFERENCES `teams` (`id`),
  ADD CONSTRAINT `teams_customers_ifbk2` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`) ON DELETE CASCADE;


--
-- Tabellenstruktur für Tabelle `entries`
--
CREATE TABLE `entries` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `day` date NOT NULL,
  `start` time NOT NULL,
  `end` time NOT NULL,
  `customer_id` int(11) DEFAULT NULL,
  `project_id` int(11) DEFAULT NULL,
  `activity_id` int(11) DEFAULT NULL,
  `ticket` varchar(32) NOT NULL,
  `worklog_id` int(11) DEFAULT NULL,
  `description` varchar(255) NOT NULL,
  `duration` int(11) NOT NULL,
  `user_id` int(11) DEFAULT NULL,
  `class` tinyint unsigned NOT NULL DEFAULT '0',
  `synced_to_ticketsystem` TINYINT(1) DEFAULT 0 NULL,
  `internal_jira_ticket_original_key` VARCHAR(50) NULL,
  `source` varchar(8) NOT NULL DEFAULT 'human',
  `logged_by_id` int(11) DEFAULT NULL,
  `estimated` tinyint(1) NOT NULL DEFAULT 0,
  `responsible_user_id` int(11) DEFAULT NULL,
  `touchpoints` JSON DEFAULT NULL,
  `paired_entry_id` int(11) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_entries_project` (`project_id`),
  KEY (`user_id`),
  KEY `idx_entries_activity` (`activity_id`),
  KEY `idx_entries_customer` (`customer_id`),
  KEY `idx_entries_user_day` (`user_id`, `day`),
  KEY `idx_entries_customer_day` (`customer_id`, `day`),
  KEY `idx_entries_project_day` (`project_id`, `day`),
  KEY `idx_entries_day` (`day`),
  KEY `idx_entries_ticket` (`ticket`),
  KEY `idx_entries_user_project` (`user_id`, `project_id`),
  KEY `idx_entries_user_sync` (`user_id`, `synced_to_ticketsystem`),
  KEY `idx_entries_worklog` (`worklog_id`),
  KEY `idx_entries_day_start` (`day` DESC, `start` DESC),
  KEY `IDX_entries_source` (`source`),
  KEY (`logged_by_id`),
  KEY (`responsible_user_id`),
  UNIQUE KEY `UNIQ_entries_paired_entry` (`paired_entry_id`)
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;

--
-- Constraints der Tabelle `entries`
--
ALTER TABLE `entries`
  ADD CONSTRAINT `entries_ibfk_1` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`),
  ADD CONSTRAINT `entries_ibfk_2` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`),
  ADD CONSTRAINT `entries_ibfk_4` FOREIGN KEY (`activity_id`) REFERENCES `activities` (`id`),
  ADD CONSTRAINT `entries_ibfk_5` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`),
  ADD CONSTRAINT `FK_entries_logged_by` FOREIGN KEY (`logged_by_id`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  ADD CONSTRAINT `FK_entries_responsible` FOREIGN KEY (`responsible_user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  ADD CONSTRAINT `FK_entries_paired_entry` FOREIGN KEY (`paired_entry_id`) REFERENCES `entries` (`id`) ON DELETE SET NULL;


--
-- Tabellenstruktur für Tabelle `presets`
--
CREATE TABLE `presets` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `name` varchar(255) NOT NULL,
  `customer_id` int(11) DEFAULT NULL,
  `project_id` int(11) DEFAULT NULL,
  `activity_id` int(11) DEFAULT NULL,
  `description` varchar(255) NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=InnoDB  DEFAULT CHARSET=utf8;

ALTER TABLE `presets`
  ADD CONSTRAINT `presets_ibfk_1` FOREIGN KEY (`customer_id`) REFERENCES `customers` (`id`),
  ADD CONSTRAINT `presets_ibfk_2` FOREIGN KEY (`project_id`) REFERENCES `projects` (`id`),
  ADD CONSTRAINT `presets_ibfk_3` FOREIGN KEY (`activity_id`) REFERENCES `activities` (`id`);


--
-- Tabellenstruktur für Tabelle `holidays`
--
CREATE TABLE `holidays` (
  `day` date NOT NULL PRIMARY KEY,
  `name` varchar(255) NOT NULL DEFAULT ''
) ENGINE=InnoDB DEFAULT CHARSET=utf8;


--
-- Tabellenstruktur für Tabelle `users_ticket_systems`
--
CREATE TABLE `users_ticket_systems` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `ticket_system_id` int(11) NOT NULL,
  `accesstoken` TEXT NOT NULL,
  `tokensecret` TEXT NULL,
  `refresh_token` TEXT NULL,
  `token_expires_at` DATETIME NULL,
  `avoidconnection` TINYINT(1) unsigned DEFAULT '0' NOT NULL,
  `remote_account_id` varchar(255) DEFAULT NULL,
  `sync_enabled` TINYINT(1) NOT NULL DEFAULT '0',
  `sync_all` TINYINT(1) NOT NULL DEFAULT '0',
  PRIMARY KEY (`id`),
  KEY `idx_user_ticket_system_user` (`user_id`),
  KEY `fk_ticket_system_id_idx` (`ticket_system_id`),
  KEY `idx_uts_remote_account` (`ticket_system_id`, `remote_account_id`),
  CONSTRAINT `fk_ticket_system_id` FOREIGN KEY (`ticket_system_id`) REFERENCES `ticket_systems` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION,
  CONSTRAINT `fk_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE NO ACTION
) ENGINE=InnoDB DEFAULT CHARSET=utf8;


--
-- Tabellenstruktur für Tabelle `sync_runs` (ADR-023)
--
CREATE TABLE `sync_runs` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `ticket_system_id` int(11) NOT NULL,
  `triggered_by_id` int(11) NOT NULL,
  `type` varchar(16) NOT NULL,
  `status` varchar(16) NOT NULL,
  `scope` json NOT NULL,
  `counters` json NOT NULL,
  `continuation` json DEFAULT NULL,
  `started_at` datetime NOT NULL COMMENT '(DC2Type:datetime_immutable)',
  `finished_at` datetime DEFAULT NULL COMMENT '(DC2Type:datetime_immutable)',
  PRIMARY KEY (`id`),
  KEY `idx_sync_runs_ticket_system` (`ticket_system_id`),
  KEY `idx_sync_runs_triggered_by` (`triggered_by_id`),
  CONSTRAINT `fk_sync_runs_ticket_system` FOREIGN KEY (`ticket_system_id`) REFERENCES `ticket_systems` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_sync_runs_triggered_by` FOREIGN KEY (`triggered_by_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

--
-- Tabellenstruktur für Tabelle `sync_run_items` (ADR-023)
--
CREATE TABLE `sync_run_items` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `sync_run_id` int(11) NOT NULL,
  `entry_id` int(11) DEFAULT NULL,
  `kind` varchar(32) NOT NULL,
  `issue_key` varchar(50) DEFAULT NULL,
  `remote_worklog_id` bigint(20) DEFAULT NULL,
  `author` varchar(255) DEFAULT NULL,
  `reason` varchar(255) NOT NULL,
  `payload` json DEFAULT NULL,
  `created_at` datetime NOT NULL COMMENT '(DC2Type:datetime_immutable)',
  PRIMARY KEY (`id`),
  KEY `idx_sync_run_items_run_kind` (`sync_run_id`,`kind`),
  KEY `idx_sync_run_items_entry` (`entry_id`),
  CONSTRAINT `fk_sync_run_items_run` FOREIGN KEY (`sync_run_id`) REFERENCES `sync_runs` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_sync_run_items_entry` FOREIGN KEY (`entry_id`) REFERENCES `entries` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

--
-- Tabellenstruktur für Tabelle `worklog_sync_state` (ADR-023)
--
CREATE TABLE `worklog_sync_state` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `entry_id` int(11) NOT NULL,
  `ticket_system_id` int(11) NOT NULL,
  `last_sync_run_id` int(11) DEFAULT NULL,
  `status` varchar(16) NOT NULL,
  `base_payload` json NOT NULL,
  `base_updated_at` varchar(40) NOT NULL,
  `conflict_remote_payload` json DEFAULT NULL,
  `last_synced_at` datetime NOT NULL COMMENT '(DC2Type:datetime_immutable)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_worklog_sync_state_entry` (`entry_id`),
  KEY `idx_worklog_sync_state_status` (`status`),
  CONSTRAINT `fk_wss_entry` FOREIGN KEY (`entry_id`) REFERENCES `entries` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_wss_ticket_system` FOREIGN KEY (`ticket_system_id`) REFERENCES `ticket_systems` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_wss_last_run` FOREIGN KEY (`last_sync_run_id`) REFERENCES `sync_runs` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

--
-- Tabellenstruktur für Tabelle `personio_configs` (ADR-024)
--
CREATE TABLE `personio_configs` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `absence_project_id` int(11) DEFAULT NULL,
  `name` varchar(63) NOT NULL,
  `base_url` varchar(255) NOT NULL,
  `client_id` varchar(255) NOT NULL,
  `client_secret` longtext NOT NULL,
  `active` tinyint(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_personio_configs_name` (`name`),
  KEY `idx_personio_configs_absence_project` (`absence_project_id`),
  CONSTRAINT `fk_personio_configs_project` FOREIGN KEY (`absence_project_id`) REFERENCES `projects` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

--
-- Tabellenstruktur für Tabelle `personio_attendance_export` (ADR-024)
--
CREATE TABLE `personio_attendance_export` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `last_sync_run_id` int(11) DEFAULT NULL,
  `day` date NOT NULL,
  `period_ids` json NOT NULL,
  `base_payload` json NOT NULL,
  `last_exported_at` datetime NOT NULL COMMENT '(DC2Type:datetime_immutable)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_personio_export_user_day` (`user_id`,`day`),
  KEY `idx_personio_export_user` (`user_id`),
  CONSTRAINT `fk_personio_export_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_personio_export_run` FOREIGN KEY (`last_sync_run_id`) REFERENCES `sync_runs` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

--
-- Tabellenstruktur für Tabelle `personio_absence_import` (ADR-024 P2)
--
CREATE TABLE `personio_absence_import` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `last_sync_run_id` int(11) DEFAULT NULL,
  `absence_id` varchar(191) NOT NULL,
  `entry_ids` json NOT NULL,
  `signature` json NOT NULL,
  `last_imported_at` datetime NOT NULL COMMENT '(DC2Type:datetime_immutable)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_personio_absence_id` (`absence_id`),
  KEY `idx_personio_absence_user` (`user_id`),
  CONSTRAINT `fk_personio_absence_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_personio_absence_run` FOREIGN KEY (`last_sync_run_id`) REFERENCES `sync_runs` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8;


--
-- Tabellenstruktur für Tabelle `contracts`
--
CREATE TABLE `contracts` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `start` date NULL,
  `end` date NULL,
  `hours_0` float not null default '0.0',
  `hours_1` float not null default '8.0',
  `hours_2` float not null default '8.0',
  `hours_3` float not null default '8.0',
  `hours_4` float not null default '8.0',
  `hours_5` float not null default '8.0',
  `hours_6` float not null default '0.0',
  PRIMARY KEY (`id`),
  KEY (`user_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8 COMMENT='Arbeitsvertrag: Stunden pro Woche/Tag';


--
-- Tabellenstruktur für Tabelle `cache_items`
-- (Symfony app cache via Doctrine DBAL, ADR-028)
--
CREATE TABLE `cache_items` (
  `item_id` varbinary(255) NOT NULL,
  `item_data` mediumblob NOT NULL,
  `item_lifetime` int(10) unsigned DEFAULT NULL,
  `item_time` int(10) unsigned NOT NULL,
  PRIMARY KEY (`item_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

--
-- Tabellenstruktur für Tabelle `doctrine_migration_versions`
--
CREATE TABLE `doctrine_migration_versions` (
  `version` varchar(191) NOT NULL,
  `executed_at` datetime DEFAULT NULL,
  `execution_time` int(11) DEFAULT NULL,
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8;

--
-- Record every migration shipped with this dump as already applied, so a fresh
-- install never re-creates the schema above and an upgrade runs only migrations
-- added after this release.
--
INSERT INTO `doctrine_migration_versions` (`version`, `executed_at`, `execution_time`) VALUES
('DoctrineMigrations\\Version20250901_AddPerformanceIndexes', '2025-09-01 00:00:00', 0),
('DoctrineMigrations\\Version20250901_EncryptTokenFields',    '2025-09-01 00:00:00', 0),
('DoctrineMigrations\\Version20260612_FixHolidaysSchema',     '2026-06-12 00:00:00', 0),
('DoctrineMigrations\\Version20260622_AddMinEntryDuration',   '2026-06-22 00:00:00', 0),
('DoctrineMigrations\\Version20260622_AddJiraCloudSupport',   '2026-06-22 00:00:00', 0),
('DoctrineMigrations\\Version20260624_RemoveAccountEntity',   '2026-06-24 00:00:00', 0),
('DoctrineMigrations\\Version20260624_AddUserActive',         '2026-06-24 00:00:01', 0),
('DoctrineMigrations\\Version20260625_AddEntriesActivityIndexes', '2026-06-25 00:00:00', 0),
('DoctrineMigrations\\Version20260702_AddUserPassword',       '2026-07-02 00:00:00', 0),
('DoctrineMigrations\\Version20260702_AddUserTwoFactor',      '2026-07-02 00:00:01', 0),
('DoctrineMigrations\\Version20260703_AddWebauthnCredentials',  '2026-07-03 00:00:00', 0),
('DoctrineMigrations\\Version20260704_AddApiTokens',            '2026-07-04 00:00:00', 0),
('DoctrineMigrations\\Version20260704_AddProjectSubticketsSyncedAt', '2026-07-04 00:00:01', 0),
('DoctrineMigrations\\Version20260704_LastActivityIndexesAscLooseScan', '2026-07-04 00:00:02', 0),
('DoctrineMigrations\\Version20260709_WorklogSyncFoundation',   '2026-07-09 00:00:00', 0),
('DoctrineMigrations\\Version20260709_UserTicketsystemRemoteAccountId', '2026-07-09 00:00:01', 0),
('DoctrineMigrations\\Version20260709_TicketSystemSyncConfig',  '2026-07-09 00:00:02', 0),
('DoctrineMigrations\\Version20260710_WorklogSyncOptIn',        '2026-07-10 00:00:00', 0),
('DoctrineMigrations\\Version20260711_EntrySourceAttribution',  '2026-07-11 00:00:00', 0),
('DoctrineMigrations\\Version20260711_PersonioAttendanceExport', '2026-07-11 00:00:01', 0),
('DoctrineMigrations\\Version20260712_AutoImportProjectsFlag',  '2026-07-12 00:00:00', 0),
('DoctrineMigrations\\Version20260712_CustomerTempoKey',        '2026-07-12 00:00:01', 0),
('DoctrineMigrations\\Version20260712_PersonioAbsenceImport',   '2026-07-12 00:00:02', 0),
('DoctrineMigrations\\Version20260914_EntryPairLink',           '2026-09-14 00:00:00', 0),
('DoctrineMigrations\\Version20261119_AppCacheTable',           '2026-11-19 00:00:00', 0),
('DoctrineMigrations\\Version20261126_AddUserTwoFactorVersion', '2026-11-26 00:00:00', 0),
('DoctrineMigrations\\Version20261201_NullableTicketUrl',       '2026-12-01 00:00:00', 0);


-- EXPORT-VIEWS ---------------------------------------------------------------------------

CREATE VIEW `v_Datenexport` AS
SELECT e.id, e.day AS Datum, e.start AS Start, e.end AS Ende, u.username AS Mitarbeiter
  , c.name AS Kunde, p.name AS Projekt, a.name AS `Tätigkeit`
  , e.description AS Beschreibung, e.ticket AS Fall
  , SEC_TO_TIME(ABS(e.duration * 60)) AS Dauer
  , 'x' AS `JIRA-Buchung`
FROM entries e
LEFT JOIN users u
  ON u.id = e.user_id
LEFT JOIN customers c
  ON c.id = e.customer_id
LEFT JOIN projects p
  ON p.id = e.project_id
LEFT JOIN activities a
  ON a.id= e.activity_id
ORDER BY u.id ASC, e.day ASC, e.start ASC;

CREATE VIEW `v_DatenexportDieserMonat` AS
SELECT * FROM v_Datenexport
WHERE Datum >= DATE_FORMAT(CURDATE(), "%Y-%m-01");

CREATE VIEW `v_DatenexportLetzterMonat` AS
SELECT * FROM v_Datenexport
WHERE Datum >= DATE_FORMAT(DATE_ADD(CURDATE(), INTERVAL -1 MONTH), "%Y-%m-01")
AND Datum < DATE_FORMAT(CURDATE(), "%Y-%m-01");



-- AUSWERTUNGEN --------------------------------------------------------------------------

-- Hier zaehlen die PLs mit rein, da sie natuerlich auch Stunden verursachen
CREATE VIEW `v_Projektsummen` AS
SELECT YEAR(e.day) AS Jahr, MONTH(e.day) AS Monat, t.name AS Team
  , c.name AS Kunde, p.name AS Projekt
  , SEC_TO_TIME(SUM(ABS(e.duration * 60))) AS Gesamtdauer
FROM entries e
LEFT JOIN users u ON u.id = e.user_id
LEFT JOIN teams_users tu ON tu.user_id = u.id
LEFT JOIN teams t ON t.id=tu.team_id
LEFT JOIN customers c ON c.id=e.customer_id
LEFT JOIN projects p ON p.id=e.project_id
WHERE (u.type='DEV' OR u.id = t.lead_user_id)
GROUP BY YEAR(e.day), MONTH(e.day), e.customer_id, e.project_id, t.id;


CREATE VIEW `v_DistinkteTagesProjekte` AS
SELECT DISTINCT e.user_id, e.day, e.customer_id, e.project_id
FROM entries e
WHERE e.activity_id NOT IN (0, 9, 23, 25, 26,30,31,32,35);

CREATE VIEW `v_ProjekteProTag` AS
SELECT a.day AS Tag, u.username AS Mitarbeiter, COUNT(*) AS Projekte
FROM v_DistinkteTagesProjekte a
LEFT JOIN users u ON u.id=a.user_id
WHERE u.id IS NOT NULL
GROUP BY a.user_id, a.day;

CREATE VIEW `v_ProjekteProTagJeMonat` AS
SELECT YEAR(b.Tag) AS Jahr, MONTH(b.Tag) AS Monat, b.Mitarbeiter, AVG(b.Projekte) AS Projekte
FROM v_ProjekteProTag b
GROUP BY b.Mitarbeiter, YEAR(b.Tag), MONTH(b.Tag)
ORDER BY Jahr DESC, Monat DESC, Mitarbeiter ASC;

-- Hier zaehlen die PLs nicht mit rein, da sie einen anderen Taetigkeitsbereich haben
CREATE VIEW `v_ProjekteProTagJeMonatUndTeam` AS
SELECT t.name AS Team, Jahr,Monat, AVG(Projekte) FROM `v_ProjekteProTagJeMonat` m
LEFT JOIN users u ON m.Mitarbeiter=u.username
LEFT JOIN teams_users tu ON tu.user_id=u.id
LEFT JOIN teams t ON t.id=tu.team_id
WHERE u.type = 'DEV'
GROUP BY Team, Jahr,Monat ORDER BY Jahr ASC, Monat ASC, Team ASC;

-- User-bound API personal access tokens (ADR-021). Only the SHA-256 hash is stored.
CREATE TABLE `api_tokens` (
  `id` int(11) NOT NULL AUTO_INCREMENT,
  `user_id` int(11) NOT NULL,
  `name` VARCHAR(100) NOT NULL,
  `token_hash` VARCHAR(64) NOT NULL,
  `scopes` JSON NOT NULL,
  `created_at` DATETIME NOT NULL COMMENT '(DC2Type:datetime_immutable)',
  `expires_at` DATETIME DEFAULT NULL COMMENT '(DC2Type:datetime_immutable)',
  `last_used_at` DATETIME DEFAULT NULL COMMENT '(DC2Type:datetime_immutable)',
  `revoked_at` DATETIME DEFAULT NULL COMMENT '(DC2Type:datetime_immutable)',
  PRIMARY KEY (`id`),
  UNIQUE KEY `uniq_api_token_hash` (`token_hash`),
  KEY `idx_api_token_user` (`user_id`),
  CONSTRAINT `FK_api_tokens_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
