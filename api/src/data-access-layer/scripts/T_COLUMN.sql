CREATE TABLE IF NOT EXISTS T_COLUMN (
    id BIGINT NOT NULL AUTO_INCREMENT,

    dataset_id BIGINT NOT NULL,
    dataset_version_id BIGINT NOT NULL,
    column_name VARCHAR(500) NOT NULL,
    type INT NOT NULL COMMENT 'DataType enum value (see enum/DataType.ts)',
    nullable INT NOT NULL DEFAULT 0,
    unique_count BIGINT NOT NULL DEFAULT 0,
    null_value_count BIGINT NOT NULL DEFAULT 0,

    modified_on DATETIME(3) NULL DEFAULT NULL,

    PRIMARY KEY (id),
    KEY idx_t_column_dataset_id_dataset_version_id (dataset_id, dataset_version_id),
    CONSTRAINT fk_t_column_dataset_id
        FOREIGN KEY (dataset_id) REFERENCES T_DATASET (id),
    CONSTRAINT fk_t_column_dataset_version_id
        FOREIGN KEY (dataset_version_id) REFERENCES T_DATASET_VERSION (id)
);
