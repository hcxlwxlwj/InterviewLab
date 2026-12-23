# InterviewLab 部署详细设计与配置

本文以阿里云 ECS 单机部署为例。2026 年 12 月 17 日的实测环境为 Ubuntu 24.04 LTS、2 vCPU、2 GiB 内存、4 GiB Swap，使用 Node.js 24、PostgreSQL 16 和 Nginx 1.24。下文给出可复用的配置模板，正式发布前需要落实数据库 TLS 和文件扫描。

## 1. 服务拓扑与网络边界

```text
浏览器 ── HTTP :80 ──► Nginx ──► ACME 验证文件或 308 跳转
       └─ HTTPS :443 ► Nginx
                       ├─ /api/v1/* ─► API  127.0.0.1:3001 ─┐
                       └─ 其他路径 ───► Web  127.0.0.1:3000  │
                                                            ▼
                       Worker ◄── 任务、心跳、结果 ──► PostgreSQL :5432
```

Web 提供 Next.js 页面。API 处理认证、简历上传和面试请求，将异步任务写入数据库。Worker 轮询任务，调用模型并写回结果。三项服务由 systemd 分别管理，共享主机资源。单机停机会同时影响页面、接口和后台任务，原地构建需安排维护窗口。

- 安全组和主机防火墙对公网开放 TCP 80、443。使用 SSH 时仅允许管理来源访问 22。3000、3001、5432 和 ClamAV 的 3310 仅供内部使用。
- 出站允许访问所用模型、语音服务和证书服务。小内存实例应监测 Swap 和内存峰值，启用病毒扫描前重新评估容量。
- 下文的 `<PUBLIC_IP>` 全部替换为同一个固定公网 IP。其余尖括号字段由部署人员在服务器上填写。

## 2. 应用与数据库配置

使用非特权系统账号 `interviewlab` 管理代码目录 `/opt/interviewlab`。在 PostgreSQL 中创建同名非超级用户和由该角色拥有的业务库。使用可信 CA 签发的数据库证书，连接主机名须与证书匹配。测试库与业务库分开。

参照 [环境变量示例](../../.env.example) 创建项目根目录的 `.env`，属主设为 `interviewlab`，权限设为 `0600`。仅在服务器填写凭据，禁止提交环境文件、私钥、登录信息或备份。

```dotenv
NODE_ENV=production
API_HOST=127.0.0.1
API_PORT=3001
PUBLIC_ORIGIN=https://<PUBLIC_IP>
BACKEND_ORIGIN=http://127.0.0.1:3001
AUTH_ENABLED=true
BETTER_AUTH_SECRET=<独立生成的随机密钥>
DATABASE_URL=postgresql://interviewlab:<URL编码后的密码>@<数据库主机名>:5432/interviewlab?sslmode=verify-full
PDF_SCAN_REQUIRED=true
CLAMAV_HOST=127.0.0.1
CLAMAV_PORT=3310
WORKER_CONCURRENCY=2
WORKER_REPORT_CONCURRENCY=2
WORKER_PREPARATION_CONCURRENCY=1
WORKER_POLL_MS=1000
WORKER_HEARTBEAT_MS=5000
WORKER_STALE_MS=30000
LLM_BASE_URL=<模型服务兼容接口地址>
LLM_MODEL=<已开通的模型名称>
LLM_API_KEY=<模型服务密钥>
VOICE_ENABLED=false
```

- **生产校验**　早期联调脚本将 API 和 Worker 设为 development。上表采用 production，须启动 ClamAV 并验证扫描可用。若配置 `KNOWLEDGE_DATABASE_URL`，同样须带 `sslmode=verify-full`。详见[后端配置校验](../../code/backend/src/foundation/config.ts)。
- **认证与路由**　用 `openssl rand -hex 32` 生成认证密钥并跨发布保留。`PUBLIC_ORIGIN` 与地址栏来源一致，末尾不加斜杠。修改入口或后端地址后重新构建 Web 并重启服务。
- **任务调度**　以上为小规格主机的并发起点。心跳每 5 秒更新一次，30 秒未更新视为失联。失联阈值必须大于两次心跳间隔。
- **语音**　启用时设置 `VOICE_ENABLED=true`，填写 `VOLC_ASR_API_KEY`、`VOLC_TTS_API_KEY` 并核对资源 ID 和音色。公网麦克风访问需要可信 HTTPS 和浏览器授权。

## 3. 构建与进程管理

将目标提交检出到应用目录，安装 Node.js 24 和 npm。首次部署在空业务库上迁移。已有数据时先按第 5 节备份。以下命令以应用账号执行，任一步失败即停止。

```bash
set -e
cd /opt/interviewlab
npm ci --include=dev
npm run db:migrate
npm run build:backend
NODE_OPTIONS=--max-old-space-size=1536 npm run build
```

在 `/etc/systemd/system/` 下分别创建三个服务文件。以下为 API 模板，按表替换工作目录和启动命令。用 `command -v node` 核对 Node 绝对路径。

```ini
[Unit]
Description=InterviewLab API
After=network.target postgresql.service

[Service]
User=interviewlab
WorkingDirectory=/opt/interviewlab/code/backend
EnvironmentFile=/opt/interviewlab/.env
ExecStart=/usr/bin/node dist/api.js
Restart=on-failure
RestartSec=5

[Install]
WantedBy=multi-user.target
```

| 文件 | 相对应用根目录的工作目录 | ExecStart |
|---|---|---|
| interviewlab-api.service | code/backend | `/usr/bin/node dist/api.js` |
| interviewlab-worker.service | code/backend | `/usr/bin/node dist/worker.js` |
| interviewlab-web.service | code/frontend | `/usr/bin/node /opt/interviewlab/node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port 3000` |

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now interviewlab-api interviewlab-worker interviewlab-web
curl -fsS http://127.0.0.1:3001/api/v1/health/ready
```

## 4. Nginx 与 HTTPS

站点文件为 `/etc/nginx/sites-available/interviewlab`，通过软链接启用到 `sites-enabled/`。首次签发时先创建 `/var/www/il-acme`，仅启用下面的 80 端口块，执行 `sudo nginx -t && sudo systemctl reload nginx`。使用支持 IP 证书的 Certbot（实测 5.12.0）签发短期证书。

```bash
sudo /opt/interviewlab-certbot/bin/certbot certonly --webroot -w /var/www/il-acme \
  --ip-address '<PUBLIC_IP>' --preferred-profile shortlived --cert-name il-public-ip
```

签发成功后启用完整配置，再次校验并重载。将 map 放在 http 上下文中，全局只定义一次。API 的 proxy_pass 不附加 URI，以保留路径前缀。关闭代理缓冲以支持 SSE，转发 Upgrade 头以支持 WebSocket。

```nginx
server {
    listen 80;
    server_name <PUBLIC_IP>;
    location ^~ /.well-known/acme-challenge/ { root /var/www/il-acme; }
    location / { return 308 https://<PUBLIC_IP>$request_uri; }
}

map $http_upgrade $connection_upgrade {
    default upgrade;
    '' close;
}

server {
    listen 443 ssl;
    server_name <PUBLIC_IP>;
    ssl_certificate /etc/letsencrypt/live/il-public-ip/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/il-public-ip/privkey.pem;
    client_max_body_size 10m;

    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-InterviewLab-Client-IP $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;

    location /api/v1/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_buffering off;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_read_timeout 120s;
    }
}
```

保留 HTTP 验证路径。在 `/etc/cron.d/il-cert-renew` 中配置每日两次检查，确认 cron 已启动。续期后核对公网证书的到期时间是否延后。

```cron
20 2,14 * * * root /opt/interviewlab-certbot/bin/certbot renew --deploy-hook "/usr/sbin/nginx -t && /usr/bin/systemctl reload nginx"
```

## 5. 发布、验证与回退

1. **发布前**　记录当前和目标 Git 提交号，保留旧构建、环境文件和站点配置。检查迁移差异，用 `pg_dump -Fc` 备份业务库并在隔离库试恢复。跨越 [0007 迁移](../../code/backend/drizzle/0007_reset_report_scoring.sql) 时，旧派生报告、评分任务及报告幂等记录会被删除，原回答保留。
2. **更新**　确认没有进行中的面试，等待任务结束后停止三个应用服务。切换到已核对的目标提交，按第 3 节构建并启动服务。仅修改 Markdown 无需重新部署。
3. **验证**　从公网执行下列检查。HTTP 应经一次 308 到达原路径并返回 200。存活接口应返回 `status=ok`，就绪接口应返回 `status=ready` 且 `database`、`worker` 均为 true。

```bash
host='<PUBLIC_IP>'
curl -sSIL --max-time 10 "http://$host/interview/setup"
curl -fsS --max-time 10 "https://$host/api/v1/health"
curl -fsS --max-time 10 "https://$host/api/v1/health/ready"
openssl s_client -connect "$host:443" </dev/null 2>/dev/null | openssl x509 -noout -dates
```

使用测试账号完成登录、岗位选择、简历上传、面试作答和报告生成。开启语音后另测麦克风授权、识别、播报及失败降级。2026 年 12 月 17 日的记录仅确认首页、岗位库、面试配置页和两个健康接口通过 HTTPS 检查，完整面试、真机语音和首次自动续期仍需单独验证。

**故障回退**　使用 `journalctl -u interviewlab-api -u interviewlab-worker -u interviewlab-web -n 100` 和 Nginx 错误日志定位故障。数据库兼容时一并恢复上版构建和对应配置，重启后重复验证。若迁移不兼容，先停止写入并保留现场数据，评估新增数据影响后选择补偿迁移或从已验证的备份恢复。
