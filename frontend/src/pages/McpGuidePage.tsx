import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Bot, Globe, KeyRound, Layers, Plug } from 'lucide-react';

export function McpGuidePage() {
  return (
    <div>
      <div style={{ marginBottom: 12 }}>
        <Link to="/mcps" className="btn btn-sm" style={{ textDecoration: 'none' }}>
          <ArrowLeft size={14} /> 返回 MCP 中心
        </Link>
      </div>

      <div className="page-header">
        <div>
          <h1>MCP 配置与接入指南</h1>
          <p className="page-subtitle">
            说明如何在 DevFlow 中接入外部 MCP、将普通 HTTP/REST 业务接口封装为自建网关 MCP，以及安全注入业务 Token 与参数
          </p>
        </div>
      </div>

      <div className="form-stack">
        {/* 1. 三种 MCP 类型 */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <Layers size={16} color="var(--primary)" />
            <strong>一、三种 MCP 类型说明</strong>
          </div>
          <div className="form-stack" style={{ gap: 10 }}>
            <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="badge badge-blue">内置</span>
                <strong>平台内置 MCP（devflow-platform）</strong>
              </div>
              <p className="page-subtitle" style={{ margin: '6px 0 0' }}>
                自动绑定给所有工作机器人，提供需求录入、拉群、上下文读取、阶段汇报、记忆库以及「让机器人代配自建 MCP」等 15 个核心工具，只读不可删改。
              </p>
            </div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="badge badge-green">自建网关</span>
                <strong>自建 HTTP 网关 MCP（推荐用于封装自有业务接口）</strong>
              </div>
              <p className="page-subtitle" style={{ margin: '6px 0 0' }}>
                当你的其他服务只有普通 HTTP/REST 接口（没有现成 MCP）时使用。平台会自动暴露标准 <code>POST /mcp/custom/{'{code}'}</code> 端点，并将业务 Token、API Key 加密保存在服务端，转发时自动注入。
              </p>
            </div>
            <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: '10px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="badge">外部接入</span>
                <strong>外部 MCP（stdio / Streamable HTTP / SSE）</strong>
              </div>
              <p className="page-subtitle" style={{ margin: '6px 0 0' }}>
                用于接入第三方现成的 MCP Server（如 GitHub MCP、数据库 MCP、K8s MCP 或你自己独立部署的 MCP 服务）。
              </p>
            </div>
          </div>
        </div>

        {/* 2. 自建 HTTP 网关三步配置 */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <Globe size={16} color="var(--primary)" />
            <strong>二、自建 HTTP 网关 MCP 配置步骤（两层结构）</strong>
          </div>
          <ol style={{ margin: 0, paddingLeft: 20, display: 'flex', flexDirection: 'column', gap: 10, lineHeight: 1.6 }}>
            <li>
              <strong>第 1 步：新建服务容器</strong> — 在 MCP 中心点击「新增 MCP」→ 切换到「自建 HTTP 网关 MCP」，填写：
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                <li><code>MCP 编码</code>：如 <code>order-mcp</code>（平台自动生成端点 <code>/mcp/custom/order-mcp</code>）。</li>
                <li><code>Base URL</code>：下游服务域名，如 <code>https://order.company.com</code>。</li>
                <li><code>公共请求头（headers）</code>：所有接口都会自动携带的固定 Header（如 <code>Authorization</code>）。</li>
                <li><code>业务密钥变量（secrets）</code>：需要注入到 Query、Body、Path 或自定义 Header 里的业务 Token / 租户 ID / AppKey。</li>
              </ul>
            </li>
            <li>
              <strong>第 2 步：配置具体 HTTP 接口工具</strong> — 保存后自动进入详情页，有两种方式添加接口：
              <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                <li>点击<strong>「新增 HTTP 工具」</strong>手动配置单个接口的 Method、相对路径、入参 JSON Schema 与参数模板。</li>
                <li>点击<strong>「OpenAPI / Swagger 导入」</strong>粘贴 <code>/v3/api-docs</code> JSON 或输入 URL，勾选要暴露的接口一键批量导入。</li>
              </ul>
            </li>
            <li>
              <strong>第 3 步：在线试跑并绑定机器人</strong> — 点击工具右侧的「试跑」验证接口返回正常后，前往「角色管理」勾选该 MCP 并同步工作区即可生效；可在「调用审计日志」Tab 查看每次调用的入参、耗时与响应。
            </li>
          </ol>
        </div>

        {/* 3. 参数与业务 Token 注入 */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <KeyRound size={16} color="var(--primary)" />
            <strong>三、参数与业务 Token 注入详解（重点）</strong>
          </div>
          <p className="page-subtitle" style={{ margin: '0 0 12px' }}>
            自建 HTTP 网关严格区分<strong>「AI 动态传入的业务参数」</strong>和<strong>「服务端保密的业务 Token / 密钥」</strong>，绝不把敏感 Token 暴露给大模型：
          </p>

          <div className="form-stack" style={{ gap: 12 }}>
            <div>
              <strong>1. 在网关配置中填写加密的 <code>headers</code> 与 <code>secrets</code></strong>
              <pre className="code-viewer" style={{ margin: '6px 0 0' }}>
{`{
  "baseUrl": "https://order.company.com",
  "headers": {
    "Authorization": "Bearer sk-fixed-header-token"
  },
  "secrets": {
    "bizToken": "eyJhbGciOiJIUzI1NiIs...",
    "tenantId": "tenant_prod_01"
  }
}`}
              </pre>
            </div>

            <div>
              <strong>2. 在工具模板中自由组合 <code>{'{{参数名}}'}</code>（AI 传入）与 <code>{'{{secret.变量名}}'}</code>（服务端注入）</strong>
              <pre className="code-viewer" style={{ margin: '6px 0 0' }}>
{`// 相对路径 Path（URL 自动编码）：
/api/{{secret.tenantId}}/orders/{{orderId}}/cancel

// Query 参数 JSON：
{
  "access_token": "{{secret.bizToken}}",
  "operator": "{{operator}}"
}

// 请求体 Body 模板（带引号按字符串转义，不带引号保留布尔/数字/对象类型）：
{
  "token": "{{secret.bizToken}}",
  "reason": "{{reason}}",
  "refund": {{refund}}
}

// 响应提取路径（可选，只把关键字段返回给 AI，省 Token）：
data.orderInfo`}
              </pre>
            </div>

            <div className="alert-info" style={{ padding: '10px 14px', borderRadius: 8, border: '1px solid var(--border)', fontSize: '0.86rem' }}>
              <strong>安全说明：</strong>
              <code>secrets</code> 和 <code>headers</code> 均使用 AES-GCM 加密存库；同步给机器人的 <code>.mcp.json</code> 只包含平台代理地址 <code>/mcp/custom/{'{code}'}</code>；审计日志与试跑结果中的 <code>secret.*</code> 值会自动脱敏为 <code>******</code>。
            </div>
          </div>
        </div>

        {/* 4. 外部 MCP 配置示例 */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <Plug size={16} color="var(--primary)" />
            <strong>四、接入外部 MCP 常见 JSON 示例</strong>
          </div>
          <div className="form-grid-2">
            <div>
              <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>stdio 本地命令模式</div>
              <pre className="code-viewer" style={{ margin: 0 }}>
{`{
  "command": "npx",
  "args": ["-y", "@modelcontextprotocol/server-github"],
  "env": {
    "GITHUB_PERSONAL_ACCESS_TOKEN": "ghp_xxx"
  }
}`}
              </pre>
            </div>
            <div>
              <div style={{ fontSize: '0.84rem', fontWeight: 600, marginBottom: 6 }}>Streamable HTTP / SSE 远程模式</div>
              <pre className="code-viewer" style={{ margin: 0 }}>
{`{
  "type": "http",
  "url": "https://mcp.example.com/mcp",
  "headers": {
    "Authorization": "Bearer your-token"
  }
}`}
              </pre>
            </div>
          </div>
        </div>

        {/* 5. 让飞书机器人直接帮你配 */}
        <div className="card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
            <Bot size={16} color="var(--primary)" />
            <strong>五、懒人模式：直接让飞书机器人帮你配置自建 MCP</strong>
          </div>
          <p className="page-subtitle" style={{ margin: '0 0 8px' }}>
            所有机器人均已内置 <code>upsert_custom_mcp_gateway</code>、<code>upsert_custom_mcp_tool</code>、<code>test_custom_mcp_tool</code> 和 <code>bind_mcp_to_bot_role</code> 工具。你可以直接把 <code>curl</code> 或接口文档发给机器人：
          </p>
          <pre className="code-viewer" style={{ margin: 0 }}>
{`帮我把这个接口封装成自建 MCP，编码叫 order-mcp：
Base URL: https://order.company.com
业务 Token（放到 secrets.bizToken）: eyJhbGci...
接口：POST /api/orders/{orderId}/cancel?token={{secret.bizToken}}
Body: {"reason": "取消原因", "refund": true}
配置完成后帮我用 orderId=TEST-1 试跑一下，通过后绑给 Developer 机器人。`}
          </pre>
        </div>
      </div>
    </div>
  );
}
