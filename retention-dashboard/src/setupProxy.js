const { createProxyMiddleware } = require('http-proxy-middleware');

// Backend dev address — must match run_server.bat (uvicorn --host 127.0.0.1 --port 3000).
// Override with BACKEND_URL env if you run it elsewhere.
const BACKEND = process.env.BACKEND_URL || 'http://127.0.0.1:9005';
const opts = {
  target: BACKEND,
  changeOrigin: true,
  secure: false,
  timeout: 300000,
  proxyTimeout: 300000,
};

module.exports = function (app) {
  ['/api', '/auth', '/saml', '/me', '/config', '/dev-login', '/health'].forEach(path => {
    app.use(path, createProxyMiddleware(opts));
  });
};
