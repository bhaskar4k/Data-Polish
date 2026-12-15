CREATE TABLE IF NOT EXISTS T_DATASET_VERSION_COUNTER (
    id BIGINT NOT NULL AUTO_INCREMENT,

    dataset_id BIGINT NOT NULL,
    version INT NOT NULL DEFAULT 0,

    created_by BIGINT NOT NULL,
    modified_on DATETIME(3) NULL DEFAULT NULL,

    is_active INT NOT NULL DEFAULT 1,

    PRIMARY KEY (id),
    KEY idx_t_dataset_version_counter_dataset_id (dataset_id),
    CONSTRAINT fk_t_dataset_version_counter_dataset_id
        FOREIGN KEY (dataset_id) REFERENCES T_DATASET (id)
);
