Data Polish API server
======================

What this is
------------
A single self-contained JavaScript bundle (index.js) for the Data Polish HTTP API.
All Node dependencies are already inlined; no `npm install` is needed on this
machine.

Runtime prerequisites
---------------------
  - Node.js 20 or later
  - MySQL reachable per .env (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME)
  - Redis reachable per .env (REDIS_URL)
  - RabbitMQ reachable per .env (RABBITMQ_HOST/PORT/USER/PASSWORD/VHOST)
  - Python 3.10+ on PATH, with the data_polish wheel installed:
        python -m pip install --force-reinstall data_polish-<version>-py3-none-any.whl
  - Storage folders writable (RAW_UPLOAD_PATH, INGEST_UPLOAD_PATH, DOWNLOAD_TEMP_PATH)

Required .env keys
------------------
  PORT                           default 3000
  API_SERVER_URL                 default http://localhost
  ALLOW_ORIGIN                   comma-separated list of allowed origins
  JWT_SECRET                     non-empty
  JWT_EXPIRES_IN_SECONDS         default 86400
  DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME
  DB_CONNECTION_LIMIT            default 10
  REDIS_URL                      default redis://localhost:6379
  RABBITMQ_HOST / PORT / USER / PASSWORD / VHOST
  RABBITMQ_DATASET_PROCESSING_QUEUE_NAME     default DATASET_PROCESSING
  RABBITMQ_MISSING_VALUE_HANDLING_QUEUE_NAME default MISSING_VALUE_HANDLING
  RABBITMQ_DUPLICATE_HANDLING_QUEUE_NAME     default DUPLICATE_HANDLING
  RAW_UPLOAD_PATH, INGEST_UPLOAD_PATH, DOWNLOAD_TEMP_PATH
  UPLOAD_CHUNK_SIZE_MB           default 8
  UPLOAD_SESSION_TTL_SECONDS     default 86400
  UPLOAD_FILE_NAME               default UploadedFile
  PYTHON_EXECUTABLE              default "python"
  PYTHON_TIMEOUT_MS              default 60000
  JOB_STATUS_URL                 default http://127.0.0.1:3100/queue-status
  JOB_STATUS_TIMEOUT_MS          default 3000
  DATASET_PROCESSING_TIMEOUT_MS  default 1800000
  AUTO_DELETION_TIME_IN_DAYS     default 30
  TOP_N_ROW_DATASET_PREVIEW      default 1000
  DEFAULT_ADMIN_NAME, DEFAULT_ADMIN_EMAIL, DEFAULT_ADMIN_PHONE, DEFAULT_ADMIN_PASSWORD
  DEFAULT_ADMIN_STORAGE_PLAN     default UNLIMITED

Running
-------
  1. Place a .env file next to index.js.
  2. node index.js
         or
     npm start

The API server creates DB tables on first start (CREATE TABLE IF NOT EXISTS)
and runs idempotent seeders. It is safe to restart at any time.

Pair with
---------
  data-polish-job   -- the background worker process that consumes the RabbitMQ
                 queues this server publishes to. The API accepts requests
                 without it, but dataset processing and missing-value handling
                 never advance until the job server is running.
