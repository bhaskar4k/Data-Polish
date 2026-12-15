CREATE TABLE IF NOT EXISTS T_DATASET_VERSION (
    id BIGINT NOT NULL AUTO_INCREMENT,

    dataset_id BIGINT NOT NULL,
    filesize BIGINT NULL DEFAULT NULL,
    row_count BIGINT NULL DEFAULT NULL,
    version INT NOT NULL,
    supersedes_id BIGINT NULL DEFAULT NULL COMMENT 'id of the T_DATASET_VERSION row this version replaces',

    is_processed INT NOT NULL DEFAULT 0,
    processing_status INT NOT NULL DEFAULT 0,
    processing_initiated_on DATETIME(3) NULL DEFAULT NULL,
    processing_completed_on DATETIME(3) NULL DEFAULT NULL,
    processing_time BIGINT NULL DEFAULT NULL COMMENT 'milliseconds from processing_initiated_on to processing_completed_on',

    created_by INT NOT NULL,
    created_on DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    modified_on DATETIME(3) NULL DEFAULT NULL,

    is_active INT NOT NULL DEFAULT 1,

    PRIMARY KEY (id),
    KEY idx_t_dataset_version_dataset_id (dataset_id),
    CONSTRAINT fk_t_dataset_version_dataset_id
        FOREIGN KEY (dataset_id) REFERENCES T_DATASET (id),
    CONSTRAINT fk_t_dataset_version_supersedes_id
        FOREIGN KEY (supersedes_id) REFERENCES T_DATASET_VERSION (id)
);
