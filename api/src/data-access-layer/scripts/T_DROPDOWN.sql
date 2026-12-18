CREATE TABLE IF NOT EXISTS T_DROPDOWN (
    id INT NOT NULL AUTO_INCREMENT,

    dropdown_type VARCHAR(50) NOT NULL,
    dropdown_enum VARCHAR(100) NOT NULL,
    dropdown_name VARCHAR(255) NOT NULL,
    dropdown_description VARCHAR(1000) NOT NULL,

    is_active INT NOT NULL DEFAULT 1,

    PRIMARY KEY (id),
    UNIQUE KEY uq_t_dropdown_dropdown_enum (dropdown_enum)
);
