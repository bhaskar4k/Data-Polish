Data Polish Job server (background workers)
===========================================

What this is
------------
A single self-contained JavaScript bundle (index.js) for the Data Polish background-
worker process. It consumes RabbitMQ queues that the API server publishes to
and drives dataset processing, missing-value handling, and future async jobs.
All Node dependencies are already inlined; no `npm install` is needed.

Runtime prerequisites
---------------------
  - Node.js 20 or later
  - Same MySQL / Redis / RabbitMQ as the API server (reads/writes the same DB)
  - Same storage folders as the API (RAW_UPLOAD_PATH, INGEST_UPLOAD_PATH)
  - Python 3.10+ on PATH, with the data_polish wheel installed:
        python -m pip install --force-reinstall data_polish-<version>-py3-none-any.whl

Required .env keys
------------------
  DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
  DB_CONNECTION_LIMIT             default 10
  REDIS_URL                       default redis://localhost:6379
  RABBITMQ_HOST / PORT / USER / PASSWORD / VHOST
  RABBITMQ_DATASET_PROCESSING_QUEUE_NAME     default DATASET_PROCESSING
  RABBITMQ_MISSING_VALUE_HANDLING_QUEUE_NAME default MISSING_VALUE_HANDLING
  RABBITMQ_DUPLICATE_HANDLING_QUEUE_NAME     default DUPLICATE_HANDLING
  RAW_UPLOAD_PATH, INGEST_UPLOAD_PATH
  UPLOAD_FILE_NAME                default UploadedFile
  PYTHON_EXECUTABLE               default "python"
  PYTHON_TIMEOUT_MS               default 60000
  DATASET_PROCESSING_TIMEOUT_MS   default 1800000
  DATASET_PROCESSING_MAX_PARALLEL default 5
  MISSING_VALUE_HANDLING_MAX_PARALLEL default 5
  DUPLICATE_HANDLING_MAX_PARALLEL default 5
  JOB_HTTP_HOST                   default 127.0.0.1  (bind address for /queue-status)
  JOB_HTTP_PORT                   default 3100       (port the API proxies for queue status)

Running
-------
  1. Place a .env file next to index.js.
  2. node index.js
         or
     npm start

Shutdown
--------
SIGINT / SIGTERM is handled: on ^C or `kill`, in-flight ticks are drained and
the process exits cleanly.

Pair with
---------
  data-polish-api   -- the HTTP API process that owns schema creation, seeding, and
                 message publishing. The API server must have run at least
                 once against this DB so that CREATE TABLE IF NOT EXISTS and
                 the idempotent seeds have populated the base tables.
