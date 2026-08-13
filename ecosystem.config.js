module.exports = {
  apps: [
    {
      name: 'petmama',
      script: './app.js',
      cwd: '/opt/petmama',

      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',

      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',

      error_file: '/home/petmama/.pm2/logs/petmama-error.log',
      out_file: '/home/petmama/.pm2/logs/petmama-out.log',
      merge_logs: true,

      env: {
        NODE_ENV: 'production',
        HOST: '127.0.0.1',
        PORT: 3000,
        TZ: 'Europe/Moscow',
      },
    },
  ],
};
