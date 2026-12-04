module.exports = {
  apps: [
    {
      name: 'site',
      script: './app.js',
      cwd: '/opt/petmama',

      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',

      log_date_format: 'YYYY-MM-DD HH:mm:ss',

      error_file: '/home/petmama/.pm2/logs/site-error.log',
      out_file: '/home/petmama/.pm2/logs/site-out.log',
      merge_logs: true,

      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 3000,
        TZ: 'Europe/Moscow',
      },
    },
    {
      name: 'legacy-order-worker',
      script: './legacy-order-worker.js',
      cwd: '/opt/petmama',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '200M',
      log_date_format: 'YYYY-MM-DD HH:mm:ss',
      error_file: '/home/petmama/.pm2/logs/legacy-order-worker-error.log',
      out_file: '/home/petmama/.pm2/logs/legacy-order-worker-out.log',
      merge_logs: true,
      env: { NODE_ENV: 'production', TZ: 'Europe/Moscow', LEGACY_ORDER_QUEUE_DIR: '/opt/petmama/data/legacy-order-queue', LEGACY_ORDER_WORKER_INTERVAL_MS: 5000 },
    },
  ],
};
